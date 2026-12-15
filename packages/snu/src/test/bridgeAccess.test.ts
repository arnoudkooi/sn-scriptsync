import test, { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { checkHealth, discoverBridge, ScriptSyncClient } from '../client.js';
import { inspectBridge } from '../cli/daemon.js';
import { probeServingBridge, servingGuard } from '../cli/detach.js';
import { reclaimPort } from '../cli/portReclaim.js';
import { resolveBridgeAttachment } from '../cli/attachment.js';
import { buildDoctorReport, collectDoctorSources, formatDoctorReport } from '../cli/doctor.js';

const deniedCode = 'E_BRIDGE_ACCESS_DENIED';
const token = 'private-test-token';
const healthy = () => new Response(JSON.stringify({
  status: 'success', apiVersion: 12, pid: process.pid, hostKind: 'vscode', commands: [],
}));

function socketFailure(code: string): Error {
  return new TypeError('fetch failed', { cause: Object.assign(new Error('socket error'), { code }) });
}

function fixture(t: TestContext, location: 'explicit' | 'workspace' | 'global' | 'absent' = 'workspace') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'snu-access-'));
  const home = path.join(root, 'home');
  const cwd = path.join(root, 'workspace');
  fs.mkdirSync(cwd);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  t.mock.method(require('os'), 'homedir', () => home);
  const portFile = location === 'global'
    ? path.join(home, '.sn-scriptsync/agent-port.json')
    : location === 'workspace' ? path.join(cwd, '.vscode/sn-agent-port.json')
    : path.join(root, 'explicit.json');
  if (location !== 'absent') {
    fs.mkdirSync(path.dirname(portFile), { recursive: true });
    fs.writeFileSync(portFile, JSON.stringify({ port: 1988, pid: process.pid, token }));
  }
  const options = { cwd, ...(location === 'explicit' ? { portFile } : {}) };
  return { options, portFile };
}

for (const code of ['EPERM', 'EACCES']) {
  test(`health distinguishes ${code} from an absent bridge`, async t => {
    t.mock.method(globalThis, 'fetch', async () => { throw socketFailure(code); });
    await assert.rejects(checkHealth(1977), (err: any) => {
      assert.equal(err.code, deniedCode);
      assert.deepEqual(err.details, { host: '127.0.0.1', port: 1977, osCode: code });
      assert.match(err.message, /network permissions/);
      assert.match(err.message, /do not restart/);
      return true;
    });
  });
}

test('health recognizes permissions nested in an aggregate cause', async t => {
  t.mock.method(globalThis, 'fetch', async () => {
    throw new TypeError('fetch failed', { cause: new AggregateError([socketFailure('EPERM')]) });
  });
  await assert.rejects(checkHealth(1977), { code: deniedCode });
});

test('a refused socket retains the ordinary unreachable error', async t => {
  t.mock.method(globalThis, 'fetch', async () => { throw socketFailure('ECONNREFUSED'); });
  await assert.rejects(checkHealth(1977), { code: 'E_BRIDGE_UNREACHABLE' });
});

for (const location of ['explicit', 'workspace', 'global', 'absent'] as const) {
  test(`discovery preserves permission denial through ${location} lookup`, async t => {
    const f = fixture(t, location);
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => { throw socketFailure('EPERM'); });
    await assert.rejects(discoverBridge(f.options), (err: any) => {
      assert.equal(err.code, deniedCode);
      assert.ok(!JSON.stringify(err.details).includes(token));
      return true;
    });
    assert.equal(fetchMock.mock.callCount(), 1, 'a denied probe must not fall through to recovery');
  });
}

test('a denied PID probe still requires a matching health response', async t => {
  const f = fixture(t);
  t.mock.method(process, 'kill', () => { throw Object.assign(new Error('denied'), { code: 'EPERM' }); });
  t.mock.method(globalThis, 'fetch', async () => healthy());
  assert.equal((await discoverBridge(f.options)).pid, process.pid);
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({
    status: 'success', apiVersion: 12, pid: process.pid + 1,
  })));
  await assert.rejects(discoverBridge({ portFile: f.portFile }), { code: 'E_STALE_PORT_FILE' });
});

test('a nonexistent PID is still stale, with no network probe', async t => {
  const f = fixture(t);
  t.mock.method(process, 'kill', () => { throw Object.assign(new Error('gone'), { code: 'ESRCH' }); });
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => healthy());
  await assert.rejects(discoverBridge({ portFile: f.portFile }), { code: 'E_STALE_PORT_FILE' });
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('lifecycle and port-reclaim probes do not treat denied access as a stopped bridge', async t => {
  const f = fixture(t);
  t.mock.method(globalThis, 'fetch', async () => { throw socketFailure('EACCES'); });
  await assert.rejects(inspectBridge(f.options), { code: deniedCode });
  await assert.rejects(probeServingBridge(f.options.cwd, 1977), { code: deniedCode });
});

test('MCP attachment stops on denied discovery before considering a replacement', async () => {
  let probed = false;
  await assert.rejects(resolveBridgeAttachment({
    discover: async () => { throw Object.assign(new Error('denied'), { code: deniedCode }); },
    probeHealth: async () => { probed = true; return undefined; },
  }), { code: deniedCode });
  assert.equal(probed, false);
});

test('a late permission denial prevents the reclaim guard from terminating a listener', async () => {
  let terminated = false;
  await assert.rejects(reclaimPort(1978, {
    findImpl: async () => ({ pid: 123, command: 'node snu.js serve' }),
    terminateImpl: async () => { terminated = true; return true; },
    isServing: servingGuard(async () => {
      throw Object.assign(new Error('denied'), { code: deniedCode });
    }, { graceMs: 0 }),
  }), { code: deniedCode });
  assert.equal(terminated, false);
});

test('a command denied after successful discovery is reported without replay', async t => {
  const f = fixture(t);
  let writes = 0;
  t.mock.method(globalThis, 'fetch', async (_url: any, init: any) => {
    if (init?.method !== 'POST') return healthy();
    writes++;
    throw socketFailure('EPERM');
  });
  const client = new ScriptSyncClient(f.options);
  await assert.rejects(client.execute({ command: 'update_record', params: {} }), { code: deniedCode });
  assert.equal(writes, 1);
});

test('doctor retains blocked ports and reports caller permissions instead of takeover advice', async t => {
  const f = fixture(t);
  t.mock.method(globalThis, 'fetch', async () => { throw socketFailure('EPERM'); });
  t.mock.method(require('../cli/portReclaim.js'), 'findPortListener', async () => ({ pid: process.pid, command: 'node snu serve' }));
  const sources = await collectDoctorSources({ cliVersion: 'test', cwd: f.options.cwd });
  const report = buildDoctorReport(sources);
  assert.deepEqual(report.bridge.accessDeniedPorts, [1977, 1988]);
  const text = formatDoctorReport(report);
  assert.match(text, /access denied by this environment/);
  assert.match(text, /Allow localhost connections/);
  assert.doesNotMatch(text, /alive but not answering|it can be taken over|No bridge answered/);
  assert.ok(!JSON.stringify(report).includes(token));
});
