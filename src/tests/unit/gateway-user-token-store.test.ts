import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GatewayUserTokenCapacityError,
  GatewayUserTokenStore,
  type GatewayUserTokenAdmission,
} from '@/modules/proxy-gateway/user-tokens/gateway-user-token.store';
import {
  GATEWAY_USER_TOKEN_MAX_KEYS,
  GATEWAY_USER_TOKEN_PAGE_SIZE,
  type GatewayUserTokenSettings,
} from '@/modules/proxy-gateway/user-tokens/gateway-user-token.schema';

vi.mock('better-sqlite3', async () => {
  const { createRequire } = await import('node:module');
  return { default: createRequire(import.meta.url)('better-sqlite3') };
});

const start = Date.UTC(2026, 10, 25);
const settings: GatewayUserTokenSettings = {
  name: 'Workspace client',
  description: '',
  expiresAt: null,
  enabled: true,
  models: null,
  allowedCidrs: [],
  requestsPerMinute: null,
  tokenBudget: null,
};

let directory: string;
let database: Database.Database;
let store: GatewayUserTokenStore;

function openStore(): void {
  database = new Database(join(directory, 'gateway-user-tokens.sqlite'));
  store = new GatewayUserTokenStore(database);
}

function admit(
  tokenId: string,
  reserveTokens: number,
  now = start,
  credentialGeneration = 1,
): GatewayUserTokenAdmission {
  const result = store.admit({ tokenId, credentialGeneration, reserveTokens, now });
  if (result.kind !== 'accepted') {
    throw new Error(`Unexpected admission result: ${result.kind}`);
  }
  return result.admission;
}

