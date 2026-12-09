import test from 'node:test';
import assert from 'node:assert';
import * as fs from 'fs';
import * as path from 'path';
import { createHarness, stubVscode } from './helpers/commandHarness';

// Browser debugger commands: the performance additions. What matters here is
// the wiring a pure module cannot cover: which params reach the helper, that a
// request for a restricted capture is never run as a full one, and what an
// older helper is told.

const harness = createHarness();
stubVscode(harness.workspaceRoot);

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { cdpCommands } = require('../agent/commands/cdp');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { getCommandPolicy } = require('../agent/policy');
const command = (name: string) => cdpCommands.find((c: any) => c.name === name);

const CURRENT = { capabilities: { debuggerPerformance: 1 } };
const OLD = { capabilities: {} };
const ctx = (helper: any = CURRENT) => harness.context({ getHelperBuildInfo: () => helper });

test.afterEach(() => { harness.sent.length = 0; });
test.after(() => harness.cleanup());

test('a default network capture is sent as before and reports what the helper applied', async () => {
	harness.reply({ success: true, tabId: 7, urlFilter: '/api/now', includeBodies: true, headers: 'all', metadataOnly: false, maxEntries: 250 });
	const result = await command('start_network_capture').handle(ctx(OLD), { urlFilter: '/api/now' });
	assert.deepStrictEqual(result, { capturing: true, urlFilter: '/api/now', includeBodies: true, headers: 'all', metadataOnly: false, maxEntries: 250, tabId: 7 });
	const sent = harness.sent[0];
	assert.strictEqual(sent.action, 'agentCdpStartNetworkCapture');
	assert.strictEqual(sent.includeBodies, true);
	assert.ok(!('metadataOnly' in sent) && !('headers' in sent), 'an older helper gets the request it always got');
});

test('a default capture on an older helper still works and says it holds everything', async () => {
	harness.reply({ success: true, tabId: 7, urlFilter: null, includeBodies: true });
	const result = await command('start_network_capture').handle(ctx(OLD), {});
	assert.deepStrictEqual(result, { capturing: true, urlFilter: null, includeBodies: true, headers: 'all', metadataOnly: false, tabId: 7 });
});

test('metadataOnly is sent without bodies and confirmed by the helper', async () => {
	harness.reply({ success: true, tabId: 7, urlFilter: null, includeBodies: false, headers: 'safe', metadataOnly: true, maxEntries: 1000 });
	const result = await command('start_network_capture').handle(ctx(), { metadataOnly: true, tabId: 7 });
	assert.deepStrictEqual(result, { capturing: true, urlFilter: null, includeBodies: false, headers: 'safe', metadataOnly: true, maxEntries: 1000, tabId: 7 });
	assert.strictEqual(harness.sent[0].metadataOnly, true);
	assert.strictEqual(harness.sent[0].includeBodies, false);
	assert.strictEqual(harness.sent[0].tabId, 7);
});

test('a restricted capture is refused on an older helper before anything is sent', async () => {
	for (const params of [{ metadataOnly: true }, { headers: 'safe' }, { headers: 'none' }]) {
		await assert.rejects(command('start_network_capture').handle(ctx(OLD), params), (e: any) => e.code === 'E_UNSUPPORTED_HELPER' && /Update SN Utils/.test(e.message));
		await assert.rejects(command('start_network_capture').handle(ctx(null), params), { code: 'E_UNSUPPORTED_HELPER' });
	}
	assert.strictEqual(harness.sent.length, 0);
});

