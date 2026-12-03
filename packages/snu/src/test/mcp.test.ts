import test from 'node:test';
import assert from 'node:assert';
import { createMcpServer } from '../mcp/index.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { TOOLS } from '../registry.js';
import { VERSION } from '../version.js';
import { ScriptSyncClient, ScriptSyncClientError } from '../client.js';

test('MCP: server instantiates cleanly with all tools', async () => {
  const server = await createMcpServer();
  assert.ok(server);
  assert.strictEqual(typeof server.connect, 'function');
});

test('MCP: code search accepts string and array table filters and rejects malformed arrays', async t => {
  const server = await createMcpServer();
  const client = new Client({ name: 'search-test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  t.after(async () => { await client.close(); await server.close(); });
  const calls: any[] = [];
  const original = ScriptSyncClient.prototype.execute;
  (ScriptSyncClient.prototype as any).execute = async (mapped: any) => {
    calls.push(mapped);
    return { result: { results: [] } };
  };
  t.after(() => { ScriptSyncClient.prototype.execute = original; });
  for (const tables of ['sys_script_include,sys_script', ['sys_script_include', 'sys_script']]) {
    const response = await client.callTool({ name: 'snu_code_search', arguments: { term: 'GlideAggregate', tables } });
    assert.ok(!response.isError);
    assert.deepStrictEqual(calls[calls.length - 1].params.tables, tables);
  }
  const response = await client.callTool({ name: 'snu_code_search', arguments: { term: 'GlideAggregate', tables: ['sys_script_include', 42] } });
  assert.ok(response.isError);
  assert.strictEqual(calls.length, 2);
});

test('MCP: upgraded validation preserves field dictionaries and rejects invalid or oversized input before dispatch', async t => {
  const server = await createMcpServer();
  const client = new Client({ name: 'validation-test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  t.after(async () => { await client.close(); await server.close(); });
  const calls: any[] = [];
  const original = ScriptSyncClient.prototype.execute;
  (ScriptSyncClient.prototype as any).execute = async (mapped: any) => {
    calls.push(mapped);
    return { result: { success: true } };
  };
  t.after(() => { ScriptSyncClient.prototype.execute = original; });

  const fields = { short_description: 'Validation check', active: false, priority: 2, assigned_to: null };
  const created = await client.callTool({ name: 'snu_create_record', arguments: { table: 'incident', fields } });
  assert.ok(!created.isError);
  assert.deepStrictEqual(calls[0].params.fields, fields);

  const batch = await client.callTool({ name: 'snu_create_records', arguments: { table: 'incident', rows: [fields] } });
  assert.ok(!batch.isError);
  assert.deepStrictEqual(calls[1].params.rows, [fields]);

  for (const request of [
    { name: 'snu_create_records', arguments: { table: 'incident', rows: Array.from({ length: 201 }, () => fields) } },
    { name: 'snu_rest_request', arguments: { endpoint: '/api/now/table/incident', queryParams: { sysparm_limit: 3 } } },
    { name: 'snu_create_record', arguments: { table: 'incident', fields: ['not', 'a', 'dictionary'] } },
  ]) {
    const result = await client.callTool(request);
    assert.ok(result.isError, request.name);
  }
  assert.strictEqual(calls.length, 2, 'invalid input must not reach the bridge');
});

test('MCP publishes every registry tool and the 0.4 input schemas', async t => {
  const server = await createMcpServer();
  const client = new Client({ name: 'parity-test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  t.after(async () => { await client.close(); await server.close(); });
  const { tools } = await client.listTools();
  assert.deepStrictEqual(tools.map(tool => tool.name).sort(), TOOLS.map(tool => tool.name).sort());
  assert.strictEqual(client.getServerVersion()?.version, VERSION);
  const artifact = tools.find(tool => tool.name === 'snu_create_artifact')!;
  assert.ok(artifact.inputSchema.properties?.fieldsFile);
  const batch = tools.find(tool => tool.name === 'snu_update_record_batch')!;
  assert.ok(batch.inputSchema.properties?.fieldsFile);
  assert.deepStrictEqual(batch.inputSchema.required, ['table', 'sys_id']);
  const instructions = client.getInstructions() || '';
  assert.ok(instructions.includes('snu_get_review_result'));
  assert.ok(instructions.includes('Never repeat the original write'));

  // Exercise MCP wrapping without connecting to any user's live bridge.
  const calls: any[] = [];
  const original = ScriptSyncClient.prototype.execute;
  (ScriptSyncClient.prototype as any).execute = async (mapped: any) => {
    calls.push(mapped);
    if (mapped.command === 'run_background_script') {
      throw new ScriptSyncClientError('Approval required', 'E_REVIEW_PENDING', 202, { reviewId: 'review-test' });
    }
    return { result: { reviewId: mapped.params.reviewId, output: 'done' } };
  };
  t.after(() => { ScriptSyncClient.prototype.execute = original; });
  const pending = await client.callTool({ name: 'snu_run_background_script', arguments: { script: 'gs.info(1);' } });
  assert.ok(!pending.isError);
  const details = JSON.parse((pending.content as any[])[0].text);
  assert.strictEqual(details.status, 'pending');
  assert.strictEqual(details.reviewId, 'review-test');
  const result = await client.callTool({ name: 'snu_get_review_result', arguments: { reviewId: details.reviewId, waitSeconds: 0 } });
  assert.strictEqual(JSON.parse((result.content as any[])[0].text).output, 'done');
  assert.deepStrictEqual(calls.map(call => call.command), ['run_background_script', 'get_review_result']);
});

test('MCP: a record batch with a lost answer keeps its batchId and is never told to run again', async t => {
  const server = await createMcpServer();
  const client = new Client({ name: 'batch-test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  t.after(async () => { await client.close(); await server.close(); });
  const original = ScriptSyncClient.prototype.execute;
  let code = 'E_TIMEOUT';
  (ScriptSyncClient.prototype as any).execute = async () => {
    throw new ScriptSyncClientError('No answer for batch bat_x_a1b2c3d4', code, 504, { batchId: 'bat_x_a1b2c3d4', retrySafe: false });
  };
  t.after(() => { ScriptSyncClient.prototype.execute = original; });
  for (code of ['E_TIMEOUT', 'E_BROWSER_DISCONNECTED']) {
    const res = await client.callTool({ name: 'snu_create_records', arguments: { table: 'sys_choice', rows: [{ label: 'a' }] } });
    const text = (res.content as any[])[0].text as string;
    assert.ok(res.isError, code);
    assert.ok(text.includes('bat_x_a1b2c3d4'), `${code}: ${text}`);
    assert.ok(!text.includes('Then run this tool again'), `${code}: ${text}`);
  }
});

test('MCP: update persistence failures preserve the acknowledged-write details and verification timeout', async t => {
  const server = await createMcpServer();
  const client = new Client({ name: 'verification-test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  t.after(async () => { await client.close(); await server.close(); });
  const original = ScriptSyncClient.prototype.execute;
  (ScriptSyncClient.prototype as any).execute = async (mapped: any, timeoutMs: number) => {
    assert.strictEqual(mapped.command, 'update_record');
    assert.strictEqual(mapped.params.await, true);
    assert.ok(timeoutMs > 85_000, 'client allows time for PATCH and verification GET');
    throw new ScriptSyncClientError('Persistence verification failed; inspect the saved state before retrying.', 'E_VERIFY_FAILED', 422,
      { writeAcknowledged: true, verified: false, reason: 'value_mismatch', field: 'script' });
  };
  t.after(() => { ScriptSyncClient.prototype.execute = original; });
  const response = await client.callTool({ name: 'snu_update_record', arguments: {
    table: 'sys_script_fix', sys_id: '0123456789abcdef0123456789abcdef', field: 'script', value: 'new script',
  } });
  assert.ok(response.isError);
  const text = (response.content as any[])[0].text as string;
  assert.ok(text.includes('E_VERIFY_FAILED'));
  assert.ok(text.includes('writeAcknowledged'));
  assert.ok(text.includes('value_mismatch'));
  assert.ok(text.includes('inspect the saved state'));
  assert.ok(!text.includes('Then run this tool again'));
});


test('MCP discovery is the advertised starting point and forwards command inspection as a read', async t => {
  const server = await createMcpServer();
  const client = new Client({ name: 'discovery-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b); await client.connect(a);
  t.after(async () => { await client.close(); await server.close(); });
  assert.match(client.getInstructions() || '', /Start of session: call snu_discover/);
  const calls: any[] = [];
  t.mock.method(ScriptSyncClient.prototype, 'execute', async (request: any) => {
    calls.push(request);
    return { status: 'success', result: { schemaVersion: 1, commands: [] } };
  });
  const response = await client.callTool({ name: 'snu_discover', arguments: { command: 'rest_request', params: { method: 'DELETE' }, instance: 'testinst' } });
  assert.ok(!response.isError);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].command, 'get_discovery');
  assert.deepEqual(calls[0].params, { command: 'rest_request', params: { method: 'DELETE' } });
});
