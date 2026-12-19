import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import spawn from 'cross-spawn';
import { Command } from 'commander';
import { chromium } from 'playwright';
import { createCommand, connectBrowser, withAcceptanceDeadline } from './process-actions.mjs';
import { createCredentialReadback } from './credential-readback.mjs';
import { verifyClientIdentity } from './client-ui.mjs';
import { confirmOfficialIdeAgent, readOfficialSignedIn } from './official-auth-state.mjs';
import { readClassicTermsAcceptance } from './classic-terms-state.mjs';
import {
  captureWindowsCredential,
  restoreAfterClientShutdown,
} from './windows-credential-recovery.mjs';
import { assertSnapshotIsolation } from './snapshot-isolation.mjs';

const options = new Command()
  .requiredOption('--owner <owner>', 'cli or electron')
  .requiredOption('--runtime-root <path>', 'Runtime containing core, cli and native node_modules')
  .requiredOption(
    '--profile-home <path>',
    'Prepared isolated home containing two authorized accounts',
  )
  .requiredOption('--accounts-file <path>', 'JSON array containing the two account IDs')
  .requiredOption('--output <path>', 'Sanitized JSON report')
  .option(
    '--helpers <path>',
    'Compiled acceptance helpers',
    'out/account-switch-acceptance/helpers',
  )
  .option('--electron-bin <path>', 'Current Electron executable for the electron owner')
  .option('--electron-app <path>', 'Source application directory when using development Electron')
  .option('--attach-electron', 'Attach to the isolated Manager started with pnpm start', false)
  .option('--native-root <path>', 'ABI-compatible native libraries for the report process')
  .option('--target <target>', 'Only run one client: classic, ide or agy')
  .option(
    '--require-ide-agent',
    'Require IDE Agent identity independently of storage discovery',
    false,
  )
  .option(
    '--probe-cli',
    'Run a small real provider task through the official Antigravity CLI',
    false,
  )
  .option('--local-snapshots', 'Also verify A-B-A from local account snapshots', false)
  .option('--cold-restart', 'Also verify IDE identity after a stopped-client relaunch', false)
  .option(
    '--complete-client-setup',
    'Complete explicitly authorized official first-run setup without interaction-data collection',
    false,
  )
  .option(
    '--keep-client-running',
    'Exercise switching and snapshots with the desktop client running',
    false,
  )
  .parse()
  .opts();
assert(['cli', 'electron'].includes(options.owner));
assert(!options.target || ['classic', 'ide', 'agy'].includes(options.target));
assert(options.owner !== 'electron' || options.electronBin || options.attachElectron);
const runtime = path.resolve(options.runtimeRoot);
const home = path.resolve(options.profileHome);
const helperDirectory = path.resolve(options.helpers);
const ids = JSON.parse(await fs.readFile(options.accountsFile, 'utf8'));
assert.equal(ids.length, 2);
if (options.localSnapshots) {
  await assertSnapshotIsolation(home);
}
const environment = {
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  ANTIGRAVITY_DESKTOP_PREFERENCES_PATH: path.join(home, 'desktop-data', 'desktop-preferences.json'),
};
if (process.platform === 'win32') {
  Object.assign(environment, {
    APPDATA: path.join(home, 'AppData/Roaming'),
    LOCALAPPDATA: path.join(home, 'AppData/Local'),
  });
}
delete environment.ELECTRON_RUN_AS_NODE;
delete environment.NODE_PATH;
for (const variable of ['NODE_OPTIONS', 'NODE_PATH', 'ELECTRON_RUN_AS_NODE']) {
  delete environment[variable];
}
Object.assign(process.env, environment);
const require = createRequire(import.meta.url);
const runtimeRequire = createRequire(path.join(runtime, 'package.json'));
const nativeRequire = options.nativeRoot
  ? createRequire(path.join(path.resolve(options.nativeRoot), 'package.json'))
  : runtimeRequire;
