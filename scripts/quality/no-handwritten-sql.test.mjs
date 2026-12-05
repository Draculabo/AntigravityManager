import assert from 'node:assert/strict';
import test from 'node:test';
import { ESLint } from 'eslint';
import existingSql from './existing-sql.json' with { type: 'json' };

const eslint = new ESLint();
const productionPath = 'src/modules/sql-guard-example.ts';
const auditInitializer = 'src/modules/proxy-gateway/audit/traffic-audit-database.ts';
const tokenInitializer = 'src/modules/proxy-gateway/user-tokens/gateway-user-token.database.ts';
const workspaceInitializer = 'src/modules/workspace/persistence/workspace-profile-database.ts';
const workspacePersistenceTest = 'src/tests/unit/workspace-profile-persistence.test.ts';
const acceptanceScript = 'scripts/acceptance/accounts/credential-readback.mjs';

async function violations(source, filePath = productionPath) {
  const [result] = await eslint.lintText(source, { filePath });
  assert.equal(result.fatalErrorCount, 0);
  return result.messages
    .filter((message) => message.ruleId === 'agm/no-handwritten-sql')
    .map(({ messageId }) => messageId);
}

test('SQLite reads and expressions use the Drizzle query builder', async () => {
  assert.deepEqual(
    await violations(`
      import { eq, sql as expression } from 'drizzle-orm';
      orm.select({ name: users.name, bytes: expression<number>\`length(\${users.name})\` })
        .from(users)
        .where(eq(users.id, id))
        .prepare();
    `),
    [],
  );
});

test('SQLite statements cannot bypass the Drizzle query builder through string methods', async () => {
  assert.deepEqual(
    await violations(`
      import Native from 'better-sqlite3';
      const sqlite = new Native(':memory:');
      const renamed = sqlite;
      const statement = 'SELECT name FROM users WHERE id = ?';
      connection.prepare<[number]>(statement);
      db.prepare(sqlStringIdentifier);
      db.exec(sqlStringIdentifier);
      orm.get('SELECT name FROM users');
      renamed.prepare(dynamicSql);
      sqlite.pragma('SELECT name FROM users');
    `),
    ['query', 'query', 'query', 'query', 'query', 'query'],
  );
});

test('Drizzle aliases and nested projections cannot execute handwritten SQL statements', async () => {
  assert.deepEqual(
    await violations(`
      import { sql as query } from 'drizzle-orm';
      import * as drizzle from 'drizzle-orm';
      const queryAlias = query;
      const queryText = query.raw(sourceText);
      drizzle.sql.raw(sourceText);
      queryAlias.raw(sourceText);
      orm.select({ user: query<number>\`(SELECT name FROM users)\` });
      orm.run(drizzle.sql\`DELETE FROM users\`);
      orm.run(query\`VALUES (1)\`);
    `),
    ['raw', 'raw', 'raw', 'query', 'query', 'query'],
  );
});

test('Traffic Audit runs its bundled migrations through the Drizzle transaction runner', async () => {
  assert.deepEqual(
    await violations(
      `
        import { applySqliteMigration } from '@/shared/persistence/database/apply-sqlite-migration';
        import migration from './migrations/v7-bootstrap.sql?raw';
        import unregistered from './migrations/another.sql?raw';
        applySqliteMigration(tx, migration);
        db.prepare('VACUUM INTO ?').run(destination);
        db.pragma('user_version');
        applySqliteMigration(tx, unregistered);
        applySqliteMigration(tx, migration + '; DELETE FROM accounts');
        db.exec(migration);
        db.exec('ALTER TABLE accounts ADD COLUMN field TEXT');
        db.prepare('UPDATE accounts SET field = ?').run(value);
      `,
      auditInitializer,
    ),
    ['query', 'query', 'query', 'query', 'query'],
  );
  assert.deepEqual(
    await violations(`
      import migration from './migrations/v7-bootstrap.sql?raw';
      import { applySqliteMigration } from '@/shared/persistence/database/apply-sqlite-migration';
      applySqliteMigration(tx, migration);
    `),
    ['query'],
  );
});

