import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium } from 'playwright';
import { build, loadConfigFromFile } from 'vite';
import { loginSettings } from '../helpers/windows-login-settings.mjs';

const mac = process.platform === 'darwin';
const troubleshoot = process.env.AGM_VERIFY_TROUBLESHOOTING === '1';
assert(
  process.platform === 'win32' || (mac && troubleshoot),
  'macOS requires explicit troubleshooting acceptance',
);
assert.equal(process.argv.length, 3, 'Supply the actual packaged desktop executable');
const executable = await realpath(path.resolve(process.argv[2]));
assert.equal(path.basename(executable), mac ? 'antigravity-manager' : 'antigravity-manager.exe');
const project = process.cwd();
const temporaryParent = await realpath(os.tmpdir());
const directory = await mkdtemp(path.join(temporaryParent, 'agm-packaged-desktop-'));
const home = path.join(directory, 'home');
const userData = path.join(directory, 'desktop-data');
const backup = path.join(directory, 'login-settings.json');
const children = [];
const memory = [];
let connection;
const resources = path.join(
  path.dirname(executable),
  mac ? '../Resources' : 'resources',
  'standalone',
);
const keychains = path.join(home, 'Library', 'Keychains');
let linked = false;
const loadPackaged = createRequire(path.join(resources, 'package.json'));
const environment = {
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  APPDATA: path.join(home, 'AppData', 'Roaming'),
  LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
};
delete environment.NODE_OPTIONS;
delete environment.NODE_PATH;
delete environment.ELECTRON_RUN_AS_NODE;

async function defaultKeychain(env) {
  const probe = spawnSync('/usr/bin/security', ['default-keychain', '-d', 'user'], {
    env,
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(probe.status, 0, 'The signed-in macOS user needs a default keychain');
  return realpath(probe.stdout.trim().replace(/^"|"$/g, ''));
}

async function prepareMacProfile() {
  const expected = await defaultKeychain(process.env);
  // Chromium can block before its first window when the temporary HOME hides the login keychain.
  await mkdir(path.dirname(keychains));
  await symlink(path.join(os.homedir(), 'Library', 'Keychains'), keychains);
  linked = true;
  assert.equal(await defaultKeychain(environment), expected, 'Unexpected isolated keychain');
  console.log('The isolated profile resolves the signed-in user’s default keychain.');
}

function observeMemory(role, pid) {
  assert(Number.isSafeInteger(pid) && pid > 0);
  const result = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      `$sample = Get-Process -Id ${pid} -ErrorAction Stop; @{workingSetKiB=[math]::Ceiling($sample.WorkingSet64/1024); peakWorkingSetKiB=[math]::Ceiling($sample.PeakWorkingSet64/1024)} | ConvertTo-Json -Compress`,
    ],
    { windowsHide: true, encoding: 'utf8', timeout: 5000, maxBuffer: 4000 },
  );
  assert(!result.error && result.status === 0, 'Process memory observation failed');
  const sample = JSON.parse(result.stdout);
  assert(Number.isSafeInteger(sample.workingSetKiB) && sample.workingSetKiB > 0);
  assert(
    Number.isSafeInteger(sample.peakWorkingSetKiB) &&
      sample.peakWorkingSetKiB >= sample.workingSetKiB,
  );
  memory.push({ role, ...sample });
}

async function until(check, timeout = 45_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) {
      return result;
    }
    await wait(100);
  }
  throw new Error('Packaged desktop observation timed out');
}

async function launch() {
  const reservation = createServer();
  await new Promise((resolve, reject) => {
    reservation.once('error', reject);
    reservation.listen(0, '127.0.0.1', resolve);
  });
  const address = reservation.address();
  assert(address && typeof address !== 'string');
  await new Promise((resolve) => reservation.close(resolve));
  const child = spawn(
    executable,
    [`--user-data-dir=${userData}`, `--remote-debugging-port=${address.port}`],
    { env: environment, cwd: path.dirname(executable), windowsHide: true, stdio: 'ignore' },
  );
  children.push(child);
  await once(child, 'spawn');
  const endpoint = `http://127.0.0.1:${address.port}`;
  await until(async () => {
    assert.equal(child.exitCode, null, 'Packaged desktop exited before window readiness');
    try {
      const response = await fetch(`${endpoint}/json/version`, {
        signal: AbortSignal.timeout(1500),
      });
      return response.ok;
    } catch {
      return false;
    }
  });
  const browser = await chromium.connectOverCDP(endpoint);
  const page = await until(() =>
    browser
      .contexts()[0]
      ?.pages()
      .find((candidate) => candidate.url().startsWith('file:')),
  );
  await page.getByRole('main').waitFor({ state: 'visible', timeout: 45_000 });
  await page.locator('a[href="/settings"]').first().click();
  await page
    .getByRole('heading', { name: 'Settings', exact: true })
    .waitFor({ state: 'visible', timeout: 15_000 });
  return { child, browser, page };
}

