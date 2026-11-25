import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { z } from 'zod';
import { isValidGatewayUserTokenCidr } from '@/shared/network/client-address';
import { getProxyStateDir } from '@/shared/platform/paths';
import {
  admissionRowSchema,
  initializeGatewayUserTokenDatabase,
  tokenRowSchema,
  type AdmissionRow,
  type TokenRow,
} from './gateway-user-token.database';
import {
  GATEWAY_USER_TOKEN_MAX_KEYS,
  GATEWAY_USER_TOKEN_PAGE_SIZE,
  GATEWAY_USER_TOKEN_PREFIX,
  gatewayUserTokenSettingsSchema,
  type GatewayUserTokenSettings,
  type GatewayUserTokenSummary,
  type IssuedGatewayUserToken,
} from './gateway-user-token.schema';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const DAILY_HISTORY_MS = 7 * DAY_MS;
const DATABASE_FILENAME = 'gateway-user-tokens.sqlite';
const count = z.int().nonnegative();
const counterRow = z.object({ value: count });
type CredentialDenial = { kind: 'invalid' | 'disabled' | 'expired' };

export type GatewayUserTokenPolicy = GatewayUserTokenSettings & {
  id: string;
  credentialGeneration: number;
};

export interface GatewayUserTokenAdmission {
  readonly id: string;
  readonly tokenId: string;
}

export interface GatewayUserTokenAttemptUsage {
  inputTokens?: number;
  outputTokens?: number;
}

export class GatewayUserTokenCapacityError extends Error {
  constructor() {
    super('The gateway user token capacity was reached');
    this.name = 'GatewayUserTokenCapacityError';
  }
}

export class GatewayUserTokenSettingsError extends Error {
  constructor() {
    super('The gateway user token contains an invalid IP address or network');
    this.name = 'GatewayUserTokenSettingsError';
  }
}

export function isGatewayUserTokenSecret(secret: string | null | undefined): boolean {
  return secret?.startsWith(GATEWAY_USER_TOKEN_PREFIX) === true;
}