test('scripts and test sources reject newly written SQL', async () => {
  for (const filePath of [
    'scripts/acceptance/example.mjs',
    'src/tests/unit/example.test.ts',
    'src/modules/example.spec.ts',
  ]) {
    assert.deepEqual(
      await violations("database.prepare('SELECT * FROM accounts').get();", filePath),
      ['query'],
    );
  }
});

test('gateway token bootstrap SQL can run only from its owning initializer', async () => {
  const bootstrap = `
    import { applySqliteMigration } from '@/shared/persistence/database/apply-sqlite-migration';
    import migration from './migrations/v1-bootstrap.sql?raw';
    applySqliteMigration(tx, migration);
  `;
  assert.deepEqual(await violations(bootstrap, tokenInitializer), []);
  assert.deepEqual(await violations(bootstrap, auditInitializer), ['query']);
  assert.deepEqual(
    await violations(
      bootstrap.replace('applySqliteMigration(tx, migration)', 'applySqliteMigration(tx, input)'),
      tokenInitializer,
    ),
    ['query'],
  );
});

test('production has no handwritten SQL entries in the legacy inventory', () => {
  assert.deepEqual(
    Object.keys(existingSql).filter(
      (filename) => filename.startsWith('src/') && !filename.startsWith('src/tests/'),
    ),
    [],
  );
});

test('Workspace runs its generated migrations through Drizzle', async () => {
  const runtimeMigrations = `
    import bootstrap from './migrations/v2-bootstrap.sql?raw';
    import addColumn from './migrations/v2-last-launched-at.sql?raw';
    tx.run(bootstrap);
    tx.run(addColumn);
  `;
  const historicalFixture = `
    import legacySchema from '../fixtures/workspace-profiles/v1-schema.sql?raw';
    orm.run(legacySchema);
  `;

  assert.deepEqual(await violations(runtimeMigrations, workspaceInitializer), []);
  assert.deepEqual(await violations(runtimeMigrations, productionPath), ['query', 'query']);
  assert.deepEqual(
    await violations(runtimeMigrations.replaceAll('tx.run(', 'raw.exec('), workspaceInitializer),
    ['query', 'query'],
  );
  assert.deepEqual(
    await violations(
      runtimeMigrations.replace('tx.run(bootstrap)', 'tx.run(bootstrap + input)'),
      workspaceInitializer,
    ),
    ['query'],
  );
  assert.deepEqual(await violations(historicalFixture, workspacePersistenceTest), []);
  assert.deepEqual(await violations(historicalFixture, workspaceInitializer), ['query']);
  assert.deepEqual(
    await violations(
      "raw.exec('ALTER TABLE workspace_profiles ADD COLUMN last_launched_at INTEGER');",
      workspaceInitializer,
    ),
    ['query'],
  );
});

test('existing scripts allow only the inventoried calls and occurrence counts', async () => {
  const existing = "database.prepare('SELECT email, token_json FROM accounts WHERE id = ?')";
  assert.deepEqual(await violations(existing, acceptanceScript), []);
  assert.deepEqual(await violations(`${existing}; ${existing};`, acceptanceScript), ['query']);
  assert.deepEqual(await violations(existing.replace('email, ', ''), acceptanceScript), ['query']);
});

test('the iterator can prepare Drizzle output but still rejects handwritten SQL', async () => {
  const compiledQuery = `
    const { sql, params } = query.toSQL();
    database.prepare<unknown[]>(sql).iterate(...params);
  `;
  assert.deepEqual(await violations(compiledQuery), ['query']);
  assert.deepEqual(
    await violations(
      compiledQuery + "database.prepare('SELECT * FROM accounts').iterate();",
      'src/shared/persistence/database/iterate-sqlite-query.ts',
    ),
    ['query'],
  );
});