// Select the actual native libraries for this runtime, without substituting their behavior.
const resolved = new Map(
  ['better-sqlite3', 'keytar', 'koffi', '@napi-rs/keyring'].map((name) => [
    name,
    nativeRequire.resolve(name),
  ]),
);
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
  return resolved.get(request) ?? originalResolve.call(this, request, ...args);
};
const library = require(path.join(helperDirectory, 'runtime.cjs'));
const Database = nativeRequire('better-sqlite3');
const config = JSON.parse(
  await fs.readFile(path.join(home, '.antigravity-agent/gui_config.json'), 'utf8'),
);
const classicProfile = path.join(home, 'client-classic');
if (!options.target || options.target === 'classic') {
  const profileArgument = config.antigravity_args?.find((argument) =>
    argument.startsWith('--user-data-dir='),
  );
  assert(profileArgument, 'Classic acceptance requires an explicit isolated user-data-dir');
  const configuredProfile = path.resolve(profileArgument.slice('--user-data-dir='.length));
  const expectedProfile = path.resolve(classicProfile);
  assert.equal(
    process.platform === 'win32' ? configuredProfile.toLowerCase() : configuredProfile,
    process.platform === 'win32' ? expectedProfile.toLowerCase() : expectedProfile,
    'Classic acceptance must inspect the configured isolated profile',
  );
}
const report = {
  version: 1,
  platform: process.platform,
  owner: options.owner,
  startedAt: new Date().toISOString(),
  results: [],
  cleanup: {},
};
const node = process.platform === 'win32' ? path.join(runtime, 'node/node.exe') : process.execPath;
const cli = path.join(
  runtime,
  runtime.endsWith('standalone') ? 'cli/main.cjs' : 'dist/cli/main.cjs',
);
const clients = new Map();
let desktopPort = process.platform === 'linux' ? 9430 : 9330;
const classicPort = process.platform === 'linux' ? 9441 : 9341;
const idePort = process.platform === 'linux' ? 9442 : 9342;
let desktop;
let desktopError;
let desktopExited = false;
let desktopBrowser;
let page;
let credentialRecovery;
let stage = 'startup';

const command = createCommand(environment);
// Allow the full five-minute Core mutation deadline plus transport and CLI startup overhead.
const windowsDesktopSwitchTimeout = process.platform === 'win32' ? 330_000 : undefined;

async function connect(port) {
  return connectBrowser(port, () => {
    if (port !== desktopPort) {
      return undefined;
    }
    return (
      desktopError ?? (desktopExited ? new Error('Manager Electron exited before CDP') : undefined)
    );
  });
}

async function invoke(name, input, timeout) {
  return withAcceptanceDeadline(
    () =>
      page.evaluate(
        async ({ name, input }) => {
          const parts = name.split('.');
          let operation = window.accountAcceptance;
          for (const part of parts) {
            operation = operation[part];
          }
          return operation(input);
        },
        { name, input },
      ),
    timeout,
  );
}

async function switchAccount(id, target, source = 'cloud') {
  const timeout = target === 'agy' ? undefined : windowsDesktopSwitchTimeout;
  const before =
    options.keepClientRunning && target !== 'agy'
      ? await library.prepareLaunchContext(target)
      : null;
  if (process.platform === 'linux' && target !== 'agy' && !options.keepClientRunning) {
    await closeTarget(target);
  }
  if (options.owner === 'cli') {
    await command(
      node,
      [cli, 'account', 'switch', id, '--target', target, '--source', source],
      timeout,
    );
  } else {
    await invoke(
      source === 'cloud' ? 'cloud.switchCloudAccount' : 'account.switchAccount',
      { accountId: id, appTarget: target },
      timeout,
    );
  }
  if (before) {
    const after = await library.prepareLaunchContext(target);
    return {
      clientWasRunning: before.processes.length > 0,
      mainProcessPreserved:
        before.processes.length > 0 &&
        before.processes.length === after.processes.length &&
        before.processes.every((original) =>
          after.processes.some(
            (current) =>
              original.pid === current.pid &&
              original.startTime !== undefined &&
              original.startTime === current.startTime &&
              original.executablePath === current.executablePath,
          ),
        ),
    };
  }
  return undefined;
}

async function closeTarget(target) {
  if (target === 'agy') {
    return;
  }
  const port = target === 'classic' ? classicPort : idePort;
  try {
    const browser =
      clients.get(target) ??
      (await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 1000 }));
    await browser
      .newBrowserCDPSession()
      .then((session) => session.send('Browser.close'))
      .catch(() => {});
    if (browser.isConnected()) {
      await Promise.race([browser.close().catch(() => {}), delay(3000)]);
    }
    clients.delete(target);
    await delay(1500);
  } catch {
    // The existing process guard still rejects unreadable or conflicting live clients.
  }
}