async function verifyTroubleshooting(page) {
  const dialog = page.getByRole('dialog');
  const root = path.join(userData, 'diagnostics');
  const guide = path.join(path.dirname(resources), 'diagnosis', 'SKILL.md');
  assert.equal(
    await readFile(guide, 'utf8'),
    await readFile('src/modules/app-shell/diagnosis/SKILL.md', 'utf8'),
  );
  // Capture the exact handoff without overwriting the user's clipboard.
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, 'writeText', {
      configurable: true,
      value: async (text) => {
        window.copiedDiagnosis = text;
      },
    });
  });
  await page.getByRole('button', { name: 'Copy instructions', exact: true }).click();
  await page.waitForFunction(() => Boolean(window.copiedDiagnosis));
  const instruction = await page.evaluate(() => {
    delete navigator.clipboard.writeText;
    const text = window.copiedDiagnosis;
    delete window.copiedDiagnosis;
    return text;
  });
  assert.equal(instruction, `Read “${guide}” and troubleshoot Antigravity Manager automatically.`);
  assert.deepEqual(await readdir(root), []);
  console.log('Installed Skill and direct handoff without a report passed.');
  await page.getByRole('button', { name: 'Troubleshoot', exact: true }).click();
  await dialog
    .getByRole('textbox')
    .fill('Fixture failure\nfixture@example.invalid\nCookie: synthetic=hidden');
  await dialog.getByRole('button', { name: 'Preview', exact: true }).click();
  const system = dialog.getByRole('checkbox', { name: 'System and versions' });
  await system.waitFor();
  assert.doesNotMatch(await dialog.innerText(), /example\.invalid|synthetic=hidden/);
  await system.click();
  await dialog.getByRole('button', { name: 'Create local package' }).click();
  await dialog.getByRole('button', { name: 'Copy instructions' }).waitFor();
  const [id] = await readdir(root);
  const folder = path.join(root, id);
  const prompt = await dialog.locator('pre').innerText();
  assert(prompt.includes(JSON.stringify(path.join(folder, 'SKILL.md'))));
  assert(prompt.includes(JSON.stringify(path.join(resources, 'node', mac ? 'node' : 'node.exe'))));
  assert.equal((await readdir(folder)).length, 6);
  const skill = await readFile(path.join(folder, 'SKILL.md'), 'utf8');
  assert.equal(skill, await readFile('src/modules/app-shell/diagnosis/SKILL.md', 'utf8'));
  const report = await readFile(path.join(folder, 'diagnostic-context.json'), 'utf8');
  assert.match(report, /Fixture failure/);
  assert.doesNotMatch(report, /example\.invalid|synthetic=hidden|"environment"/);
  await dialog.getByRole('button', { name: 'Saved packages' }).click();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await dialog.getByText('No saved packages.').waitFor();
  assert.deepEqual(await readdir(root), []);
  await page.keyboard.press('Escape');
  console.log(
    'Packaged troubleshooting preview, selection, bundled Skill, paths and deletion passed.',
  );
}

async function closeDesktop(desktop) {
  const closed = once(desktop.child, 'exit');
  const session = await desktop.browser.newBrowserCDPSession();
  // Electron's Browser.close invokes Browser::Quit, including the before-quit drain.
  session.send('Browser.close').catch(() => undefined);
  await Promise.race([
    closed,
    wait(40_000, undefined, { ref: false }).then(() => {
      throw new Error('Packaged desktop did not finish its terminal shutdown');
    }),
  ]);
  assert.equal(desktop.child.exitCode, 0);
  await desktop.browser.close();
}