test('a helper that did not apply the restriction has its capture stopped, not returned', async () => {
	// Claims the capability, yet answers like a helper that ignored the option.
	harness.reply({ success: true, tabId: 9, urlFilter: null, includeBodies: true });
	harness.reply({ success: true, tabId: 9, requests: [{ url: 'https://x/', body: 'private' }], count: 1 });
	await assert.rejects(command('start_network_capture').handle(ctx(), { metadataOnly: true }), { code: 'E_UNSUPPORTED_HELPER' });
	assert.deepStrictEqual(harness.sent.map(m => m.action), ['agentCdpStartNetworkCapture', 'agentCdpStopNetworkCapture']);
	assert.strictEqual(harness.sent[1].tabId, 9);

	harness.reply({ success: true, tabId: 9, includeBodies: true, headers: 'all', metadataOnly: false });
	harness.reply({ success: true, tabId: 9, requests: [], count: 0 });
	await assert.rejects(command('start_network_capture').handle(ctx(), { headers: 'safe' }), { code: 'E_UNSUPPORTED_HELPER' });
});

test('contradicting or malformed capture options are refused', async () => {
	const start = command('start_network_capture');
	await assert.rejects(start.handle(ctx(), { metadataOnly: true, includeBodies: true }), { code: 'E_INVALID_PARAMS' });
	await assert.rejects(start.handle(ctx(), { metadataOnly: true, headers: 'all' }), { code: 'E_INVALID_PARAMS' });
	await assert.rejects(start.handle(ctx(), { headers: 'everything' }), { code: 'E_INVALID_PARAMS' });
	await assert.rejects(start.handle(ctx(), { metadataOnly: 'yes' }), { code: 'E_INVALID_PARAMS' });
	await assert.rejects(command('stop_network_capture').handle(ctx(), { summaryOnly: 'yes' }), { code: 'E_INVALID_PARAMS' });
	await assert.rejects(command('get_page_metrics').handle(ctx(), { sampleMs: 60000 }), { code: 'E_INVALID_PARAMS' });
	await assert.rejects(command('get_page_metrics').handle(ctx(), { sampleMs: '2000' }), { code: 'E_INVALID_PARAMS' });
	await assert.rejects(command('start_lifecycle_capture').handle(ctx(), { maxEvents: 0 }), { code: 'E_INVALID_PARAMS' });
	assert.strictEqual(harness.sent.length, 0);
});

test('metadataOnly with headers none is allowed and checked against the reply', async () => {
	harness.reply({ success: true, tabId: 7, includeBodies: false, headers: 'none', metadataOnly: true, maxEntries: 1000 });
	const result = await command('start_network_capture').handle(ctx(), { metadataOnly: true, headers: 'none' });
	assert.strictEqual(result.headers, 'none');
	assert.strictEqual(harness.sent[0].headers, 'none');
});

test('stopping a capture passes on the summary, the frames and what was left out', async () => {
	const requests = [{ url: 'https://x/a', durationMs: 12 }];
	const summary = { total: { count: 1, failed: 0, fromCache: 0, transferBytes: 10 }, bySource: {}, byInitiator: {}, byExtension: {}, byType: {}, byFrame: {}, slowest: [] };
	const frames = [{ frameId: 'MAIN', isMain: true }];
	harness.reply({ success: true, tabId: 7, requests, count: 1, dropped: 3, summary, frames });
	assert.deepStrictEqual(await command('stop_network_capture').handle(ctx(), {}), { requests, count: 1, dropped: 3, summary, frames, tabId: 7 });

	harness.reply({ success: true, tabId: 7, requests, count: 1, dropped: 0, summary, frames });
	assert.deepStrictEqual(await command('stop_network_capture').handle(ctx(), { summaryOnly: true }), { count: 1, dropped: 0, summary, frames, tabId: 7 });
});

test('summaryOnly never throws a capture away: without a summary the requests are returned', async () => {
	const requests = [{ url: 'https://x/a' }];
	harness.reply({ success: true, tabId: 7, requests, count: 1 });
	assert.deepStrictEqual(await command('stop_network_capture').handle(ctx(OLD), { summaryOnly: true }), { requests, count: 1, dropped: 0, tabId: 7 });
});

