// Runs production stop logic against disposable WinForms windows, never installed clients.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync, spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import ts from 'typescript';

assert.equal(process.platform, 'win32');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agm-graceful-close-'));
const exe = path.join(root, 'fixture.exe');
const source = path.join(root, 'fixture.cs');
fs.writeFileSync(
  source,
  `using System; using System.IO; using System.Windows.Forms;
class Confirmation : Form {
  public string Marker;
  protected override void WndProc(ref Message message) {
    if (message.Msg == 0x0010) { File.WriteAllText(Marker+".dialog-close", "WM_CLOSE"); }
    base.WndProc(ref message);
  }
}
class Fixture {
  [STAThread] static void Main(string[] args) {
    if (args[1] == "child") {
      while (!File.Exists(args[0]+".saved") && !File.Exists(args[0]+".child-stop")) {
        System.Threading.Thread.Sleep(50);
      }
      return;
    }
    if (args[1] == "pending-path") {
      var child = System.Diagnostics.Process.Start(Application.ExecutablePath, ((char)34) + args[0] + ((char)34) + " child");
      File.WriteAllText(args[0]+".child", child.Id.ToString());
    }
    var form = new Form(); form.Text = "Disposable account switch fixture";
    form.Shown += (s,e) => File.WriteAllText(args[0]+".ready", "ready");
    if (args[1] == "refuse") {
      var confirmation = new Confirmation(); confirmation.Marker=args[0]; confirmation.Text = "Disposable owned confirmation";
      confirmation.FormClosed += (s,e) => File.WriteAllText(args[0]+".dialog-closed", "closed");
      confirmation.Shown += (s,e) => File.WriteAllText(args[0]+".dialog-ready", "ready");
      form.Shown += (s,e) => confirmation.Show(form);
    }
    form.FormClosing += (s,e) => {
      File.WriteAllText(args[0]+".requested", "normal close received");
      if (args[1] == "refuse") { e.Cancel = true; return; }
      File.WriteAllText(args[0]+".saved", "in-memory conversation flushed");
    };
    Application.Run(form);
  }
}`,
);
const compiler = 'C:/Windows/Microsoft.NET/Framework64/v4.0.30319/csc.exe';
execFileSync(
  compiler,
  ['/nologo', '/target:winexe', '/r:System.Windows.Forms.dll', `/out:${exe}`, source],
  { timeout: 15000, windowsHide: true, maxBuffer: 4096 },
);
const stopSource = fs.readFileSync('src/modules/antigravity-runtime/stop.ts', 'utf8');
const compiled = ts.transpileModule(stopSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const nativeRequire = createRequire(import.meta.url);
function loadProductionModule(file, dependencies = {}) {
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
  const exported = {};
  new Function('require', 'exports', code)(
    (name) => dependencies[name] ?? nativeRequire(name),
    exported,
  );
  return exported;
}
const processErrors = loadProductionModule('src/modules/antigravity-runtime/processErrors.ts', {
  '@/shared/errors/appError': loadProductionModule('src/shared/errors/appError.ts'),
});
const nativeHandles = loadProductionModule(
  'src/modules/antigravity-runtime/windowsSwitchProcessHandles.ts',
  { './processErrors': processErrors },
);
const nativeClose = loadProductionModule('src/modules/antigravity-runtime/windowsNormalClose.ts', {
  './processErrors': processErrors,
  '@/shared/observability/processDiagnostic': loadProductionModule(
    'src/shared/observability/processDiagnostic.ts',
  ),
});
const nativeQuery = loadProductionModule('src/shared/platform/nativeProcessQuery.ts', {
  '@/shared/errors/error-guards': loadProductionModule('src/shared/errors/error-guards.ts'),
});
let child;
let hideDescendantPath = false;
let descendant;
let descendantStopMarker;
let exited;
const context = { target: 'ide', executablePath: exe, processes: [] };
const dependencies = {
  '@/shared/logging/logger': { logger: { warn() {} } },
  '@/shared/platform/paths': { isWsl: () => false },
  './processObserver': {
    getProcessProbeTimeout: () => 1000,
    observeProcesses: async (_target, timeout) =>
      (await nativeQuery.readNativeProcessSnapshot(timeout))
        .filter((row) => row.pid === child.pid && row.exe === exe)
        .map((row) => ({
          pid: row.pid,
          executablePath: row.exe,
          args: [],
          startTime: row.startTime,
        })),
  },
  './launchContext': {
    assertContextProcesses: () => {},
    filterContextProcesses: (_context, processes) => processes,
  },
  './processErrors': processErrors,
  '@/shared/errors/error-guards': loadProductionModule('src/shared/errors/error-guards.ts'),
  './runtimePlatform': { usesWindowsRuntime: () => true },
  './stopNativeProcessTree': { stopNativeProcessTree: () => assert.fail('Unexpected Linux path') },
  './windowsNormalClose': nativeClose,
  './windowsSwitchProcessHandles': nativeHandles,
  '@/shared/platform/nativeProcessQuery': {
    readNativeProcessSnapshot: async (timeout) =>
      (await nativeQuery.readNativeProcessSnapshot(timeout)).map((row) =>
        hideDescendantPath && row.parentPid === child.pid ? { ...row, exe: undefined } : row,
      ),
  },
  '@/shared/platform/antigravityProcessIdentity': loadProductionModule(
    'src/shared/platform/antigravityProcessIdentity.ts',
  ),
  './windowsInterop': { readWslWindowsProcesses: () => assert.fail('Unexpected WSL path') },
};
dependencies['@/modules/antigravity-runtime/processObserver'] = dependencies['./processObserver'];
dependencies['@/modules/antigravity-runtime/launchContext'] = dependencies['./launchContext'];
dependencies['./stopWindowsClientForSwitch'] = loadProductionModule(
  'src/modules/antigravity-runtime/stopWindowsClientForSwitch.ts',
  dependencies,
);
const exported = {};
new Function('require', 'exports', compiled)(
  (name) => dependencies[name] ?? nativeRequire(name),
  exported,
);
try {
  for (const [mode, hidden] of [
    ['accept', false],
    ['accept', true],
    ['pending-path', false],
    ['refuse', false],
  ]) {
    const marker = path.join(root, `${mode}-${hidden ? 'hidden' : 'visible'}`);
    hideDescendantPath = mode === 'pending-path';
    exited = false;
    child = spawn(exe, [marker, mode], { stdio: 'ignore', windowsHide: hidden });
    child.once('exit', () => {
      exited = true;
    });
    const deadline = Date.now() + 10000;
    while (
      (!fs.existsSync(marker + '.ready') ||
        (mode === 'refuse' && !fs.existsSync(marker + '.dialog-ready'))) &&
      Date.now() < deadline
    ) {
      await delay(100);
    }
    assert(fs.existsSync(marker + '.ready'), 'Fixture window must be ready');
    if (mode === 'pending-path') {
      const descendantPid = Number(fs.readFileSync(marker + '.child', 'utf8'));
      descendant = (await nativeQuery.readNativeProcessSnapshot(3000)).find(
        (row) => row.pid === descendantPid,
      );
      assert(descendant, 'Fixture child must be running before close');
      descendantStopMarker = marker + '.child-stop';
    }
    if (mode === 'refuse') {
      assert(fs.existsSync(marker + '.dialog-ready'), 'Owned confirmation must be ready');
    }
    if (mode === 'accept' || mode === 'pending-path') {
      const captured = await dependencies['./processObserver'].observeProcesses('ide', 3000);
      const capturedContext = { ...context, processes: captured };
      await exported.stopFromContext(capturedContext, 7000, {
        forceAfterTimeout: mode === 'pending-path',
      });
      assert(exited);
      assert.equal(fs.readFileSync(marker + '.saved', 'utf8'), 'in-memory conversation flushed');
      if (mode === 'pending-path') {
        const descendantPid = Number(fs.readFileSync(marker + '.child', 'utf8'));
        const rows = await nativeQuery.readNativeProcessSnapshot(3000);
        assert(!rows.some((row) => row.pid === descendantPid), 'Unreadable child must exit');
      }
    } else {
      await assert.rejects(exported.stopFromContext(context, 2500), {
        messageKey: 'process-runtime.exit-unconfirmed',
      });
      assert.equal(exited, false, 'A refused close must leave the client alive');
      assert(fs.existsSync(marker + '.requested'));
      assert.equal(fs.existsSync(marker + '.saved'), false);
      assert.equal(
        fs.existsSync(marker + '.dialog-close'),
        false,
        'Owned confirmation must remain open',
      );
      assert.equal(
        fs.existsSync(marker + '.dialog-closed'),
        false,
        'Owned confirmation must not be dismissed',
      );
      const captured = await dependencies['./processObserver'].observeProcesses('ide', 3000);
      assert.equal(captured.length, 1, 'Force requires a freshly captured fixture identity');
      await exported.stopFromContext({ ...context, processes: captured }, 2500, {
        forceAfterTimeout: true,
      });
      const cleanupDeadline = Date.now() + 5000;
      while (!exited && Date.now() < cleanupDeadline) {
        await delay(50);
      }
      assert(exited, 'Switch must force the refused fixture to exit');
      assert.equal(
        fs.existsSync(marker + '.saved'),
        false,
        'Forced close cannot claim a saved buffer',
      );
    }
    console.log(JSON.stringify({ mode, hidden, result: 'passed' }));
  }
} finally {
  if (descendantStopMarker) {
    fs.writeFileSync(descendantStopMarker, 'cleanup');
  }
  if (child && !exited) {
    child.kill();
    const cleanupDeadline = Date.now() + 5000;
    while (!exited && Date.now() < cleanupDeadline) {
      await delay(50);
    }
  }
  if (descendant) {
    const deadline = Date.now() + 5000;
    let running;
    do {
      running = (await nativeQuery.readNativeProcessSnapshot(3000)).some(
        (row) => row.pid === descendant.pid && row.startTime === descendant.startTime,
      );
      if (running) {
        await delay(50);
      }
    } while (running && Date.now() < deadline);
    assert.equal(running, false, 'Fixture child cleanup must complete');
  }
  assert(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep));
  fs.rmSync(root, { recursive: true, force: true });
}