function runCli(command) {
  const result = spawnSync(
    path.join(resources, 'node', 'node.exe'),
    [path.join(resources, 'cli', 'main.cjs'), 'service', command],
    {
      env: environment,
      cwd: directory,
      encoding: 'utf8',
      windowsHide: true,
      // Allow the CLI's 90-second startup deadline to report its own outcome.
      timeout: command === 'start' ? 100_000 : 25_000,
      maxBuffer: 8000,
    },
  );
  if (result.error) {
    throw result.error;
  }
  assert.equal(result.status, 0, (result.stderr ?? '').slice(-2000));
}

try {
  if (!mac) {
    await writeFile(backup, loginSettings('snapshot', backup));
  }
  await mkdir(userData, { recursive: true });
  await mkdir(path.join(home, '.antigravity-agent'), { recursive: true });
  const loaded = await loadConfigFromFile(
    { command: 'build', mode: 'production' },
    path.join(project, 'vite.core.config.mts'),
  );
  assert(loaded);
  await build({
    ...loaded.config,
    configFile: false,
    plugins: [
      {
        name: 'use-packaged-process-query',
        enforce: 'pre',
        resolveId(source) {
          if (source === '@draculabo/sysinfo-process-enhanced') {
            // The fixture observes processes through the packaged native binary, not Rollup.
            return { id: loadPackaged.resolve(source), external: true };
          }
        },
      },
    ],
    logLevel: 'error',
    ssr: { noExternal: true, external: [] },
    build: {
      ...loaded.config.build,
      outDir: path.join(directory, 'fixture'),
      sourcemap: false,
      rollupOptions: {
        external: [],
        input: path.join(project, 'scripts/acceptance/runtime/packaged-desktop-fixture.ts'),
        output: { format: 'cjs', entryFileNames: 'fixture.cjs' },
      },
    },
  });
  const fixture = await import(pathToFileURL(path.join(directory, 'fixture', 'fixture.cjs')).href);
  const preferencesPath = path.join(userData, 'desktop-preferences.json');
  if (mac) {
    environment.ANTIGRAVITY_DESKTOP_PREFERENCES_PATH = preferencesPath;
    await prepareMacProfile();
  }
  await writeFile(
    path.join(home, '.antigravity-agent', 'gui_config.json'),
    JSON.stringify(fixture.config),
  );
  await writeFile(
    preferencesPath,
    JSON.stringify({
      version: 1,
      preferences: { ...fixture.preferences, owner_mode: 'desktop-embedded' },
    }),
  );
  connection = fixture.connection(home);
  const desktopEmbedded = await launch();
  if (troubleshoot) {
    await verifyTroubleshooting(desktopEmbedded.page);
  }
  if (mac) {
    await closeDesktop(desktopEmbedded);
  } else {
    await verifyWindowsLifecycle(desktopEmbedded, preferencesPath);
  }
} finally {
  await cleanup();
}