const capturesFolder = () => path.join(harness.workspaceRoot, 'captures');
const captureFiles = () => (fs.existsSync(capturesFolder()) ? fs.readdirSync(capturesFolder()).filter((name) => name !== '.gitignore').sort() : []);
const SUMMARY = { total: { count: 2, failed: 0, fromCache: 0, transferBytes: 10 }, bySource: {}, byInitiator: {}, byExtension: {}, byType: {}, byFrame: {}, slowest: [] };
const FRAMES = [{ frameId: 'MAIN', isMain: true }];

test('saveToFile writes the request list to captures/ and answers with the summary and the path', async () => {
	const requests = [{ url: 'https://x/a', body: 'RECORD-DATA' }, { url: 'https://x/b', requestHeaders: { 'X-UserToken': 'SESSION' } }];
	harness.reply({ success: true, tabId: 7, requests, count: 2, dropped: 1, summary: SUMMARY, frames: FRAMES });
	const result = await command('stop_network_capture').handle(ctx(), { saveToFile: true, tabId: 7 });

	assert.strictEqual(result.saved, true);
	assert.strictEqual(path.dirname(result.filePath), capturesFolder());
	assert.match(result.fileName, /^network_\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.json$/);
	const { saved, filePath, fileName, bytes, ...rest } = result;
	assert.deepStrictEqual(rest, { count: 2, dropped: 1, summary: SUMMARY, frames: FRAMES, tabId: 7 });
	// What the file holds does not come back through the conversation.
	assert.ok(!JSON.stringify(result).includes('RECORD-DATA') && !JSON.stringify(result).includes('SESSION'));

	const text = fs.readFileSync(filePath, 'utf8');
	assert.strictEqual(bytes, Buffer.byteLength(text));
	const stored = JSON.parse(text);
	assert.strictEqual(stored.command, 'stop_network_capture');
	assert.ok(!Number.isNaN(Date.parse(stored.savedAt)));
	assert.deepStrictEqual(stored.result, { requests, count: 2, dropped: 1, summary: SUMMARY, frames: FRAMES, tabId: 7 });
	assert.strictEqual(fs.readFileSync(path.join(capturesFolder(), '.gitignore'), 'utf8'), '*\n');
	// The helper is asked exactly what it is asked without a file.
	assert.deepStrictEqual(Object.keys(harness.sent[0]).sort(), ['action', 'agentRequestId', 'appName', 'tabId', 'url']);
});

test('a chosen fileName saves too, also together with summaryOnly and without a summary', async () => {
	const requests = [{ url: 'https://x/a' }];
	harness.reply({ success: true, tabId: 7, requests, count: 1, summary: SUMMARY });
	const named = await command('stop_network_capture').handle(ctx(), { fileName: 'incident-load', summaryOnly: true });
	assert.deepStrictEqual([named.saved, named.fileName, 'requests' in named], [true, 'incident-load.json', false]);
	assert.deepStrictEqual(JSON.parse(fs.readFileSync(named.filePath, 'utf8')).result.requests, requests);

	// An older helper sends no summary: the list is on disk, so nothing is lost.
	harness.reply({ success: true, tabId: 7, requests, count: 1 });
	const old = await command('stop_network_capture').handle(ctx(OLD), { fileName: 'older-helper.json' });
	assert.deepStrictEqual([old.saved, old.count, 'summary' in old, 'requests' in old], [true, 1, false, false]);
	assert.deepStrictEqual(JSON.parse(fs.readFileSync(old.filePath, 'utf8')).result.requests, requests);
});

test('a file that cannot be used is refused before the capture is stopped', async () => {
	const stop = command('stop_network_capture');
	const taken = captureFiles()[0];
	assert.ok(taken, 'an earlier test left a capture file');
	await assert.rejects(stop.handle(ctx(), { fileName: taken }), (e: any) => e.code === 'E_FILE_EXISTS' && e.name === 'AgentError');
	for (const params of [{ fileName: '../escape' }, { fileName: 'sub/file' }, { fileName: '.hidden' }, { saveToFile: 'yes' }, { fileName: 'x', saveToFile: false }]) {
		await assert.rejects(stop.handle(ctx(), params), { code: 'E_INVALID_PARAMS' }, JSON.stringify(params));
		await assert.rejects(command('stop_lifecycle_capture').handle(ctx(), params), { code: 'E_INVALID_PARAMS' }, JSON.stringify(params));
	}
	await assert.rejects(stop.handle(harness.context({ workspaceRoot: '' }), { saveToFile: true }), { code: 'E_INVALID_PARAMS' });
	// Nothing reached the helper: the capture is still running and can be stopped again.
	assert.strictEqual(harness.sent.length, 0);
	assert.ok(!fs.existsSync(path.join(harness.workspaceRoot, 'escape.json')));
});

