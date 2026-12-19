// Uses synthetic credentials and isolated files; it never opens an installed client's state.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import ts from 'typescript';

const require = createRequire(import.meta.url);
if (process.platform === 'win32' && !process.versions.electron) {
  const result = spawnSync(require('electron'), [fileURLToPath(import.meta.url)], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    encoding: 'utf8',
    timeout: 30000,
  });
  process.stdout.write(result.stdout ?? '');
  process.stderr.write(result.stderr ?? '');
  if (result.error) {
    throw result.error;
  }
  process.exit(result.status ?? 1);
}

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = fs.realpathSync(os.tmpdir());
const root = fs.mkdtempSync(path.join(base, 'agm-client-write-'));
assert(path.resolve(root).startsWith(base + path.sep));
const primary = path.join(root, 'User', 'globalStorage', 'state.vscdb');
fs.mkdirSync(path.dirname(primary), { recursive: true });
const originalResolve = Module._resolveFilename;
const originalLoad = Module._load;
const nativeWindows = process.platform === 'win32';
const credentialService = 'AntigravityManager.Acceptance.' + path.basename(root);
const credentialAccount = 'synthetic';
const credentialTarget = credentialService + ':' + credentialAccount;
const agyGeminiDirectory = path.join(root, '.gemini');
const agyFiles = [
  path.join(agyGeminiDirectory, 'antigravity-cli', 'antigravity-oauth-token'),
  path.join(agyGeminiDirectory, 'oauth_creds.json'),
  path.join(agyGeminiDirectory, 'google_accounts.json'),
];
let failAgyReadback = false;
const nativeDependencies = process.env.AGM_CLIENT_NATIVE_DEPS;
const NativeDatabase = nativeDependencies
  ? createRequire(path.join(nativeDependencies, 'package.json'))('better-sqlite3')
  : require('better-sqlite3');
Module._resolveFilename = function (request, ...args) {
  return originalResolve.call(
    this,
    request.startsWith('@/') ? path.join(repo, 'src', request.slice(2)) : request,
    ...args,
  );
};
Module._load = function (request, ...args) {
  // Match Vite's raw source imports in this CommonJS-only fixture.
  if (request.endsWith('.sql?raw') || request.endsWith('.py?raw')) {
    const file = originalResolve.call(this, request.slice(0, -4), ...args);
    return fs.readFileSync(file, 'utf8');
  }
  if (nativeWindows && request === './windowsCredentialStore') {
    const store = originalLoad.call(this, request, ...args);
    return {
      ...store,
      readWindowsCredentialSnapshot: async (target) => {
        assert.equal(target, 'gemini:antigravity');
        return store.readWindowsCredentialSnapshot(credentialTarget);
      },
      restoreWindowsCredentialSnapshot: async (target, saved) => {
        assert.equal(target, 'gemini:antigravity');
        return store.restoreWindowsCredentialSnapshot(credentialTarget, saved);
      },
      readWindowsCredential: async (target) => {
        assert.equal(target, 'gemini:antigravity');
        if (failAgyReadback) {
          failAgyReadback = false;
          throw new Error('fixture vault readback unavailable');
        }
        return store.readWindowsCredential(credentialTarget);
      },
      matchesWindowsCredentialWrite: (current, username, payload) => {
        assert.equal(username, 'antigravity');
        return store.matchesWindowsCredentialWrite(current, credentialAccount, payload);
      },
      writeWindowsCredential: async (target, account, payload) => {
        assert.deepEqual([target, account], ['gemini:antigravity', 'antigravity']);
        await store.writeWindowsCredential(credentialTarget, credentialAccount, payload);
        const records = await require('keytar').findCredentials(credentialTarget);
        assert.deepEqual(records, [{ account: credentialAccount, password: payload }]);
      },
    };
  }
  if (
    nativeWindows &&
    request === 'node:os' &&
    /[\\/](agyCliTokenStore|googleOAuthCredentialStore|clientAccountWrite)\.ts$/.test(
      args[0]?.filename,
    )
  ) {
    return { ...os, homedir: () => root };
  }
  if (request === 'better-sqlite3') {
    return NativeDatabase;
  }
  if (request === '@/shared/platform/paths') {
    return {
      getAntigravityDbPaths: (_target, options) => [
        path.join(options?.userDataDir ?? root, 'User', 'globalStorage', 'state.vscdb'),
      ],
      getAntigravityExecutablePath: () => undefined,
    };
  }
  if (request === '@/shared/logging/logger') {
    return { logger: { info() {}, warn() {}, error() {}, debug() {} } };
  }
  if (request === '@/modules/antigravity-runtime') {
    return {
      ...require('../src/modules/antigravity-runtime/credentials/clientAccountWrite.ts'),
      prepareLaunchContext: async () => ({ pathOptions: { userDataDir: root } }),
      ...require('../src/modules/antigravity-runtime/credentials/antigravityCredentialStore.ts'),
    };
  }
  return originalLoad.call(this, request, ...args);
};
require.extensions['.ts'] = (module, filename) => {
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
  module._compile(code, filename);
};

