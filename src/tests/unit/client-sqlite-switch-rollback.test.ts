// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';
import { createClientSqliteWriter } from '@/modules/antigravity-runtime/credentials/clientSqlite';
import { itemTable } from '@/shared/persistence/database/schema';
import { ProtobufUtils } from '@/shared/serialization/protobuf';

vi.mock('better-sqlite3', async () => {
  const { createRequire } = await import('node:module');
  return { default: createRequire(import.meta.url)('better-sqlite3') };
});

function fixture(name: string) {
  return {
    name,
    email: name + '@example.test',
    token: {
      access_token: 'synthetic-access-' + name,
      refresh_token: 'synthetic-refresh-' + name,
      expiry_timestamp: 2000000000,
      project_id: 'test-project-' + name,
    },
  };
}

function reopen(file: string) {
  const raw = new Database(file, { readonly: true, fileMustExist: true });
  try {
    return drizzle(raw).select().from(itemTable).orderBy(itemTable.key).all();
  } finally {
    raw.close();
  }
}

const oauthKey = 'antigravityUnifiedStateSync.oauthToken';

function seedTopic(file: string, extra: Uint8Array) {
  const raw = new Database(file, { fileMustExist: true });
  try {
    const db = drizzle(raw);
    const key = eq(itemTable.key, oauthKey);
    const row = db.select().from(itemTable).where(key).get();
    if (!row?.value) {
      throw new Error('Missing fixture topic');
    }
    const value = Buffer.concat([Buffer.from(row.value, 'base64'), extra]).toString('base64');
    db.update(itemTable).set({ value }).where(key).run();
  } finally {
    raw.close();
  }
}

it('rolls back a partial account switch on disk and keeps the original backup across retry', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'agm-switch-rollback-'));
  const file = path.join(directory, 'state.vscdb');
  try {
    await createClientSqliteWriter(file, fixture('first'))();
    const unrelated = ProtobufUtils.createUnifiedTopicEntry('unrelated', Uint8Array.of(1, 2));
    // Hub stores this row as raw JSON, unlike the base64-wrapped OAuth entry.
    const context = ProtobufUtils.encodeLenDelimField(
      1,
      Buffer.concat([
        ProtobufUtils.encodeStringField(1, 'authStateWithContextSentinelKey'),
        ProtobufUtils.encodeLenDelimField(
          2,
          ProtobufUtils.encodeStringField(1, '{"token":{"accessToken":"synthetic-access-first"}}'),
        ),
      ]),
    );
    seedTopic(file, Buffer.concat([context, unrelated]));
    const before = reopen(file);
    const write = createClientSqliteWriter(file, fixture('second'));
    // Project encoding runs after the OAuth and user-status rows have been written.
    const encode = vi
      .spyOn(ProtobufUtils, 'createStringValuePayload')
      .mockImplementationOnce(() => {
        throw new Error('Interrupted project encoding');
      });
    try {
      await expect(write()).rejects.toThrow('Interrupted project encoding');
    } finally {
      encode.mockRestore();
    }
    expect(reopen(file)).toEqual(before);
    await write();
    const reference = path.join(directory, 'expected.vscdb');
    await createClientSqliteWriter(reference, fixture('second'))();
    const expected = reopen(reference).map((row) => {
      if (row.key !== oauthKey || !row.value) {
        return row;
      }
      const value = Buffer.concat([unrelated, Buffer.from(row.value, 'base64')]).toString('base64');
      return { ...row, value };
    });
    expect(reopen(file)).toEqual(expected);
    expect(reopen(file + '.account-switch.backup')).toEqual(before);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
