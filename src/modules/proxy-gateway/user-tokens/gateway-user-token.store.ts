import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { and, asc, count as countRows, desc, eq, lt, sql } from 'drizzle-orm';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { z } from 'zod';
import { isValidGatewayUserTokenCidr } from '@/shared/network/client-address';
import { getProxyStateDir } from '@/shared/platform/paths';
import {
  admissionRowSchema,
  gatewayUserTokens as tokens,
  gatewayUserTokenAdmissions as admissions,
  gatewayUserTokenDays as days,
  initializeGatewayUserTokenDatabase,
  tokenRowSchema,
  type AdmissionRow,
  type TokenRow,
} from './gateway-user-token.database';
import {
  gatewayUserTokenFilterOptionsSchema,
  type GatewayUserTokenFilterOption,
  type GatewayUserTokenFilterQuery,
} from './gateway-user-token-owner.schema';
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

function readSettings(row: Pick<TokenRow, 'settings'>): GatewayUserTokenSettings {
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
  private readonly orm: BetterSQLite3Database;

  constructor(private readonly database: Database.Database) {
    initializeGatewayUserTokenDatabase(database);
    this.orm = drizzle(database);
    // The selected profile owner is exclusive, so persisted admissions belonged to a prior owner.
    this.database
      .transaction(() => {
        const stranded = this.orm.select().from(admissions).all();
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
    return this.orm.select({ id: tokens.id }).from(tokens).limit(1).get() !== undefined;
  }

  public count(): number {
    return count.parse(this.orm.select({ value: countRows() }).from(tokens).get()?.value);
  }

  public filterOptions(query: GatewayUserTokenFilterQuery): GatewayUserTokenFilterOption[] {
    const rows = this.orm
      .select({
        id: tokens.id,
        suffix: tokens.suffix,
        settings: tokens.settings,
      })
      .from(tokens)
      .where(query.kind === 'digest' ? eq(tokens.credential_hash, query.digest) : undefined)
      .orderBy(desc(tokens.created_at), asc(tokens.id))
      .limit(query.kind === 'digest' ? 1 : GATEWAY_USER_TOKEN_MAX_KEYS)
      .all();
    return gatewayUserTokenFilterOptionsSchema.parse(
      rows.map(({ id, suffix, settings }) => ({
        id,
        name: readSettings({ settings }).name,
        suffix,
      })),
    );
  }

  public list(now = Date.now(), offset = 0): GatewayUserTokenSummary[] {
    const rows = this.orm
      .select()
      .from(tokens)
      .orderBy(desc(tokens.created_at), asc(tokens.id))
      .limit(GATEWAY_USER_TOKEN_PAGE_SIZE)
      .offset(offset)
      .all();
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
        this.orm
          .insert(tokens)
          .values({
            id,
            credential_hash: credentialHash(secret),
            suffix: secret.slice(-4),
            settings: JSON.stringify(validated),
            created_at: now,
            updated_at: now,
          })
          .run();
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
        const previous = this.readToken(id);
        if (!previous) {
          return null;
        }
        const { accountId, modelRules: previousRules } = readSettings(previous);
        const modelRules =
          validated.modelRules === undefined ? previousRules : validated.modelRules;
        const row = this.orm
          .update(tokens)
          .set({
            settings: JSON.stringify({
              ...validated,
              accountId,
              modelRules: modelRules ?? undefined,
            }),
            updated_at: now,
          })
          .where(eq(tokens.id, id))
          .returning()
          .get();
        return row === undefined ? null : this.summary(tokenRowSchema.parse(row), now);
      })
      .immediate();
  }

  public rotate(id: string, now = Date.now()): IssuedGatewayUserToken | null {
    const secret = issueSecret();
    return this.database
      .transaction(() => {
        const row = this.orm
          .update(tokens)
          .set({
            credential_hash: credentialHash(secret),
            suffix: secret.slice(-4),
            updated_at: now,
            credential_generation: sql`${tokens.credential_generation} + 1`,
          })
          .where(eq(tokens.id, id))
          .returning()
          .get();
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
    const persisted = this.orm
      .select()
      .from(tokens)
      .where(eq(tokens.credential_hash, credentialHash(secret)))
      .get();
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
        if (budget && reserveTokens > 0) {
          const { held, settled } = this.budgetUsage(row, budget.kind, day);
          const available = budget.limit - held - settled;
          if (available <= 0 || reserveTokens > available) {
            return {
              kind: 'budget',
              retryAfterSeconds: budget.kind === 'daily' ? retrySeconds(now, day + DAY_MS) : null,
            } as const;
          }
        }
        const id = randomUUID();
        this.orm
          .insert(admissions)
          .values({
            id,
            token_id: row.id,
            day_start: day,
            reserved_tokens: reserveTokens,
          })
          .run();
        this.orm
          .update(tokens)
          .set({
            last_used_at: now,
            rate_window_start: minute,
            rate_window_requests: requestsInWindow + 1,
            requests: sql`${tokens.requests} + 1`,
          })
          .where(eq(tokens.id, row.id))
          .run();
        return { kind: 'accepted', admission: { id, tokenId: row.id } } as const;
      })
      .immediate();
  }

  public markUpstreamStarted(admission: GatewayUserTokenAdmission): void {
    const { changes } = this.orm
      .update(admissions)
      .set({ started_attempts: sql`${admissions.started_attempts} + 1` })
      .where(
        and(
          eq(admissions.id, admission.id),
          eq(admissions.token_id, admission.tokenId),
          eq(admissions.request_finished, 0),
        ),
      )
      .run();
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
        const row = this.orm
          .update(admissions)
          .set({
            recorded_attempts: sql`${admissions.recorded_attempts} + 1`,
            input_tokens: sql`${admissions.input_tokens} + ${inputTokens ?? 0}`,
            output_tokens: sql`${admissions.output_tokens} + ${outputTokens ?? 0}`,
            incomplete_attempts: sql`${admissions.incomplete_attempts} + ${Number(incomplete)}`,
            estimated_tokens: incomplete
              ? sql`${admissions.estimated_tokens} + max(0, ${admissions.reserved_tokens} - ${observed})`
              : undefined,
          })
          .where(
            and(
              eq(admissions.id, admission.id),
              eq(admissions.token_id, admission.tokenId),
              lt(admissions.recorded_attempts, admissions.started_attempts),
            ),
          )
          .returning()
          .get();
        if (row !== undefined) {
          this.settleFinished(admissionRowSchema.parse(row));
        }
      })
      .immediate();
  }

  public finish(admission: GatewayUserTokenAdmission, options?: { failed?: boolean }): void {
    this.database
      .transaction(() => {
        const row = this.orm
          .update(admissions)
          .set({ request_finished: 1, request_failed: Number(options?.failed === true) })
          .where(
            and(
              eq(admissions.id, admission.id),
              eq(admissions.token_id, admission.tokenId),
              eq(admissions.request_finished, 0),
            ),
          )
          .returning()
          .get();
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
    this.orm
      .update(tokens)
      .set({
        input_tokens: sql`${tokens.input_tokens} + ${row.input_tokens}`,
        output_tokens: sql`${tokens.output_tokens} + ${row.output_tokens}`,
        failed_requests: sql`${tokens.failed_requests} + ${Number(failed)}`,
        incomplete_requests: sql`${tokens.incomplete_requests} + ${Number(incomplete > 0)}`,
        charged_tokens: sql`${tokens.charged_tokens} + ${charged}`,
      })
      .where(eq(tokens.id, row.token_id))
      .run();
    if (charged > 0) {
      this.orm
        .insert(days)
        .values({
          token_id: row.token_id,
          window_start: row.day_start,
          charged_tokens: charged,
        })
        .onConflictDoUpdate({
          target: [days.token_id, days.window_start],
          set: { charged_tokens: sql`${days.charged_tokens} + ${charged}` },
        })
        .run();
      this.orm
        .delete(days)
        .where(
          and(
            eq(days.token_id, row.token_id),
            lt(days.window_start, row.day_start - DAILY_HISTORY_MS),
          ),
        )
        .run();
    }
    this.orm.delete(admissions).where(eq(admissions.id, row.id)).run();
  }

  private readToken(id: string): TokenRow | null {
    const row = this.orm.select().from(tokens).where(eq(tokens.id, id)).get();
    return row === undefined ? null : tokenRowSchema.parse(row);
  }

  private requireToken(id: string): TokenRow {
    const row = this.readToken(id);
    if (!row) {
      throw new Error('Gateway user token write did not return a record');
    }
    return row;
  }

  private budgetUsage(
    row: TokenRow,
    kind: 'daily' | 'total',
    day: number,
  ): {
    held: number;
    settled: number;
  } {
    const heldRow = this.orm
      .select({
        value: sql<number>`coalesce(sum(max(${admissions.reserved_tokens},
        ${admissions.input_tokens} + ${admissions.output_tokens} + ${admissions.estimated_tokens} +
        (${admissions.started_attempts} - ${admissions.recorded_attempts}) * ${admissions.reserved_tokens}
      )), 0)`,
      })
      .from(admissions)
      .where(
        and(
          eq(admissions.token_id, row.id),
          kind === 'daily' ? eq(admissions.day_start, day) : undefined,
        ),
      )
      .get();
    const held = count.parse(heldRow?.value);
    const settled =
      kind === 'daily'
        ? count.parse(
            this.orm
              .select({ charged: days.charged_tokens })
              .from(days)
              .where(and(eq(days.token_id, row.id), eq(days.window_start, day)))
              .get()?.charged ?? 0,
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