let database;
try {
  const Database = require('better-sqlite3');
  const {
    prepareClientAccountWrite,
  } = require('../src/modules/antigravity-runtime/credentials/clientAccountWrite.ts');
  const {
    backupAccount,
    restoreAccount,
  } = require('../src/modules/account/persistence/antigravity-state-database.ts');
  const {
    credentialsFromAccountBackup,
  } = require('../src/modules/account/persistence/snapshotCredentials.ts');
  const { ProtobufUtils } = require('../src/shared/serialization/protobuf.ts');
  database = new Database(primary);
  database.pragma('journal_mode = WAL');
  database.pragma('wal_autocheckpoint = 0');
  database.exec('CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value TEXT)');
  const insert = database.prepare('INSERT OR REPLACE INTO ItemTable (key,value) VALUES (?,?)');
  const account = (id) => ({
    email: id + '@example.invalid',
    name: id,
    token: {
      access_token: 'synthetic-access-' + id,
      refresh_token: 'synthetic-refresh-' + id,
      expiry_timestamp: 1900000000,
      id_token: 'synthetic-id-' + id,
      ...(id === 'a' ? { project_id: 'synthetic-project-a' } : {}),
    },
  });
  const a = account('a');
  const b = account('b');
  if (process.platform === 'darwin') {
    insert.run('workspace.keep', 'workspace-state');
    insert.run('antigravityAuthStatus', 'preserved');
    insert.run('google.antigravity', 'preserved');
    insert.run('jetskiStateSync.agentManagerInitState', 'previous');
    const read = (key) =>
      database.prepare('SELECT value FROM ItemTable WHERE key = ?').get(key)?.value;
    for (const selected of [a, b, a]) {
      const writer = await prepareClientAccountWrite(selected, 'ide', { userDataDir: root });
      await writer.write();
      const token = ProtobufUtils.extractOAuthTokenDetailsFromUnifiedStateEntry(
        read('antigravityUnifiedStateSync.oauthToken'),
      );
      assert.equal(token.accessToken, selected.token.access_token);
      assert.equal(token.refreshToken, selected.token.refresh_token);
      assert.equal(token.idToken, selected.token.id_token);
      assert.equal(read('workspace.keep'), 'workspace-state');
      assert.equal(read('antigravityAuthStatus'), 'preserved');
      assert.equal(read('google.antigravity'), 'preserved');
      assert.equal(read('jetskiStateSync.agentManagerInitState'), undefined);
      if (!selected.token.project_id) {
        assert.equal(read('antigravityUnifiedStateSync.enterprisePreferences'), undefined);
      }
    }
    database.exec(
      "CREATE TRIGGER reject_status BEFORE INSERT ON ItemTable WHEN NEW.key='antigravityUnifiedStateSync.userStatus' BEGIN SELECT RAISE(ABORT,'fixture-write-failed'); END",
    );
    const failed = await prepareClientAccountWrite(b, 'ide', { userDataDir: root });
    await assert.rejects(failed.write(), /fixture-write-failed/);
    assert.equal(
      ProtobufUtils.extractOAuthTokenDetailsFromUnifiedStateEntry(
        read('antigravityUnifiedStateSync.oauthToken'),
      ).accessToken,
      b.token.access_token,
    );
    console.log(
      JSON.stringify({
        platform: 'darwin',
        status: 'passed',
        checks: [
          'SQLite A-B-A',
          'ID token',
          'project clearing',
          'unrelated rows',
          'partial statement failure',
        ],
        keychainExecuted: false,
      }),
    );
  } else {
    insert.run('workspace.keep', 'workspace-state');
    const previousTopic = ProtobufUtils.createUnifiedStateEntry(
      'unrelatedSentinel',
      new Uint8Array([4, 5, 6]),
    );
    insert.run('antigravityUnifiedStateSync.oauthToken', previousTopic);
    const recoveryPath = primary.replace(/\.vscdb$/, '.vscdb.backup');
    fs.writeFileSync(recoveryPath, 'untouched-client-recovery');

    const first = await prepareClientAccountWrite(a, 'ide', { userDataDir: root });
    await first.write();
    const captured = await backupAccount(
      { id: 'a', email: a.email, name: a.name, created_at: '2026-01-01', last_used: '2026-01-01' },
      'ide',
      { userDataDir: root },
    );
    assert.deepEqual(credentialsFromAccountBackup(captured), {
      ...a,
      token: { ...a.token, is_gcp_tos: false },
    });
    const second = await prepareClientAccountWrite(b, 'ide', { userDataDir: root });
    await second.write();
    await second.write();
    const read = (key) =>
      database.prepare('SELECT value FROM ItemTable WHERE key = ?').get(key)?.value;
    assert.equal(read('antigravityUnifiedStateSync.enterprisePreferences'), undefined);
    const backup = new Database(primary + '.account-switch.backup', { readonly: true });
    assert.equal(
      JSON.parse(
        backup.prepare("SELECT value FROM ItemTable WHERE key='antigravityAuthStatus'").get().value,
      ).email,
      a.email,
    );
    backup.close();
    await restoreAccount(captured, 'ide', { userDataDir: root });
    const token = ProtobufUtils.extractOAuthTokenDetailsFromUnifiedStateEntry(
      read('antigravityUnifiedStateSync.oauthToken'),
    );
    assert.equal(token.accessToken, a.token.access_token);
    assert.equal(token.idToken, a.token.id_token);
    assert.equal(read('workspace.keep'), 'workspace-state');
    assert.equal(fs.readFileSync(recoveryPath, 'utf8'), 'untouched-client-recovery');
    if (nativeWindows) {
      const {
        readAntigravityCredentialStoreToken,
        readClientAccountToken,
        writeAntigravityCredentialStoreToken,
        writeVerifiedWindowsAntigravityCredential,
      } = require('../src/modules/antigravity-runtime/credentials/antigravityCredentialStore.ts');
      const {
        buildWindowsAgentCredentialPayload,
      } = require('../src/modules/antigravity-runtime/credentials/antigravityCredentialPayload.ts');
      const {
        readWindowsCredential,
      } = require('../src/modules/antigravity-runtime/credentials/windowsCredentialStore.ts');
      for (const selected of [a, b, a]) {
        await writeAntigravityCredentialStoreToken(selected.token);
        const expected = {
          accessToken: selected.token.access_token,
          refreshToken: selected.token.refresh_token,
          expiryTimestamp: selected.token.expiry_timestamp,
          idToken: selected.token.id_token,
          ...(selected.token.project_id ? { projectId: selected.token.project_id } : {}),
        };
        assert.deepEqual(await readAntigravityCredentialStoreToken(), expected);
        assert.deepEqual(await readAntigravityCredentialStoreToken(), expected);
        await writeVerifiedWindowsAntigravityCredential(
          buildWindowsAgentCredentialPayload(selected),
        );
        const payload = JSON.parse(await readWindowsCredential(credentialTarget));
        assert.equal(payload.id_token_email, selected.email);
        assert.equal(payload.id_token, selected.token.id_token);
        assert.equal(payload.token.expires_in, 3599);
        assert.deepEqual(await readAntigravityCredentialStoreToken(), {
          ...expected,
          accountEmail: selected.email,
        });
      }
      const hostCredential = await readAntigravityCredentialStoreToken();
      const {
        readWindowsCredentialSnapshot,
        restoreWindowsCredentialSnapshot,
      } = require('../src/modules/antigravity-runtime/credentials/windowsCredentialStore.ts');
      const originalCredential = await readWindowsCredentialSnapshot(credentialTarget);
      assert(originalCredential);
      await writeAntigravityCredentialStoreToken(b.token);
      await restoreWindowsCredentialSnapshot(credentialTarget, originalCredential);
      assert.deepEqual(await readWindowsCredentialSnapshot(credentialTarget), originalCredential);
      assert.deepEqual(await readAntigravityCredentialStoreToken(), hostCredential);
      await restoreWindowsCredentialSnapshot(credentialTarget, null);
      assert.equal(await readWindowsCredentialSnapshot(credentialTarget), null);
      await restoreWindowsCredentialSnapshot(credentialTarget, originalCredential);
      const profileA = path.join(root, 'profile-a');
      const profileB = path.join(root, 'profile-b');
      for (const [profile, selected] of [
        [profileA, a],
        [profileB, b],
      ]) {
        const writer = await prepareClientAccountWrite(selected, 'ide', { userDataDir: profile });
        assert.equal(writer.storage, 'sqlite');
        await writer.write();
      }
      const profileAToken = () => {
        const db = new Database(path.join(profileA, 'User/globalStorage/state.vscdb'), {
          readonly: true,
        });
        try {
          return ProtobufUtils.extractOAuthTokenDetailsFromUnifiedStateEntry(
            db
              .prepare('SELECT value FROM ItemTable WHERE key = ?')
              .get('antigravityUnifiedStateSync.oauthToken').value,
          );
        } finally {
          db.close();
        }
      };
      assert.equal(profileAToken().refreshToken, a.token.refresh_token);
      await (await prepareClientAccountWrite(a, 'ide', { userDataDir: profileB })).write();
      assert.equal(profileAToken().refreshToken, a.token.refresh_token);
      assert.deepEqual(await readAntigravityCredentialStoreToken(), hostCredential);
      const hub = path.join(agyGeminiDirectory, 'antigravity');
      const fallback = path.join(hub, 'antigravity-oauth-token');
      fs.mkdirSync(hub, { recursive: true });
      for (const selected of [a, b, a]) {
        const writer = await prepareClientAccountWrite(selected, 'classic', {
          userDataDir: path.join(root, 'classic'),
          executablePath: path.join(root, 'classic', 'Antigravity.exe'),
        });
        assert.equal(writer.storage, 'credential-store');
        await writer.write();
        const bytes = fs.readFileSync(fallback, 'utf8');
        assert.equal(bytes, await readWindowsCredential(credentialTarget));
        assert.equal(JSON.parse(bytes).token.refresh_token, selected.token.refresh_token);
      }
      const classicBeforeAgy = fs.readFileSync(fallback);
      for (const selected of [b, a, b]) {
        const writer = await prepareClientAccountWrite(selected, 'agy');
        assert.equal(writer.storage, 'credential-store');
        await writer.write();
        const cliToken = JSON.parse(fs.readFileSync(agyFiles[0], 'utf8')).token;
        assert.deepEqual(fs.readFileSync(fallback), classicBeforeAgy);
        assert.equal(cliToken.access_token, selected.token.access_token);
        assert.equal(cliToken.refresh_token, selected.token.refresh_token);
        const oauth = JSON.parse(fs.readFileSync(agyFiles[1], 'utf8'));
        assert.equal(oauth.access_token, selected.token.access_token);
        assert.equal(oauth.refresh_token, selected.token.refresh_token);
        assert.equal(JSON.parse(fs.readFileSync(agyFiles[2], 'utf8')).active, selected.email);
        const nativePayload = JSON.parse(await readWindowsCredential(credentialTarget));
        assert.equal(nativePayload.id_token_email, selected.email);
        assert.equal(nativePayload.id_token, selected.token.id_token);
        assert.deepEqual(await readClientAccountToken('agy'), {
          accountEmail: selected.email,
          accessToken: selected.token.access_token,
          refreshToken: selected.token.refresh_token,
          expiryTimestamp: selected.token.expiry_timestamp,
          idToken: selected.token.id_token,
          ...(selected.token.project_id ? { projectId: selected.token.project_id } : {}),
        });
      }
      const priorAgyCredential = await readWindowsCredentialSnapshot(credentialTarget);
      const priorAgyFiles = agyFiles.map((file) => fs.readFileSync(file));
      failAgyReadback = true;
      await assert.rejects((await prepareClientAccountWrite(a, 'agy')).write(), {
        rollback: 'succeeded',
      });
      assert.deepEqual(await readWindowsCredentialSnapshot(credentialTarget), priorAgyCredential);
      assert.deepEqual(
        agyFiles.map((file) => fs.readFileSync(file)),
        priorAgyFiles,
      );
    }
    const rowsBeforeFailure = database.prepare('SELECT * FROM ItemTable ORDER BY key').all();
    database.exec(
      "CREATE TRIGGER reject_auth BEFORE INSERT ON ItemTable WHEN NEW.key='antigravityAuthStatus' BEGIN SELECT RAISE(ABORT,'fixture-write-failed'); END",
    );
    const failed = await prepareClientAccountWrite(b, 'ide', { userDataDir: root });
    await assert.rejects(failed.write(), /fixture-write-failed/);
    assert.deepEqual(
      database.prepare('SELECT * FROM ItemTable ORDER BY key').all(),
      rowsBeforeFailure,
    );
    assert.equal(fs.readFileSync(recoveryPath, 'utf8'), 'untouched-client-recovery');
    console.log(
      JSON.stringify({
        platform: process.platform,
        runtime: process.versions.electron ? 'Electron' : 'Node',
        checks: [
          'A-B-A credentials and idToken',
          'missing project cleared',
          'WAL online backup',
          'hot rewrite preserves first backup',
          'unrelated state preserved',
          'recovery file untouched',
          'primary write transaction rollback',
          ...(nativeWindows
            ? [
                'native Windows exact-target A-B-A, independent enumeration and nondestructive reads',
                'Windows IDE identity envelope round-trips through the native store',
                'Classic Hub fallback matches native A-B-A and survives agy B-A-B',
                'Agy CLI switches update the Windows credential and preserve file mirrors',
                'Agy CLI readback failure restores exact native and file snapshots',
                'IDE profile writes preserve peer SQLite and host credentials',
              ]
            : []),
        ],
        status: 'passed',
      }),
    );
  }
} finally {
  database?.close();
  if (nativeWindows) {
    const library = require('koffi').load(
      path.win32.join(process.env.SystemRoot, 'System32', 'Advapi32.dll'),
    );
    try {
      library.func('int __stdcall CredDeleteW(str16 target, uint32_t type, uint32_t flags)')(
        credentialTarget,
        1,
        0,
      );
    } finally {
      library.unload();
    }
  }
  Module._resolveFilename = originalResolve;
  Module._load = originalLoad;
  assert(path.resolve(root).startsWith(base + path.sep));
  fs.rmSync(root, { recursive: true, force: true });
}