describe('gateway user token storage', () => {
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'agm-gateway-token-'));
    openStore();
  });

  afterEach(() => {
    if (database.open) {
      store.close();
    }
    rmSync(directory, { recursive: true });
  });

  it('preserves omitted model patterns and accepts explicit removal across reopen', () => {
    const modelRules = { allow: ['team-*'], deny: ['team-private*'] };
    const issued = store.create({ ...settings, modelRules }, start);
    expect(
      store.update(issued.token.id, { ...settings, name: 'Updated' }, start + 1)?.modelRules,
    ).toEqual(modelRules);
    database.close();
    openStore();
    expect(store.authenticate(issued.secret, start + 2)).toMatchObject({
      kind: 'accepted',
      token: { modelRules },
    });
    store.update(issued.token.id, { ...settings, modelRules: null }, start + 3);
    const cleared = store.authenticate(issued.secret, start + 4);
    expect(cleared.kind).toBe('accepted');
    if (cleared.kind === 'accepted') {
      expect(cleared.token.modelRules).toBeUndefined();
    }
  });

  it('preserves the account binding on edits made without the new field', () => {
    const accountId = '11111111-1111-4111-8111-111111111111';
    const issued = store.create({ ...settings, accountId }, start);
    const updated = store.update(issued.token.id, { ...settings, name: 'Renamed' }, start + 1);
    expect(updated).toMatchObject({ accountId, name: 'Renamed' });
    expect(store.authenticate(issued.secret, start + 2)).toMatchObject({
      kind: 'accepted',
      token: { accountId },
    });
  });

  it('stores only a verifier, keeping the key identity and usage across rotation', () => {
    expect(store.hasTokens()).toBe(false);
    const issued = store.create({ ...settings, expiresAt: start + 1_000 }, start);
    const id = issued.token.id;
    expect(database.serialize().includes(Buffer.from(issued.secret))).toBe(false);
    expect(issued.token.suffix).toBe(issued.secret.slice(-4));
    expect(store.hasTokens()).toBe(true);
    expect(store.authenticate(issued.secret, start)).toMatchObject({
      kind: 'accepted',
      token: { id, credentialGeneration: 1 },
    });
    expect(store.authenticate(issued.secret, start + 1_000)).toEqual({ kind: 'expired' });

    const request = admit(id, 100);
    store.markUpstreamStarted(request);
    store.recordAttempt(request, { inputTokens: 30, outputTokens: 50 });
    store.finish(request);
    const rotated = store.rotate(id, start + 10);
    expect(rotated).toMatchObject({
      token: { id, usage: { requests: 1, inputTokens: 30, outputTokens: 50 } },
    });
    expect(store.authenticate(issued.secret, start + 10)).toEqual({ kind: 'invalid' });
    expect(
      store.admit({
        tokenId: id,
        credentialGeneration: 1,
        reserveTokens: 10,
        now: start + 10,
      }),
    ).toEqual({ kind: 'invalid' });
    if (!rotated) {
      throw new Error('Expected rotated gateway user token');
    }
    expect(store.authenticate(rotated.secret, start + 10)).toMatchObject({
      kind: 'accepted',
      token: { id, credentialGeneration: 2 },
    });
    store.update(id, { ...settings, enabled: false }, start + 20);
    expect(store.authenticate(rotated.secret, start + 20)).toEqual({ kind: 'disabled' });
    expect(
      store.admit({
        tokenId: id,
        credentialGeneration: 2,
        reserveTokens: 10,
        now: start + 20,
      }),
    ).toEqual({ kind: 'disabled' });
  });

  it('holds the last budget balance against concurrent work and settles late usage once', () => {
    const {
      token: { id },
    } = store.create(
      {
        ...settings,
        tokenBudget: { kind: 'daily', limit: 50 },
      },
      start,
    );
    const first = admit(id, 50);
    expect(
      store.admit({
        tokenId: id,
        credentialGeneration: 1,
        reserveTokens: 10,
        now: start,
      }),
    ).toEqual({ kind: 'budget', retryAfterSeconds: 86_400 });
    store.markUpstreamStarted(first);
    store.finish(first, { failed: true });
    expect(store.list(start)[0]?.usage).toMatchObject({ budgetRemainingTokens: 0 });
    store.recordAttempt(first, { inputTokens: 10, outputTokens: 15 });
    store.recordAttempt(first, { inputTokens: 25, outputTokens: 25 });
    expect(store.list(start)[0]?.usage).toEqual({
      budgetRemainingTokens: 25,
      budgetResetsAt: start + 86_400_000,
      budgetUsedTokens: 25,
      requests: 1,
      failedRequests: 1,
      incompleteRequests: 0,
      inputTokens: 10,
      outputTokens: 15,
    });
    expect(store.list(start + 86_400_000)[0]?.usage).toMatchObject({ budgetRemainingTokens: 50 });
  });

  it('rejects a generation reservation larger than the remaining budget', () => {
    const {
      token: { id },
    } = store.create({ ...settings, tokenBudget: { kind: 'total', limit: 10 } }, start);
    expect(
      store.admit({ tokenId: id, credentialGeneration: 1, reserveTokens: 11, now: start }),
    ).toEqual({ kind: 'budget', retryAfterSeconds: null });
    expect(
      store.admit({ tokenId: id, credentialGeneration: 1, reserveTokens: 10, now: start }),
    ).toMatchObject({ kind: 'accepted' });
  });

  it('sums each physical attempt and recovers uncertain interrupted work conservatively', () => {
    const {
      token: { id },
    } = store.create(
      {
        ...settings,
        requestsPerMinute: 2,
        tokenBudget: { kind: 'total', limit: 300 },
      },
      start,
    );
    const first = admit(id, 100);
    store.markUpstreamStarted(first);
    store.recordAttempt(first, { inputTokens: 25, outputTokens: 10 });
    store.markUpstreamStarted(first);
    store.recordAttempt(first, { inputTokens: 35, outputTokens: 10 });
    store.finish(first);
    const interrupted = admit(id, 150);
    store.markUpstreamStarted(interrupted);
    store.close();
    openStore();

    expect(
      store.admit({
        tokenId: id,
        credentialGeneration: 1,
        reserveTokens: 1,
        now: start + 10_000,
      }),
    ).toEqual({ kind: 'rate-limit', retryAfterSeconds: 50 });
    expect(store.list(start + 10_000)[0]?.usage).toEqual({
      budgetRemainingTokens: 70,
      budgetResetsAt: null,
      budgetUsedTokens: 230,
      requests: 2,
      failedRequests: 1,
      incompleteRequests: 1,
      inputTokens: 60,
      outputTokens: 20,
    });
    const beforeUpstream = admit(id, 10, start + 60_000);
    store.finish(beforeUpstream, { failed: true });
    expect(store.list(start + 60_000)[0]?.usage).toMatchObject({
      budgetRemainingTokens: 70,
      requests: 3,
      failedRequests: 2,
      incompleteRequests: 1,
    });
  });

  it('refuses an unsupported durable format without rewriting it', () => {
    store.close();
    database = new Database(join(directory, 'gateway-user-tokens.sqlite'));
    database.pragma('user_version = 9');
    expect(() => new GatewayUserTokenStore(database)).toThrow(
      'Unsupported gateway user token storage format',
    );
    expect(database.pragma('user_version', { simple: true })).toBe(9);
    database.pragma('user_version = 1');
    database.close();
    openStore();
  });

  it('accounts for partial usage without charging its observed tokens twice', () => {
    const { token } = store.create(
      { ...settings, tokenBudget: { kind: 'total', limit: 300 } },
      start,
    );
    const request = admit(token.id, 100);
    store.markUpstreamStarted(request);
    store.recordAttempt(request, { inputTokens: 40 });
    store.finish(request);
    expect(store.list(start)[0]?.usage).toMatchObject({
      budgetUsedTokens: 100,
      budgetRemainingTokens: 200,
      incompleteRequests: 1,
      inputTokens: 40,
      outputTokens: 0,
    });
  });

  it('bounds pagination and refuses issuance beyond capacity without replacing an existing key', () => {
    const first = store.create(settings, start);
    for (let index = 1; index < GATEWAY_USER_TOKEN_MAX_KEYS; index++) {
      store.create(settings, start + index);
    }
    expect(() => store.create(settings, start)).toThrow(GatewayUserTokenCapacityError);
    expect(store.count()).toBe(GATEWAY_USER_TOKEN_MAX_KEYS);
    expect(store.list(start)).toHaveLength(GATEWAY_USER_TOKEN_PAGE_SIZE);
    expect(store.list(start, GATEWAY_USER_TOKEN_MAX_KEYS - 1).map((token) => token.id)).toEqual([
      first.token.id,
    ]);
    expect(store.authenticate(first.secret, start)).toMatchObject({ kind: 'accepted' });
  });
});