const { readTarget, expectedAccount } = createCredentialReadback({
  library,
  Database,
  config,
  home,
});

async function verify(target, id, alias, source, since) {
  return withAcceptanceDeadline(() => verifyWithinDeadline(target, id, alias, source, since));
}

async function verifyWithinDeadline(target, id, alias, source, since) {
  stage = 'read-target-token';
  const token = await readTarget(target);
  const expected = await expectedAccount(id);
  assert(token?.accessToken && token.refreshToken);
  stage = 'compare-refresh-token';
  assert.equal(token.refreshToken, expected.token.refresh_token);
  stage = 'google-identity';
  const response = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { Authorization: `Bearer ${token.accessToken}` },
    signal: AbortSignal.timeout(15000),
  });
  if (response.status !== 200) {
    const error = new Error('Google rejected the selected client session');
    error.code = `google-http-${response.status}`;
    throw error;
  }
  const profile = await response.json();
  assert.equal(profile.email.toLowerCase(), expected.email.toLowerCase());
  // A launched client can refresh its access token independently. Refresh-token ownership
  // and a live Google identity check establish the account without forbidding that refresh.
  const result = {
    target,
    source,
    account: alias,
    tokenReadback: true,
    accessTokenMatchesSaved: token.accessToken === expected.token.access_token,
    googleIdentity: true,
    identityHttpStatus: response.status,
  };
  if (process.platform === 'linux' && target !== 'agy') {
    result.switchMode = options.keepClientRunning
      ? 'client-running'
      : 'client-closed-before-switch';
  }
  if (target !== 'agy') {
    stage = 'client-window';
    const browser = await connect(target === 'classic' ? classicPort : idePort);
    clients.set(target, browser);
    Object.assign(
      result,
      await verifyClientIdentity(
        browser,
        expected.email,
        () => readOfficialSignedIn(home, target, since),
        {
          // A cold start must retain the accepted state without completing setup again.
          completeSetup: options.completeClientSetup && source !== 'cold-restart',
          ...(target === 'classic'
            ? {
                readTermsAcceptance: () =>
                  readClassicTermsAcceptance(classicProfile, expected.email),
              }
            : {}),
        },
      ),
    );
    if (!result.clientIdentityVisible && result.clientSignedIn && result.clientIdentityConfirmed) {
      result.clientVerification = 'official-auth-log-and-live-google';
    }
    if (
      (process.platform === 'win32' || process.platform === 'linux') &&
      target === 'ide' &&
      (options.requireIdeAgent ||
        (await library.resolveClientAccountStorage('ide', {
          executablePath: config.antigravity_ide_executable,
        })) === 'credential-store')
    ) {
      stage = 'agent-identity';
      result.agentIdentityConfirmed = await confirmOfficialIdeAgent(library, expected.email);
    }
  } else if (options.probeCli) {
    stage = 'official-client-task';
    const executable = config.antigravity_cli_executable;
    const { stdout, bytes } = await command(
      executable,
      [
        '--print',
        'Reply with exactly ACCOUNT_SWITCH_OK. Do not use tools.',
        '--output-format',
        'json',
        '--print-timeout',
        '60s',
      ],
      75000,
    );
    result.clientTask = stdout.includes('ACCOUNT_SWITCH_OK');
    result.clientTaskOutputBytes = bytes;
    assert(result.clientTask, 'Official client did not complete the provider task');
  }
  return result;
}