async function verifyWindowsLifecycle(desktopEmbedded, preferencesPath) {
  assert.deepEqual(await connection.probe(), {
    version: 1,
    kind: 'desktop',
    pid: desktopEmbedded.child.pid,
  });
  observeMemory('desktop-embedded-main', desktopEmbedded.child.pid);
  await desktopEmbedded.page.screenshot({
    path: path.join(project, 'artifacts/runtime24-desktop-embedded.png'),
  });
  await closeDesktop(desktopEmbedded);
  assert.equal(await connection.probe(), null);
  console.log(
    'Actual packaged Electron desktop-embedded startup, navigation and terminal release passed.',
  );

  const preferences = JSON.parse(await readFile(preferencesPath, 'utf8'));
  preferences.preferences.owner_mode = 'standalone-core';
  await writeFile(preferencesPath, JSON.stringify(preferences));
  const standaloneCore = await launch();
  const handshake = await connection.management.handshake();
  assert.notEqual(handshake.pid, standaloneCore.child.pid);
  assert.deepEqual(await connection.probe(), { version: 1, kind: 'core', pid: handshake.pid });
  observeMemory('standalone-core-desktop-main', standaloneCore.child.pid);
  observeMemory('standalone-core-idle', handshake.pid);
  await standaloneCore.page.screenshot({
    path: path.join(project, 'artifacts/runtime24-desktop-standalone-core.png'),
  });
  await closeDesktop(standaloneCore);
  assert.equal(await connection.probe(), null);
  console.log(
    'Actual packaged Electron standalone-core startup, navigation and launched-core terminal release passed.',
  );

  const reopened = await launch();
  assert.equal(
    JSON.parse(await readFile(preferencesPath, 'utf8')).preferences.owner_mode,
    'standalone-core',
  );
  assert.equal((await connection.probe()).kind, 'core');
  await closeDesktop(reopened);
  assert.equal(await connection.probe(), null);
  console.log('Actual packaged desktop preference restart and standalone-core reopen passed.');

  runCli('start');
  const external = await connection.management.handshake();
  const attached = await launch();
  assert.equal((await connection.management.handshake()).epoch, external.epoch);
  await closeDesktop(attached);
  assert.equal((await connection.management.handshake()).epoch, external.epoch);
  runCli('stop');
  await until(async () => (await connection.probe()) === null);
  console.log('Packaged CLI start/stop and actual Electron external-core retention passed.');

  const crashingDesktop = await launch();
  const retained = await connection.management.handshake();
  const crashedExit = once(crashingDesktop.child, 'exit');
  crashingDesktop.child.kill('SIGKILL');
  await crashedExit;
  await crashingDesktop.browser.close();
  assert.equal((await connection.management.handshake()).epoch, retained.epoch);
  const afterCrash = await launch();
  assert.equal((await connection.management.handshake()).epoch, retained.epoch);
  await closeDesktop(afterCrash);
  assert.equal((await connection.management.handshake()).epoch, retained.epoch);
  runCli('stop');
  await until(async () => (await connection.probe()) === null);
  console.log(
    'Actual Electron crash/restart retained one core owner without a desktop-embedded fallback.',
  );
  const lostCoreDesktop = await launch();
  const lost = await connection.management.handshake();
  assert.equal((await connection.probe()).pid, lost.pid);
  process.kill(lost.pid, 'SIGKILL');
  console.log('Attached core termination requested.');
  // Wait for OS termination before querying the lease: an in-flight identity reply can be truncated.
  await until(() => {
    try {
      process.kill(lost.pid, 0);
      return false;
    } catch (error) {
      if (error.code === 'ESRCH') {
        return true;
      }
      throw error;
    }
  });
  console.log('Attached core process termination observed.');
  await until(async () => {
    try {
      return (await connection.probe()) === null;
    } catch (error) {
      // Windows can finish a previously accepted pipe connection after its owner has died.
      // Keep waiting for actual endpoint absence; a persistent malformed endpoint still fails.
      if (error instanceof SyntaxError) {
        return false;
      }
      throw error;
    }
  });
  console.log('Attached core endpoint release observed.');
  console.log('Closing the desktop attached to the terminated core.');
  await closeDesktop(lostCoreDesktop);
  console.log('Probing ownership after the original desktop exited.');
  assert.equal(await connection.probe(), null);
  console.log('Launching the desktop after core loss.');
  const afterCoreCrash = await launch();
  console.log('Probing ownership after the replacement desktop became ready.');
  assert.equal((await connection.probe()).kind, 'core');
  await closeDesktop(afterCoreCrash);
  console.log('Probing ownership after the replacement desktop exited.');
  assert.equal(await connection.probe(), null);
  console.log(
    'Actual core loss while Electron is attached and subsequent standalone-core restart passed.',
  );
}

async function cleanup() {
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill(mac ? 'SIGKILL' : 'SIGTERM');
      await exited;
    }
  }
  try {
    if ((await connection?.probe())?.kind === 'core') {
      await connection.management.shutdown();
      await until(async () => (await connection.probe()) === null, 15_000);
    }
  } finally {
    if (linked) {
      await unlink(keychains);
    }
    if (!mac) {
      loginSettings('restore', backup);
      assert.equal(loginSettings('snapshot', backup), (await readFile(backup, 'utf8')).trim());
      console.log('Application login settings restored.');
    }
  }
  assert.equal(path.dirname(await realpath(directory)), temporaryParent);
  assert(path.basename(directory).startsWith('agm-packaged-desktop-'));
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(
  `Desktop acceptance active resource types: ${process.getActiveResourcesInfo().join(', ')}`,
);
if (!mac) {
  await writeFile(
    process.env.AGM_TEST_DESKTOP_MEMORY_OUTPUT ??
      path.join(project, 'artifacts/runtime24-desktop-memory.json'),
    `${JSON.stringify(memory, null, 2)}\n`,
  );
  console.log(`Actual desktop main/idle core memory KiB: ${JSON.stringify(memory)}`);
}