function credentialHash(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

function issueSecret(): string {
  return GATEWAY_USER_TOKEN_PREFIX + randomBytes(32).toString('base64url');
}

function windowStart(now: number, duration: number): number {
  return Math.floor(now / duration) * duration;
}

function retrySeconds(now: number, resetsAt: number): number {
  return Math.max(1, Math.ceil((resetsAt - now) / 1_000));
}

function validateSettings(value: unknown): GatewayUserTokenSettings {
  const settings = gatewayUserTokenSettingsSchema.parse(value);
  if (settings.allowedCidrs.some((cidr) => !isValidGatewayUserTokenCidr(cidr))) {
    throw new GatewayUserTokenSettingsError();
  }
  return settings;
}

function readSettings(row: TokenRow): GatewayUserTokenSettings {
  const stored: unknown = JSON.parse(row.settings);
  return validateSettings(stored);
}

function credentialDenial(
  settings: GatewayUserTokenSettings,
  now: number,
): CredentialDenial | undefined {
  if (!settings.enabled) {
    return { kind: 'disabled' };
  }
  if (settings.expiresAt !== null && now >= settings.expiresAt) {
    return { kind: 'expired' };
  }
  return undefined;
}

export class GatewayUserTokenStore {
  constructor(private readonly database: Database.Database) {
    initializeGatewayUserTokenDatabase(database);
    // The selected profile owner is exclusive, so persisted admissions belonged to a prior owner.
    this.database
      .transaction(() => {
        const stranded = this.database.prepare('SELECT * FROM gateway_user_token_admissions').all();
        for (const row of z.array(admissionRowSchema).parse(stranded)) {
          this.settle(row, row.request_finished === 0 || row.request_failed === 1);
        }
      })
      .immediate();
  }

  public close(): void {
    this.database.close();
  }

  public hasTokens(): boolean {
    return this.database.prepare('SELECT 1 FROM gateway_user_tokens LIMIT 1').get() !== undefined;
  }

  public count(): number {
    return this.readCount('SELECT COUNT(*) AS value FROM gateway_user_tokens');
  }

  public list(now = Date.now(), offset = 0): GatewayUserTokenSummary[] {
    const rows = this.database
      .prepare('SELECT * FROM gateway_user_tokens ORDER BY created_at DESC, id LIMIT ? OFFSET ?')
      .all(GATEWAY_USER_TOKEN_PAGE_SIZE, offset);
    return z
      .array(tokenRowSchema)
      .parse(rows)
      .map((row) => this.summary(row, now));
  }

  public create(settings: GatewayUserTokenSettings, now = Date.now()): IssuedGatewayUserToken {
    const validated = validateSettings(settings);
    const id = randomUUID();
    const secret = issueSecret();
    return this.database
      .transaction(() => {
        if (this.count() >= GATEWAY_USER_TOKEN_MAX_KEYS) {
          throw new GatewayUserTokenCapacityError();
        }
        this.database
          .prepare(
            `
        INSERT INTO gateway_user_tokens (id, credential_hash, suffix, settings, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `,
          )
          .run(id, credentialHash(secret), secret.slice(-4), JSON.stringify(validated), now, now);
        const row = this.requireToken(id);
        return { token: this.summary(row, now), secret };
      })
      .immediate();
  }

  public update(
    id: string,
    settings: GatewayUserTokenSettings,
    now = Date.now(),
  ): GatewayUserTokenSummary | null {
    const validated = validateSettings(settings);
    return this.database
      .transaction(() => {
        const row = this.database
          .prepare(
            `
        UPDATE gateway_user_tokens SET settings = ?, updated_at = ? WHERE id = ? RETURNING *
      `,
          )
          .get(JSON.stringify(validated), now, id);
        return row === undefined ? null : this.summary(tokenRowSchema.parse(row), now);
      })
      .immediate();
  }

  public rotate(id: string, now = Date.now()): IssuedGatewayUserToken | null {
    const secret = issueSecret();
    return this.database
      .transaction(() => {
        const row = this.database
          .prepare(
            `
        UPDATE gateway_user_tokens
        SET credential_hash = ?, suffix = ?, updated_at = ?,
          credential_generation = credential_generation + 1
        WHERE id = ? RETURNING *
      `,
          )
          .get(credentialHash(secret), secret.slice(-4), now, id);
        return row === undefined
          ? null
          : { token: this.summary(tokenRowSchema.parse(row), now), secret };
      })
      .immediate();
  }

  public authenticate(
    secret: string,
    now = Date.now(),
  ): { kind: 'accepted'; token: GatewayUserTokenPolicy } | CredentialDenial {
    if (!isGatewayUserTokenSecret(secret) || secret.length !== 52) {
      return { kind: 'invalid' };
    }
    const persisted = this.database
      .prepare('SELECT * FROM gateway_user_tokens WHERE credential_hash = ?')
      .get(credentialHash(secret));
    if (persisted === undefined) {
      return { kind: 'invalid' };
    }
    const row = tokenRowSchema.parse(persisted);
    const settings = readSettings(row);
    return (
      credentialDenial(settings, now) ?? {
        kind: 'accepted',
        token: { ...settings, id: row.id, credentialGeneration: row.credential_generation },
      }
    );
  }

  public admit(input: {
    tokenId: string;
    credentialGeneration: number;
    reserveTokens: number;
    now?: number;
  }):
    | { kind: 'accepted'; admission: GatewayUserTokenAdmission }
    | CredentialDenial
    | { kind: 'rate-limit' | 'budget'; retryAfterSeconds: number | null } {
    const now = input.now ?? Date.now();
    const reserveTokens = count.parse(input.reserveTokens);
    return this.database
      .transaction(() => {
        const row = this.readToken(input.tokenId);
        if (!row || row.credential_generation !== input.credentialGeneration) {
          return { kind: 'invalid' } as const;
        }
        const settings = readSettings(row);
        const denial = credentialDenial(settings, now);
        if (denial) {
          return denial;
        }
        const minute = windowStart(now, MINUTE_MS);
        const requestsInWindow = row.rate_window_start === minute ? row.rate_window_requests : 0;
        if (settings.requestsPerMinute !== null && requestsInWindow >= settings.requestsPerMinute) {
          return {
            kind: 'rate-limit',
            retryAfterSeconds: retrySeconds(now, minute + MINUTE_MS),
          } as const;
        }
        const day = windowStart(now, DAY_MS);
        const budget = settings.tokenBudget;
        let reservedTokens = reserveTokens;
        if (budget && reserveTokens > 0) {
          const { held, settled } = this.budgetUsage(row, budget.kind, day);
          const available = budget.limit - held - settled;
          if (available <= 0 || reserveTokens > available) {
            return {
              kind: 'budget',
              retryAfterSeconds: budget.kind === 'daily' ? retrySeconds(now, day + DAY_MS) : null,
            } as const;
          }
          reservedTokens = reserveTokens;
        }
        const id = randomUUID();
        this.database
          .prepare(
            `
        INSERT INTO gateway_user_token_admissions (id, token_id, day_start, reserved_tokens)
        VALUES (?, ?, ?, ?)
      `,
          )
          .run(id, row.id, day, reservedTokens);
        this.database
          .prepare(
            `
        UPDATE gateway_user_tokens
        SET last_used_at = ?, rate_window_start = ?, rate_window_requests = ?, requests = requests + 1
        WHERE id = ?
      `,
          )
          .run(now, minute, requestsInWindow + 1, row.id);
        return { kind: 'accepted', admission: { id, tokenId: row.id } } as const;
      })
      .immediate();
  }

  public markUpstreamStarted(admission: GatewayUserTokenAdmission): void {
    const { changes } = this.database
      .prepare(
        `
      UPDATE gateway_user_token_admissions SET started_attempts = started_attempts + 1
      WHERE id = ? AND token_id = ? AND request_finished = 0
    `,
      )
      .run(admission.id, admission.tokenId);
    if (changes !== 1) {
      throw new Error('Gateway user token request is no longer admitted');
    }
  }

  public recordAttempt(
    admission: GatewayUserTokenAdmission,
    usage: GatewayUserTokenAttemptUsage,
  ): void {
    const inputTokens = count.optional().parse(usage.inputTokens);
    const outputTokens = count.optional().parse(usage.outputTokens);
    const incomplete = inputTokens === undefined || outputTokens === undefined;
    const observed = (inputTokens ?? 0) + (outputTokens ?? 0);
    this.database
      .transaction(() => {
        const row = this.database
          .prepare(
            `
        UPDATE gateway_user_token_admissions
        SET recorded_attempts = recorded_attempts + 1, input_tokens = input_tokens + ?,
          output_tokens = output_tokens + ?, incomplete_attempts = incomplete_attempts + ?,
          estimated_tokens = estimated_tokens + CASE WHEN ? THEN MAX(0, reserved_tokens - ?) ELSE 0 END
        WHERE id = ? AND token_id = ? AND recorded_attempts < started_attempts RETURNING *
      `,
          )
          .get(
            inputTokens ?? 0,
            outputTokens ?? 0,
            Number(incomplete),
            Number(incomplete),
            observed,
            admission.id,
            admission.tokenId,
          );
        if (row !== undefined) {
          this.settleFinished(admissionRowSchema.parse(row));
        }
      })
      .immediate();
  }

  public finish(admission: GatewayUserTokenAdmission, options?: { failed?: boolean }): void {
    this.database
      .transaction(() => {
        const row = this.database
          .prepare(
            `
        UPDATE gateway_user_token_admissions
        SET request_finished = 1, request_failed = ?
        WHERE id = ? AND token_id = ? AND request_finished = 0 RETURNING *
      `,
          )
          .get(Number(options?.failed === true), admission.id, admission.tokenId);
        if (row !== undefined) {
          this.settleFinished(admissionRowSchema.parse(row));
        }
      })
      .immediate();
  }

  private settleFinished(row: AdmissionRow): void {
    if (row.request_finished === 1 && row.started_attempts === row.recorded_attempts) {
      this.settle(row, row.request_failed === 1);
    }
  }

  private settle(row: AdmissionRow, failed: boolean): void {
    const missing = row.started_attempts - row.recorded_attempts;
    const incomplete = missing + row.incomplete_attempts;
    const charged =
      row.input_tokens + row.output_tokens + row.estimated_tokens + missing * row.reserved_tokens;
    this.database
      .prepare(
        `
      UPDATE gateway_user_tokens
      SET input_tokens = input_tokens + ?, output_tokens = output_tokens + ?,
        failed_requests = failed_requests + ?, incomplete_requests = incomplete_requests + ?,
        charged_tokens = charged_tokens + ?
      WHERE id = ?
    `,
      )
      .run(
        row.input_tokens,
        row.output_tokens,
        Number(failed),
        Number(incomplete > 0),
        charged,
        row.token_id,
      );
    if (charged > 0) {
      this.database
        .prepare(
          `
        INSERT INTO gateway_user_token_days (token_id, window_start, charged_tokens) VALUES (?, ?, ?)
        ON CONFLICT (token_id, window_start)
        DO UPDATE SET charged_tokens = charged_tokens + excluded.charged_tokens
      `,
        )
        .run(row.token_id, row.day_start, charged);
      this.database
        .prepare(
          `
        DELETE FROM gateway_user_token_days WHERE token_id = ? AND window_start < ?
      `,
        )
        .run(row.token_id, row.day_start - DAILY_HISTORY_MS);
    }
    this.database.prepare('DELETE FROM gateway_user_token_admissions WHERE id = ?').run(row.id);
  }

  private readToken(id: string): TokenRow | null {
    const row = this.database.prepare('SELECT * FROM gateway_user_tokens WHERE id = ?').get(id);
    return row === undefined ? null : tokenRowSchema.parse(row);
  }

  private requireToken(id: string): TokenRow {
    const row = this.readToken(id);
    if (!row) {
      throw new Error('Gateway user token write did not return a record');
    }
    return row;
  }

  private readCount(sql: string, ...params: Array<string | number>): number {
    return counterRow.parse(this.database.prepare(sql).get(...params)).value;
  }

  private budgetUsage(
    row: TokenRow,
    kind: 'daily' | 'total',
    day: number,
  ): {
    held: number;
    settled: number;
  } {
    const filters: Array<string | number> = [row.id];
    if (kind === 'daily') {
      filters.push(day);
    }
    const held = this.readCount(
      `
      SELECT COALESCE(SUM(MAX(reserved_tokens, input_tokens + output_tokens + estimated_tokens +
        (started_attempts - recorded_attempts) * reserved_tokens)), 0) AS value
      FROM gateway_user_token_admissions WHERE token_id = ?
        ${kind === 'daily' ? 'AND day_start = ?' : ''}
    `,
      ...filters,
    );
    const settled =
      kind === 'daily'
        ? this.readCount(
            `
          SELECT COALESCE((SELECT charged_tokens FROM gateway_user_token_days
            WHERE token_id = ? AND window_start = ?), 0) AS value
        `,
            row.id,
            day,
          )
        : row.charged_tokens;
    return { held, settled };
  }

  private summary(row: TokenRow, now: number): GatewayUserTokenSummary {
    const settings = readSettings(row);
    const day = windowStart(now, DAY_MS);
    const budget = settings.tokenBudget;
    const { held, settled } = this.budgetUsage(row, budget?.kind ?? 'total', day);
    const budgetUsedTokens = held + settled;
    return {
      ...settings,
      id: row.id,
      suffix: row.suffix,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lastUsedAt: row.last_used_at,
      usage: {
        requests: row.requests,
        failedRequests: row.failed_requests,
        inputTokens: row.input_tokens,
        outputTokens: row.output_tokens,
        incompleteRequests: row.incomplete_requests,
        budgetUsedTokens,
        budgetRemainingTokens: budget ? Math.max(0, budget.limit - budgetUsedTokens) : null,
        budgetResetsAt: budget?.kind === 'daily' ? day + DAY_MS : null,
      },
    };
  }
}

let activeStore: GatewayUserTokenStore | undefined;

export function hasConfiguredGatewayUserTokens(): boolean {
  if (activeStore) {
    return activeStore.hasTokens();
  }
  const filename = join(getProxyStateDir(), DATABASE_FILENAME);
  return (
    statSync(filename, { throwIfNoEntry: false }) !== undefined &&
    getGatewayUserTokenStore().hasTokens()
  );
}

export function getGatewayUserTokenStore(): GatewayUserTokenStore {
  if (activeStore) {
    return activeStore;
  }
  const directory = getProxyStateDir();
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const database = new Database(join(directory, DATABASE_FILENAME));
  try {
    activeStore = new GatewayUserTokenStore(database);
    return activeStore;
  } catch (error) {
    database.close();
    throw error;
  }
}

export function closeGatewayUserTokenStore(): void {
  activeStore?.close();
  activeStore = undefined;
}
