import { test, after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { createHarness } from './helpers/commandHarness';
import { discover, DiscoveryHost } from '../agent/discovery';
import { COMMAND_CATALOG } from '../agent/commandCatalog';

const harness = createHarness();
const { getCommand, commandNames } = require('../agent/commands');
const { setRuntime } = require('../agent/runtime');
setRuntime({ hasBrowserClient: () => true, isServerRunning: () => true, log() {}, sendToBrowser() {} });
after(() => harness.cleanup());
const origin = 'https://testinst.service-now.com';
const allGates = { backgroundScripts: true, deleteRecords: true, createArtifacts: true, updateRecords: true, browserDebugger: true, restRequest: true };
function fixture(overrides: Record<string, any> = {}) {
  const calls: string[] = [];
  const capabilities = {
    tier: 'pro', proFeatures: true, cdp: { available: false, reason: 'E_CDP_UNAVAILABLE' },
    capabilities: { protocolVersion: 1, commandReview: 1, instanceSecurityGates: 1, recordBatch: 1, attachmentDownload: 1, sdkDeploy: 1 },
    instanceGates: { [origin]: { gates: { backgroundScripts: 'auto', deleteRecords: 'off', createArtifacts: 'approve', browserDebugger: 'off', restRequest: 'auto' } } },
    ...overrides.capabilities,
  };
  const host: DiscoveryHost = {
    commands: commandNames(), hostGates: allGates, reviewWrites: false, reviewHighRisk: true,
    resolveInstance: () => 'testinst',
    read: async command => {
      calls.push(command);
      if (command === 'negotiate') return { hostKind: 'vscode', serverRunning: true, browserConnected: true, helper: { usageSession: 'SECRET' }, ...overrides.bridge };
      if (command === 'list_instances') return { instances: [{ name: 'testinst', url: origin, g_ck: 'SECRET' }] };
      if (command === 'get_capabilities') { if (overrides.capabilityError) throw new Error('SECRET'); return capabilities; }
      if (command === 'auth_status') return { state: 'AUTH_OK', ok: true, detail: 'SECRET', ...overrides.auth };
      throw new Error('Unexpected read: ' + command);
    },
    ...overrides.host,
  };
  return { host, calls };
}
const entry = (result: any, name: string) => result.commands.find((item: any) => item.name === name);

test('catalog exactly matches registered handlers, including factory commands and aliases', () => {
  assert.deepEqual(COMMAND_CATALOG.map(c => c.name), commandNames());
  for (const metadata of COMMAND_CATALOG) {
    const handler = getCommand(metadata.name);
    assert.equal(metadata.summary, handler.docs.summary, metadata.name);
    assert.equal(metadata.requiresInstance, !handler.noInstance, metadata.name);
    assert.equal(metadata.requiresBrowser, !!handler.requiresBrowser, metadata.name);
    assert.equal(metadata.paramsSchema.type, 'object');
  }
  assert.equal(COMMAND_CATALOG.find(c => c.name === 'pull_artifacts').paramsSchema.required[0], 'table');
});

test('discovery works offline without probing the browser or exposing session material', async () => {
  const { host, calls } = fixture({ bridge: { browserConnected: false } });
  const result = await discover(host);
  assert.deepEqual(calls, ['negotiate', 'list_instances']);
  assert.equal(result.serviceNowReady, false);
  assert.equal(entry(result, 'get_discovery').availability.status, 'available');
  assert.equal(entry(result, 'query_records').availability.status, 'blocked');
  assert.match(result.next, /\/token/);
  assert.ok(!JSON.stringify(result).includes('SECRET'));
  assert.ok(result.commands.every(c => !c.paramsSchema));
});

test('uses per-instance editor gates, inherits updateRecords, and distinguishes CDP from screenshots', async () => {
  const { host } = fixture({ host: { hostGates: {} } });
  const result = await discover(host);
  assert.equal(result.serviceNowReady, true);
  assert.equal(entry(result, 'update_record').policy.approval, 'helper_review');
  assert.equal(entry(result, 'update_record').availability.status, 'approval_required');
  assert.equal(entry(result, 'run_background_script').policy.approval, 'none');
  assert.equal(entry(result, 'capture_full_page').availability.status, 'blocked');
  assert.equal(entry(result, 'take_screenshot').availability.status, 'conditional');
  assert.match(entry(result, 'take_screenshot').availability.notes.join(' '), /E_SCREENSHOT_PERMISSION/);
  assert.ok(!JSON.stringify(result).includes('SECRET'));
});

test('inspecting REST params uses actual policy without executing it', async () => {
  const { host, calls } = fixture();
  const result = await discover(host, 'testinst', { command: 'rest_request', params: { endpoint: '/api/now/table/incident', method: 'DELETE' } });
  assert.deepEqual(calls, ['negotiate', 'list_instances', 'get_capabilities', 'auth_status']);
  assert.equal(result.commands.length, 1);
  assert.equal(result.commands[0].policy.risk, 'delete');
  assert.equal(result.commands[0].availability.status, 'blocked');
  assert.ok(result.commands[0].paramsSchema.properties.endpoint);
  const read = await discover(host, 'testinst', { command: 'rest_request', params: { method: 'GET' } });
  assert.equal(read.commands[0].availability.status, 'available');
});

test('a missing gate snapshot is denied and a failed probe is unknown', async () => {
  const missing = await discover(fixture({ capabilities: { instanceGates: {} } }).host);
  assert.equal(entry(missing, 'update_record').availability.status, 'blocked');
  const unknown = await discover(fixture({ capabilityError: true }).host);
  assert.equal(entry(unknown, 'query_records').availability.status, 'unknown');
  const expired = await discover(fixture({ auth: { state: 'AUTH_EXPIRED', ok: false } }).host);
  assert.equal(expired.serviceNowReady, false);
  assert.equal(entry(expired, 'query_records').availability.status, 'blocked');
  const timedOut = await discover(fixture({ auth: { state: 'AUTH_UNKNOWN', ok: false } }).host);
  assert.equal(entry(timedOut, 'query_records').availability.status, 'unknown');
});

test('does not silently select a different instance and keeps local commands discoverable', async () => {
  const { host, calls } = fixture({ host: { resolveInstance: () => { throw Object.assign(new Error('Choose'), { code: 'E_INSTANCE_REQUIRED' }); } } });
  const result = await discover(host);
  assert.equal(result.selectedInstance, null);
  assert.ok(!calls.includes('auth_status'));
  assert.equal(entry(result, 'query_records').availability.status, 'blocked');
  assert.equal(entry(result, 'get_discovery').availability.status, 'available');
});

test('Pending Saves and legacy helper reviews match execution modes', async () => {
  const staged = await discover(fixture({ host: { reviewWrites: true } }).host);
  assert.equal(entry(staged, 'create_record').policy.approval, 'pending_saves');
  const legacy = await discover(fixture({ capabilities: { capabilities: { protocolVersion: 1 } } }).host);
  assert.equal(entry(legacy, 'run_background_script').policy.approval, 'none');
  assert.equal(entry(legacy, 'create_records').availability.status, 'blocked');
});

test('filters and invalid input are handled before probing', async () => {
  const { host, calls } = fixture();
  await assert.rejects(discover(host, undefined, { command: 'invalid' }), { code: 'E_UNKNOWN_COMMAND' });
  await assert.rejects(discover(host, undefined, { category: 'invalid' }), { code: 'E_INVALID_PARAMS' });
  await assert.rejects(discover(host, undefined, { params: {} }), { code: 'E_INVALID_PARAMS' });
  assert.deepEqual(calls, []);
  const result = await discover(host, undefined, { category: 'forms', includeSchemas: true });
  assert.equal(result.commands.length, 5);
  assert.ok(result.commands.every(c => c.paramsSchema && c.category === 'forms'));
});

test('real editor discovery handler probes only capabilities and read-only authentication', async () => {
  const settings = path.join(harness.instanceFolder, '_settings.json');
  fs.writeFileSync(settings, JSON.stringify({ name: 'testinst', url: origin, g_ck: 'SECRET' }));
  harness.reply({ success: true, tier: 'pro', proFeatures: true, capabilities: { protocolVersion: 1 } });
  harness.reply({ success: true, status: 200, data: { result: [{ sys_id: 'a' }] } });
  const result = await getCommand('get_discovery').handle(harness.context({ request: { id: 'discover', command: 'get_discovery', instance: 'testinst' } }), { command: 'query_records' });
  assert.equal(result.serviceNowReady, true);
  assert.deepEqual(harness.sent.map(message => message.action), ['agentGetCapabilities', 'agentRestApi']);
  assert.equal(harness.sent[1].method, 'GET');
  assert.ok(!JSON.stringify(result).includes('SECRET'));
});