test('a write that fails after the stop returns the capture in the reply instead of losing it', async () => {
	const requests = [{ url: 'https://x/a' }];
	harness.reply({ success: true, tabId: 7, requests, count: 1, summary: SUMMARY });
	// The name is free when it is checked; it is taken by the time the reply arrives.
	const context = ctx();
	const wait = context.waitForBrowserResponse;
	context.waitForBrowserResponse = async (...args: any[]) => {
		const reply = await wait(...args);
		fs.writeFileSync(path.join(capturesFolder(), 'raced.json'), 'someone else');
		return reply;
	};
	const result = await command('stop_network_capture').handle(context, { fileName: 'raced' });
	assert.strictEqual(result.saved, false);
	assert.match(result.saveError, /EEXIST|exist/i);
	assert.deepStrictEqual(result.requests, requests);
	assert.deepStrictEqual(result.summary, SUMMARY);
	assert.ok(!('filePath' in result));
	assert.strictEqual(fs.readFileSync(path.join(capturesFolder(), 'raced.json'), 'utf8'), 'someone else');
});

test('a lifecycle capture keeps its milestones in the reply and writes the event timeline to the file', async () => {
	const capture = { startTimeMs: 1000.5, endTimeMs: 3000.5, durationMs: 2000 };
	const frames = [{ frameId: 'MAIN', loads: [{ milestones: { load: 160.4 } }] }];
	const events = [{ type: 'lifecycle', name: 'load', frameId: 'MAIN', timeMs: 2000, sinceStartMs: 999.5 }];
	const work = { windowMs: 2000, taskMs: 300 };
	harness.reply({ success: true, tabId: 7, capture, frames, events, count: 1, dropped: 0, work });
	const result = await command('stop_lifecycle_capture').handle(ctx(), { saveToFile: true });
	const { saved, filePath, fileName, bytes, ...rest } = result;
	assert.strictEqual(saved, true);
	assert.match(fileName, /^lifecycle_/);
	assert.ok(bytes > 0);
	assert.deepStrictEqual(rest, { capture, frames, count: 1, dropped: 0, work, tabId: 7 });
	const stored = JSON.parse(fs.readFileSync(filePath, 'utf8'));
	assert.deepStrictEqual([stored.command, stored.result.events], ['stop_lifecycle_capture', events]);
});

test('page metrics: sampleMs reaches the helper and only the documented keys come back', async () => {
	const metrics = { jsHeapUsedBytes: 5, domNodes: 9 };
	const work = { windowMs: 2000, taskMs: 12 };
	const frames = [{ frameId: 'MAIN', elements: 4 }];
	harness.reply({ success: true, tabId: 7, tabUrl: 'https://x/?sysparm_ck=secret', tabTitle: 'private title', metrics, heapScope: 'same-site-frames', work, frames });
	const result = await command('get_page_metrics').handle(ctx(), { sampleMs: 2000.9, tabId: 7 });
	assert.deepStrictEqual(result, { metrics, heapScope: 'same-site-frames', work, frames, tabId: 7 });
	assert.strictEqual(harness.sent[0].action, 'agentCdpGetPageMetrics');
	assert.strictEqual(harness.sent[0].sampleMs, 2000);

	harness.reply({ success: true, tabId: 7, metrics, heapScope: 'same-site-frames', frames });
	const plain = await command('get_page_metrics').handle(ctx(), {});
	assert.ok(!('work' in plain) && !('sampleMs' in harness.sent[1]));
});