try {
  if (process.platform === 'win32') {
    credentialRecovery = captureWindowsCredential(nativeRequire, 'gemini:antigravity');
  }
  if (options.owner === 'cli') {
    stage = 'manager-cli-start';
    await command(node, [cli, 'service', 'start']);
  } else {
    if (!options.attachElectron) {
      stage = 'manager-electron-debug-port';
      const reservation = createServer();
      await new Promise((resolve, reject) => {
        reservation.once('error', reject);
        reservation.listen(0, '127.0.0.1', resolve);
      });
      const address = reservation.address();
      assert(address && typeof address === 'object');
      desktopPort = address.port;
      await new Promise((resolve, reject) => {
        reservation.close((error) => (error ? reject(error) : resolve()));
      });
    }
    const args = [
      ...(options.electronApp ? [path.resolve(options.electronApp)] : []),
      `--user-data-dir=${path.join(home, 'desktop-data')}`,
      `--remote-debugging-port=${desktopPort}`,
      '--disable-gpu',
      ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
    ];
    if (!options.attachElectron) {
      stage = 'manager-electron-launch';
      const executable = path.resolve(options.electronBin);
      desktop = spawn(executable, args, {
        cwd: path.dirname(executable),
        env: environment,
        windowsHide: true,
        stdio: 'ignore',
      });
      desktop.on('error', (error) => {
        desktopError = error;
      });
      desktop.once('exit', () => {
        desktopExited = true;
      });
      await once(desktop, 'spawn');
    }
    stage = 'manager-electron-debugger';
    desktopBrowser = await connect(desktopPort);
    stage = 'manager-electron-page';
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      page = desktopBrowser
        .contexts()
        .flatMap((context) => context.pages())
        .find(
          (candidate) =>
            candidate.url().startsWith('file:') || candidate.url().includes('localhost'),
        );
      if (page) {
        break;
      }
      await delay(500);
    }
    assert(page, 'Manager renderer did not open');
    stage = 'manager-electron-main';
    await page.getByRole('main').waitFor({ timeout: 30000 });
    stage = 'manager-electron-fixture';
    await page.evaluate(await fs.readFile(path.join(helperDirectory, 'renderer.js'), 'utf8'));
  }
  for (const target of options.target ? [options.target] : ['agy', 'classic', 'ide']) {
    const snapshots = [];
    for (const [index, alias] of [
      [0, 'A'],
      [1, 'B'],
      [0, 'A'],
    ]) {
      const started = Date.now();
      try {
        stage = 'switch';
        const processObservation = await switchAccount(ids[index], target);
        const result = await verify(target, ids[index], alias, 'cloud', started);
        if (processObservation) {
          Object.assign(result, processObservation);
        }
        if (options.localSnapshots && snapshots.length < 2) {
          stage = 'snapshot';
          if (process.platform === 'linux' && target !== 'agy' && !options.keepClientRunning) {
            // These official Linux clients overwrite argv, hiding their profile argument.
            // Collect after closing instead of relaxing the production directory guard.
            await closeTarget(target);
            result.snapshotCollection = 'client-closed';
          }
          const snapshot =
            options.owner === 'cli'
              ? JSON.parse(
                  (await command(node, [cli, 'account', 'snapshot', '--target', target])).stdout,
                )
              : await invoke('account.addAccountSnapshot', { appTarget: target });
          snapshots.push(snapshot.id);
        }
        const status = target !== 'agy' && !result.clientIdentityConfirmed ? 'partial' : 'passed';
        report.results.push({ ...result, elapsedMs: Date.now() - started, status });
        console.log(JSON.stringify({ target, source: 'cloud', account: alias, status }));
      } catch (error) {
        report.results.push({
          target,
          source: 'cloud',
          account: alias,
          status: 'failed',
          stage,
          errorKind: error.name,
          errorCode: error.code ?? null,
          clientPages: error.clientPages,
          clientFailures: error.clientFailures,
          failureCategories: error.failureCategories,
          elapsedMs: Date.now() - started,
        });
        console.log(
          JSON.stringify({
            target,
            source: 'cloud',
            account: alias,
            status: 'failed',
            stage,
            errorCode: error.code ?? null,
          }),
        );
        if (error.code === 'acceptance-operation-timeout') {
          throw error;
        }
        break;
      }
    }
    if (options.localSnapshots && snapshots.length === 2) {
      for (const [index, alias] of [
        [0, 'A'],
        [1, 'B'],
        [0, 'A'],
      ]) {
        try {
          const started = Date.now();
          const processObservation = await switchAccount(snapshots[index], target, 'local');
          const result = await verify(target, ids[index], alias, 'local', started);
          if (processObservation) {
            Object.assign(result, processObservation);
          }
          report.results.push({
            ...result,
            status: target !== 'agy' && !result.clientIdentityConfirmed ? 'partial' : 'passed',
          });
          console.log(
            JSON.stringify({
              target,
              source: 'local',
              account: alias,
              status: report.results.at(-1).status,
            }),
          );
        } catch (error) {
          report.results.push({
            target,
            source: 'local',
            account: alias,
            status: 'failed',
            stage,
            errorKind: error.name,
            errorCode: error.code ?? null,
          });
          if (error.code === 'acceptance-operation-timeout') {
            throw error;
          }
          break;
        }
      }
    }
    if (
      options.coldRestart &&
      target === 'ide' &&
      !report.results.some((result) => result.target === target && result.status !== 'passed')
    ) {
      stage = 'cold-restart';
      const context = await library.prepareLaunchContext('ide');
      await library.stopFromContext(context, 15000, { forceAfterTimeout: true });
      const since = Date.now();
      await library.startFromContext({ ...context, processes: [] });
      const result = await verify(target, ids[0], 'A', 'cold-restart', since);
      report.results.push({
        ...result,
        status: result.clientIdentityConfirmed ? 'passed' : 'partial',
      });
    }
    const browser = clients.get(target);
    if (browser) {
      await browser
        .newBrowserCDPSession()
        .then((session) => session.send('Browser.close'))
        .catch(() => {});
      if (browser.isConnected()) {
        await Promise.race([browser.close().catch(() => {}), delay(3000)]);
      }
      clients.delete(target);
      await delay(1500);
    }
  }
} catch (error) {
  report.failure = {
    stage,
    errorKind: error.name,
    errorCode: error.code ?? null,
    failureCategories: error.failureCategories,
  };
} finally {
  if (options.owner === 'cli') {
    await command(node, [cli, 'service', 'stop']).then(
      () => {
        report.cleanup.ownerStopped = true;
      },
      () => {
        report.cleanup.ownerStopped = false;
      },
    );
  }
  for (const port of (options.target ? [options.target] : ['classic', 'ide']).flatMap((target) =>
    target === 'classic' ? [classicPort] : target === 'ide' ? [idePort] : [],
  )) {
    try {
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 1000 });
      await browser
        .newBrowserCDPSession()
        .then((session) => session.send('Browser.close'))
        .catch(() => {});
      if (browser.isConnected()) {
        await Promise.race([browser.close().catch(() => {}), delay(3000)]);
      }
    } catch {
      // Only close the clients launched with this acceptance run's debugging ports.
    }
  }
  if (desktopBrowser) {
    await desktopBrowser
      .newBrowserCDPSession()
      .then((session) => session.send('Browser.close'))
      .catch(() => {});
  }
  if (desktopBrowser?.isConnected()) {
    await Promise.race([desktopBrowser.close().catch(() => {}), delay(3000)]);
  }
  desktop?.kill();
  for (const target of options.target ? [options.target] : ['classic', 'ide']) {
    if (target === 'agy') {
      continue;
    }
    try {
      const context = await library.prepareLaunchContext(target, {
        userDataDir: path.join(home, `client-${target}`),
      });
      await library.stopFromContext(context, 15000, { forceAfterTimeout: true });
      const stopped = await library.prepareLaunchContext(target, {
        userDataDir: path.join(home, `client-${target}`),
      });
      assert.equal(stopped.processes.length, 0, 'Acceptance client is still running');
      report.cleanup[`${target}ClientStopped`] = true;
    } catch {
      report.cleanup[`${target}ClientStopped`] = false;
    }
  }
  if (credentialRecovery) {
    try {
      report.cleanup.originalCredentialRestored = restoreAfterClientShutdown(
        credentialRecovery,
        report.cleanup.ideClientStopped !== false && report.cleanup.classicClientStopped !== false,
      );
    } catch (error) {
      report.cleanup.originalCredentialRestored = false;
      report.cleanup.credentialRecoveryError = error instanceof Error ? error.name : 'UnknownError';
    }
  }
  report.finishedAt = new Date().toISOString();
  report.status =
    report.failure ||
    report.cleanup.originalCredentialRestored === false ||
    report.cleanup.ownerStopped === false ||
    report.cleanup.ideClientStopped === false ||
    report.cleanup.classicClientStopped === false ||
    report.results.some((result) => result.status === 'failed') ||
    !report.results.length
      ? 'failed'
      : report.results.some((result) => result.status === 'partial')
        ? 'partial'
        : 'passed';
  await fs.mkdir(path.dirname(path.resolve(options.output)), { recursive: true });
  await fs.writeFile(options.output, JSON.stringify(report, null, 2) + '\n');
  console.log(
    JSON.stringify({
      status: report.status,
      checks: report.results.length,
      output: path.resolve(options.output),
    }),
  );
  process.exitCode = report.status === 'passed' ? 0 : 1;
}
