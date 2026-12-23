import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { StandaloneDispatcher } from '../server/dispatcher.js';
import { StandaloneWsBridge } from '../server/wsBridge.js';
import { PendingRegistry } from '../server/pendingRegistry.js';
import { STANDALONE_COMMANDS } from '../server/commands.js';
import { getToolByName } from '../registry.js';
import { formatHumanOutput } from '../cli/format.js';

const origin = 'https://testinst.service-now.com';
async function fixture(t: any, connected = true) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'snu-discovery-'));
  const pending = new PendingRegistry();
  const ws = new StandaloneWsBridge(0, pending, 30_000, 'test-bridge');
  ws.isServerRunning = () => true;
  ws.hasBrowserClient = () => connected;
  const state = ws.getHelperState();
  state.tier = 'pro'; state.proFeatures = true;
  state.build = { extensionName: 'SN Utils', extensionVersion: 'test' };
  state.capabilities = { protocolVersion: 1, commandReview: 1, instanceSecurityGates: 1, usageSession: 'SECRET' };
  state.instanceGates.set(origin, { instanceOrigin: origin, revision: 1, receivedAt: Date.now(), gates: { createArtifacts: 'approve', backgroundScripts: 'auto', deleteRecords: 'off', restRequest: 'auto', browserDebugger: 'off' } });
  state.liveInstances.set(origin, { name: 'testinst', url: origin, g_ck: 'SECRET', lastActiveAt: Date.now() });
  const messages: any[] = [];
  ws.sendToBrowser = message => {
    messages.push(message);
    pending.resolve(message.agentRequestId, { success: true, status: 200, data: { result: [{ sys_id: 'a' }] } });
  };
  const dispatcher = new StandaloneDispatcher({ cwd: root, wsBridge: ws, pending, configOptions: { settingsFile: '', env: {} }, cliFlags: { updateRecords: true, createArtifacts: true, backgroundScripts: false } });
  t.after(() => { pending.rejectAll('E_CANCELLED', 'test done'); fs.rmSync(root, { force: true, recursive: true }); });
  const run = async (params = {}) => {
    const response = await dispatcher.dispatch({ id: 'discovery', command: 'get_discovery', instance: 'testinst', params });
    assert.equal(response.status, 'success', response.error);
    return response.result;
  };
  return { run, ws, state, messages, dispatcher };
}
const entry = (result: any, name: string) => result.commands.find((c: any) => c.name === name);

test('standalone discovery lists only installed commands, probes read-only auth, and strips secrets', async t => {
  const h = await fixture(t);
  const result = await h.run();
  assert.deepEqual(result.commands.map((c: any) => c.name).sort(), [...STANDALONE_COMMANDS].sort());
  assert.equal(result.serviceNowReady, true);
  assert.equal(result.helper.source, 'helper_handshake');
  assert.equal(entry(result, 'update_record').policy.approval, 'helper_review');
  assert.equal(entry(result, 'run_background_script').availability.status, 'blocked', 'standalone host denial wins over instance auto');
  assert.ok(!JSON.stringify(result).includes('SECRET'));
  assert.equal(h.messages.length, 1);
  assert.equal(h.messages[0].method, 'GET');
  assert.equal(h.messages[0].endpoint, '/api/now/table/sys_user');
  assert.match(formatHumanOutput('get_discovery', result), /ScriptSync discovery/);
});

test('unsupported command inspection includes its schema and explains the host limitation', async t => {
  const h = await fixture(t);
  const result = await h.run({ command: 'capture_full_page' });
  assert.equal(result.commands.length, 1);
  assert.equal(result.commands[0].availability.reasons[0].code, 'E_UNSUPPORTED_HOST');
  assert.ok(result.commands[0].paramsSchema.properties.selector);
});

test('debugger discovery reports the build requirement and follows the connected Debug helper', async t => {
  const h = await fixture(t);
  h.state.instanceGates.get(origin)!.gates.browserDebugger = 'auto';
  const options = { command: 'take_screenshot', params: { cdp: true } };
  const regular = (await h.run(options)).commands[0];
  assert.deepEqual(regular.availability.reasons.map((r: any) => r.code), ['E_CDP_UNAVAILABLE']);
  h.state.cdp = { available: true, reason: null };
  const debug = (await h.run(options)).commands[0];
  assert.equal(debug.availability.status, 'available');
  assert.equal(debug.policy.gates[0].host, true);
});

test('disconnected standalone discovery stays useful without network calls', async t => {
  const h = await fixture(t, false);
  const result = await h.run();
  assert.equal(result.serviceNowReady, false);
  assert.equal(result.helper, null);
  assert.equal(h.messages.length, 0);
  assert.equal(entry(result, 'get_discovery').availability.status, 'available');
});

test('discovery follows the standalone gate resolver, including missing keys and boolean grants', async t => {
  const h = await fixture(t);
  const gates = h.state.instanceGates.get(origin)!.gates;
  delete (gates as any).createArtifacts;
  const missing = await h.run({ command: 'update_record' });
  assert.equal(missing.commands[0].policy.gates[0].instance, h.ws.getInstanceGate(origin, 'updateRecords'));
  assert.equal(missing.commands[0].policy.approval, 'helper_review');
  gates.updateRecords = true;
  const legacy = await h.run({ command: 'update_record' });
  assert.equal(legacy.commands[0].availability.status, 'available');
});

test('CLI/MCP discovery adapters preserve intended params without executing the inspected command', () => {
  const tool = getToolByName('snu_discover')!;
  assert.deepEqual(tool.mapInput({ instance: 'testinst', command: 'rest_request', params: '{"method":"DELETE"}', 'include-schemas': true }), {
    command: 'get_discovery', instance: 'testinst', params: { command: 'rest_request', includeSchemas: true, params: { method: 'DELETE' } },
  });
  assert.throws(() => tool.mapInput({ params: '{}' }), /require command/);
  assert.throws(() => tool.mapInput({ command: 'query_records', params: '[]' }), /object/);
  assert.throws(() => tool.mapInput({ command: 'query_records', params: 'invalid' }), /JSON/);
});

test('both hosts ship identical discovery logic and generated metadata', () => {
  const repo = path.resolve(__dirname, '../../../..');
  for (const name of ['discovery.ts', 'commandCatalog.ts']) {
    assert.equal(fs.readFileSync(path.join(repo, 'src/agent', name), 'utf8'), fs.readFileSync(path.join(repo, 'packages/snu/src/server', name), 'utf8'), name);
  }
});