test('load timing and lifecycle capture round-trip their results', async () => {
	const frames = [{ frameId: 'MAIN', navigation: { waitMs: 80 } }];
	harness.reply({ success: true, tabId: 7, frames, count: 1 });
	assert.deepStrictEqual(await command('get_load_timing').handle(ctx(), {}), { frames, count: 1, tabId: 7 });

	harness.reply({ success: true, tabId: 7, capturing: true, startTimeMs: 1000.5, maxEvents: 500 });
	assert.deepStrictEqual(await command('start_lifecycle_capture').handle(ctx(), { maxEvents: 500 }), { capturing: true, startTimeMs: 1000.5, maxEvents: 500, tabId: 7 });
	assert.strictEqual(harness.sent[1].maxEvents, 500);

	const capture = { startTimeMs: 1000.5, endTimeMs: 3000.5, durationMs: 2000 };
	const events = [{ type: 'lifecycle', name: 'load', frameId: 'MAIN', timeMs: 2000, sinceStartMs: 999.5 }];
	const work = { windowMs: 2000, taskMs: 300 };
	const metrics = { domNodes: 12 };
	harness.reply({ success: true, tabId: 7, capture, frames, events, count: 1, dropped: 0, work, metrics });
	assert.deepStrictEqual(await command('stop_lifecycle_capture').handle(ctx(), {}), { capture, frames, events, count: 1, dropped: 0, work, metrics, tabId: 7 });
	assert.deepStrictEqual(harness.sent.map(m => m.action), ['agentCdpGetLoadTiming', 'agentCdpStartLifecycleCapture', 'agentCdpStopLifecycleCapture']);
});

test('the new commands are refused on an older helper; stopping is always attempted', async () => {
	for (const name of ['get_page_metrics', 'get_load_timing', 'start_lifecycle_capture']) {
		await assert.rejects(command(name).handle(ctx(OLD), {}), (e: any) => e.code === 'E_UNSUPPORTED_HELPER' && /reopen the ScriptSync helper tab/.test(e.message));
	}
	assert.strictEqual(harness.sent.length, 0);
	// A helper from before these commands answers an unknown operation.
	harness.reply({ success: false, code: 'E_UNKNOWN_OP', error: 'Unknown debugger op: agentCdpStopLifecycleCapture' });
	await assert.rejects(command('stop_lifecycle_capture').handle(ctx(OLD), {}), { code: 'E_UNSUPPORTED_HELPER' });
	assert.strictEqual(harness.sent[0].action, 'agentCdpStopLifecycleCapture');
});

test('helper errors keep their code', async () => {
	harness.reply({ success: false, code: 'E_DEBUGGER_BUSY', error: 'Could not attach debugger' });
	await assert.rejects(command('get_load_timing').handle(ctx(), {}), { code: 'E_DEBUGGER_BUSY' });
	harness.reply({ success: false, code: 'E_PRO_REQUIRED', error: 'Debugger automation is a SN Utils Pro feature.' });
	await assert.rejects(command('start_lifecycle_capture').handle(ctx(), {}), { code: 'E_PRO_REQUIRED' });
});

test('everything that attaches the debugger carries the browserDebugger gate; stopping never does', () => {
	const policy = (name: string) => getCommandPolicy({ id: 't', command: name, params: {} });
	for (const name of ['start_network_capture', 'start_lifecycle_capture', 'get_page_metrics', 'get_load_timing']) {
		assert.deepStrictEqual(policy(name).gates, ['browserDebugger'], name);
		assert.strictEqual(policy(name).review, 'never', name);
	}
	assert.strictEqual(policy('get_page_metrics').risk, 'read');
	assert.strictEqual(policy('start_lifecycle_capture').risk, 'execute');
	for (const name of ['stop_network_capture', 'stop_lifecycle_capture', 'debugger_detach']) {
		assert.deepStrictEqual(policy(name).gates, [], name);
	}
});
