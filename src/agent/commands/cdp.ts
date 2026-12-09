import * as fs from 'fs';
import * as path from 'path';
import { CommandHandler, AgentContext } from '../types';
import { AgentError, inferCodeFromMessage } from '../errors';
import { getSetting } from './_shared';
import { assertPathUnderRoot, safeJoinUnderRoot } from '../../workspaceRoot';
import { CaptureFile, prepareCaptureFile, writeCaptureFile } from '../captureOutput';

// Browser debugger (Chrome DevTools Protocol) commands — Pro.
//
// These ride the same browser bridge as the g_form commands, but on the browser
// side they route through SNUCdpAdapter (chrome.debugger / CDP) instead of
// content scripts, unlocking what content scripts CANNOT do: network capture,
// console capture, full-page/element screenshots, and native dialog handling.
//
// Debugger use is opt-in via the `browserDebugger` gate in policy.ts, enforced
// centrally by the dispatcher: a v8 helper grants it per instance in the
// helper tab, older builds fall back to the sn-scriptsync.browserDebugger.enabled
// VS Code setting (default off). Commands that start or expand a session are
// gated; stop/clear/detach stay free. On the browser side the adapter is also
// stripped from the SN Utils Community build (`E_CDP_UNAVAILABLE`) and Pro-gated
// (`E_PRO_REQUIRED`). Attaching the debugger shows Chrome's unavoidable yellow
// "started debugging this browser" banner — streaming captures keep it up until
// stopped; one-shot ops (screenshots) detach immediately. Always pair a start_*
// with a stop_* (and a set_dialog_handler with a clear_dialog_handler).
//
// Performance troubleshooting (get_page_metrics, get_load_timing,
// start/stop_lifecycle_capture, and the metadataOnly / headers options of
// start_network_capture) returns numbers and addresses only: no response
// bodies, no cookies, no page text. These need a helper that advertises the
// `debuggerPerformance` capability. An older helper ignores params it does not
// know, so a request that relies on them is refused here; it must never run
// quietly as a full capture.
//
// The two stop commands can write their full result to captures/ in the
// workspace (saveToFile / fileName) and answer with the summary only, so a
// long request list or event timeline stays out of the conversation.

// The CDP adapter ships only in this build; the regular SN Utils build reports
// E_CDP_UNAVAILABLE. Surfaced from the VS Code side (here) so the browser
// extension doesn't need a release just to carry the link.
const DEBUG_EDITION_URL = 'https://chromewebstore.google.com/detail/sn-utils-debug/imjkemgdgfakdbobaoagilnoanibajeb';
const CDP_UNAVAILABLE_MESSAGE = `Browser debugger isn't available: the connected SN Utils build has no debugger adapter. Install the SN Utils Debug edition build (${DEBUG_EDITION_URL}); using it also requires an active SN Utils Pro subscription.`;

const PERFORMANCE_UNSUPPORTED_MESSAGE = 'The connected SN Utils helper tab has no debugger performance commands. Update SN Utils (Debug edition) and reopen the ScriptSync helper tab.';
const HEADER_MODES = ['all', 'safe', 'none'];

function requirePerformanceHelper(ctx: AgentContext): void {
	if (ctx.getHelperBuildInfo?.()?.capabilities?.debuggerPerformance !== 1) {
		throw new AgentError('E_UNSUPPORTED_HELPER', PERFORMANCE_UNSUPPORTED_MESSAGE);
	}
}

/** An optional whole number within bounds, or E_INVALID_PARAMS. */
function optionalCount(params: any, key: string, min: number, max: number): number | undefined {
	const value = params?.[key];
	if (value === undefined || value === null) return undefined;
	if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
		throw new AgentError('E_INVALID_PARAMS', `${key} must be a number from ${min} to ${max}.`);
	}
	return Math.floor(value);
}

/**
 * The file a stop command writes to, or null when none was asked for. Called
 * before the capture is stopped: once stopped it is gone, so a name that
 * cannot be used is refused while the capture still exists.
 */
function captureFileFor(ctx: AgentContext, params: any, prefix: string): CaptureFile | null {
	try {
		return prepareCaptureFile(ctx.workspaceRoot, params, prefix);
	} catch (error: any) {
		throw new AgentError(error?.code || 'E_INTERNAL', error?.message || 'The capture file could not be prepared.', error?.details);
	}
}

/**
 * Write a stopped capture to its file. `full` is the complete result; `listKey`
 * names the long list that is left out of the reply once it is on disk. If the
 * write fails the complete result is returned instead: a capture is never lost
 * to a file that could not be written.
 */
function saveCapture(ctx: AgentContext, file: CaptureFile, command: string, full: Record<string, any>, listKey: string): Record<string, any> {
	try {
		const { bytes } = writeCaptureFile(file, { command, savedAt: new Date().toISOString(), result: full });
		ctx.log(`Capture saved to ${file.filePath}`);
		const { [listKey]: _onDisk, ...rest } = full;
		return { saved: true, filePath: file.filePath, fileName: file.fileName, bytes, ...rest };
	} catch (error: any) {
		ctx.log(`Capture could not be saved to ${file.filePath}: ${error?.message || error}`);
		return { saved: false, saveError: String(error?.message || error), ...full };
	}
}

/**
 * One round-trip of a CDP command through the browser helper. Mirrors
 * browser.ts's pageRoundTrip: surfaces the browser's structured `code` (e.g.
 * E_PRO_REQUIRED, E_CDP_UNAVAILABLE, E_DEBUGGER_BUSY) as an AgentError.
 */
async function cdpRoundTrip(ctx: AgentContext, action: string, extra: Record<string, any>): Promise<any> {
	const correlationId = `agent_${ctx.request.id}_${Date.now()}`;
	const pending = ctx.waitForBrowserResponse<any>(correlationId);
	ctx.sendToBrowser({ action, agentRequestId: correlationId, appName: 'VS Code', ...extra });
	ctx.log(`Agent API: Sent ${action}`);
	const response = await pending;
	if (response?.success === false) {
		const code = response?.code || inferCodeFromMessage(response?.error);
		if (code === 'E_CDP_UNAVAILABLE') {
			// Point the user at the build that ships the adapter — both in the
			// agent-facing error and as a clickable row in the browser sync log.
			try {
				ctx.sendToBrowser({
					action: 'logMessage',
					source: 'Team SN Utils',
					message: `Browser debugger unavailable: install the <a href="${DEBUG_EDITION_URL}" target="_blank">SN Utils Debug edition</a> build (using it also needs an active SN Utils Pro subscription).`,
				});
			} catch { /* best-effort UI hint */ }
			throw new AgentError('E_CDP_UNAVAILABLE', CDP_UNAVAILABLE_MESSAGE);
		}
		// A helper from before the performance commands answers an operation
		// it does not know with E_UNKNOWN_OP.
		if (code === 'E_UNKNOWN_OP') throw new AgentError('E_UNSUPPORTED_HELPER', PERFORMANCE_UNSUPPORTED_MESSAGE);
		throw new AgentError(code, response?.error || `${action} failed`);
	}
	return response || {};
}

const start_network_capture: CommandHandler = {
	name: 'start_network_capture',
	requiresBrowser: true,
	docs: {
		summary: 'Start recording network requests on the connected ServiceNow tab via the Chrome debugger (Pro): timing per request, and response bodies unless metadataOnly is set. Use metadataOnly for performance work: timing, sizes and addresses without bodies, submitted data, cookies or tokens. Pair with stop_network_capture.',
		request: { command: 'start_network_capture', id: 'snc_1', params: { urlFilter: '/api/now', includeBodies: true } },
	},
	async handle(ctx, params) {
		const metadataOnly = params?.metadataOnly === true;
		const headers = params?.headers;
		if (params?.metadataOnly !== undefined && typeof params.metadataOnly !== 'boolean') {
			throw new AgentError('E_INVALID_PARAMS', 'metadataOnly must be true or false.');
		}
		if (headers !== undefined && !HEADER_MODES.includes(headers)) {
			throw new AgentError('E_INVALID_PARAMS', 'headers must be "all", "safe" or "none".');
		}
		if (metadataOnly && params?.includeBodies === true) {
			throw new AgentError('E_INVALID_PARAMS', 'metadataOnly never captures bodies. Leave out includeBodies, or leave out metadataOnly.');
		}
		if (metadataOnly && headers === 'all') {
			throw new AgentError('E_INVALID_PARAMS', 'metadataOnly keeps only safe headers. Use headers "safe" or "none", or leave out metadataOnly.');
		}
		const restricted = metadataOnly || (headers !== undefined && headers !== 'all');
		if (restricted) requirePerformanceHelper(ctx);
		const target = { url: params?.url, tabId: params?.tabId };
		const r = await cdpRoundTrip(ctx, 'agentCdpStartNetworkCapture', {
			urlFilter: params?.urlFilter,
			includeBodies: metadataOnly ? false : params?.includeBodies !== false,
			includeTypes: Array.isArray(params?.includeTypes) ? params.includeTypes : undefined,
			maxEntries: params?.maxEntries,
			maxBodyBytes: params?.maxBodyBytes,
			...(headers !== undefined ? { headers } : {}),
			...(metadataOnly ? { metadataOnly: true } : {}),
			...target,
		});
		// The helper states what it applied. If that is wider than what was
		// asked for, end the capture instead of returning data the caller
		// asked not to collect.
		const appliedHeaders = typeof r.headers === 'string' ? r.headers : 'all';
		const expectedHeaders = headers ?? (metadataOnly ? 'safe' : undefined);
		if (restricted && ((metadataOnly && r.metadataOnly !== true) || (expectedHeaders !== undefined && appliedHeaders !== expectedHeaders))) {
			try {
				await cdpRoundTrip(ctx, 'agentCdpStopNetworkCapture', { ...target, tabId: r.tabId ?? target.tabId });
			} catch { /* the capture is refused either way */ }
			throw new AgentError('E_UNSUPPORTED_HELPER', PERFORMANCE_UNSUPPORTED_MESSAGE);
		}
		return {
			capturing: true,
			urlFilter: r.urlFilter ?? params?.urlFilter ?? null,
			includeBodies: r.includeBodies,
			headers: appliedHeaders,
			metadataOnly: r.metadataOnly === true,
			...(typeof r.maxEntries === 'number' ? { maxEntries: r.maxEntries } : {}),
			tabId: r.tabId,
		};
	},
};

const stop_network_capture: CommandHandler = {
	name: 'stop_network_capture',
	requiresBrowser: true,
	docs: {
		summary: 'Stop the network capture started by start_network_capture and return the recorded requests (method, url, status, headers, timing phases, frame and source, plus bodies unless the capture was metadataOnly) with a summary per source, initiator, extension, type and frame. Pass saveToFile to write the request list to captures/ in the workspace and get the summary and the file path back, or summaryOnly to get the summary alone. Detaches the debugger if nothing else is active.',
		request: { command: 'stop_network_capture', id: 'snc_2', params: {} },
	},
	async handle(ctx, params) {
		if (params?.summaryOnly !== undefined && typeof params.summaryOnly !== 'boolean') {
			throw new AgentError('E_INVALID_PARAMS', 'summaryOnly must be true or false.');
		}
		const file = captureFileFor(ctx, params, 'network');
		const r = await cdpRoundTrip(ctx, 'agentCdpStopNetworkCapture', {
			url: params?.url,
			tabId: params?.tabId,
		});
		const requests = Array.isArray(r.requests) ? r.requests : [];
		const hasSummary = !!r.summary && typeof r.summary === 'object';
		const full = {
			requests,
			count: r.count ?? requests.length,
			dropped: typeof r.dropped === 'number' ? r.dropped : 0,
			...(hasSummary ? { summary: r.summary } : {}),
			...(Array.isArray(r.frames) ? { frames: r.frames } : {}),
			tabId: r.tabId,
		};
		if (file) return saveCapture(ctx, file, 'stop_network_capture', full, 'requests');
		// The capture is gone once it is stopped, so the list is only left out
		// when there is a summary to return in its place.
		if (params?.summaryOnly === true && hasSummary) {
			const { requests: _left, ...rest } = full;
			return rest;
		}
		return full;
	},
};

const start_console_capture: CommandHandler = {
	name: 'start_console_capture',
	requiresBrowser: true,
	docs: {
		summary: 'Start capturing console output and uncaught exceptions on the connected ServiceNow tab via the Chrome debugger (Pro). Pair with stop_console_capture.',
		request: { command: 'start_console_capture', id: 'scc_1', params: {} },
	},
	async handle(ctx, params) {
		const r = await cdpRoundTrip(ctx, 'agentCdpStartConsoleCapture', {
			maxEntries: params?.maxEntries,
			url: params?.url,
			tabId: params?.tabId,
		});
		return { capturing: true, tabId: r.tabId };
	},
};

const stop_console_capture: CommandHandler = {
	name: 'stop_console_capture',
	requiresBrowser: true,
	docs: {
		summary: 'Stop the console capture started by start_console_capture and return the collected log entries (level, text, source, and uncaught exceptions).',
		request: { command: 'stop_console_capture', id: 'scc_2', params: {} },
	},
	async handle(ctx, params) {
		const r = await cdpRoundTrip(ctx, 'agentCdpStopConsoleCapture', {
			url: params?.url,
			tabId: params?.tabId,
		});
		return { entries: r.entries || [], count: r.count ?? (r.entries ? r.entries.length : 0), tabId: r.tabId };
	},
};

const capture_full_page: CommandHandler = {
	name: 'capture_full_page',
	requiresBrowser: true,
	docs: {
		summary: 'Capture a full-page (beyond-viewport) or single-element screenshot via the Chrome debugger and save it under screenshots/ (Pro). Unlike take_screenshot (viewport only), this captures the whole scrollable page.',
		request: { command: 'capture_full_page', id: 'cfp_1', params: { fullPage: true } },
	},
	async handle(ctx, params) {
		const workspacePath = ctx.workspaceRoot;
		if (!workspacePath) throw new AgentError('E_INTERNAL', 'No workspace folder open');

		const r = await cdpRoundTrip(ctx, 'agentCdpCaptureScreenshot', {
			fullPage: params?.selector ? false : params?.fullPage !== false,
			selector: params?.selector,
			format: params?.format,
			quality: params?.quality,
			url: params?.url,
			tabId: params?.tabId,
		});

		if (!r.imageData) throw new AgentError('E_INTERNAL', 'No image data received from browser');

		const screenshotsFolder = path.join(workspacePath, 'screenshots');
		if (!fs.existsSync(screenshotsFolder)) fs.mkdirSync(screenshotsFolder, { recursive: true });
		const ext = r.format === 'jpeg' ? 'jpg' : 'png';
		const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
		const fileName = params?.fileName || `fullpage_${timestamp}.${ext}`;
		const savePath = safeJoinUnderRoot(workspacePath, 'screenshots', fileName);
		assertPathUnderRoot(savePath, workspacePath);
		fs.writeFileSync(savePath, new Uint8Array(Buffer.from(r.imageData, 'base64')));
		ctx.log(`Full-page screenshot saved to ${savePath}`);

		return { saved: true, filePath: savePath, fileName, format: r.format || 'png', clip: r.clip || null, tabId: r.tabId, url: r.tabUrl, tabTitle: r.tabTitle };
	},
};

const set_dialog_handler: CommandHandler = {
	name: 'set_dialog_handler',
	requiresBrowser: true,
	docs: {
		summary: 'Install a native-dialog handler on the connected tab via the Chrome debugger (Pro): auto-accept (or dismiss) confirm/alert/prompt/beforeunload and record what was shown. Pair with clear_dialog_handler.',
		request: { command: 'set_dialog_handler', id: 'sdh_1', params: { autoAccept: true } },
	},
	async handle(ctx, params) {
		const r = await cdpRoundTrip(ctx, 'agentCdpSetDialogHandler', {
			autoAccept: params?.autoAccept !== false,
			promptText: params?.promptText,
			url: params?.url,
			tabId: params?.tabId,
		});
		return { handlerActive: true, autoAccept: r.autoAccept ?? (params?.autoAccept !== false), tabId: r.tabId };
	},
};

const clear_dialog_handler: CommandHandler = {
	name: 'clear_dialog_handler',
	requiresBrowser: true,
	docs: {
		summary: 'Remove the native-dialog handler installed by set_dialog_handler and return the dialogs that were intercepted while it was active. Detaches the debugger if nothing else is active.',
		request: { command: 'clear_dialog_handler', id: 'cdh_1', params: {} },
	},
	async handle(ctx, params) {
		const r = await cdpRoundTrip(ctx, 'agentCdpClearDialogHandler', {
			url: params?.url,
			tabId: params?.tabId,
		});
		return { dialogs: r.dialogs || [], count: r.count ?? (r.dialogs ? r.dialogs.length : 0), tabId: r.tabId };
	},
};

const debugger_detach: CommandHandler = {
	name: 'debugger_detach',
	requiresBrowser: true,
	docs: {
		summary: 'Force-detach the Chrome debugger from the connected tab, removing the yellow "started debugging" banner and ending any active capture/handler (Pro). Use as a safety net if a capture was left running.',
		request: { command: 'debugger_detach', id: 'dd_1', params: {} },
	},
	async handle(ctx, params) {
		const r = await cdpRoundTrip(ctx, 'agentCdpDetach', {
			url: params?.url,
			tabId: params?.tabId,
		});
		return { detached: r.detached !== false, tabId: r.tabId };
	},
};

const get_page_metrics: CommandHandler = {
	name: 'get_page_metrics',
	requiresBrowser: true,
	docs: {
		summary: 'Read memory and DOM size of the connected ServiceNow tab via the Chrome debugger (Pro): JS heap, DOM nodes, documents, frames, event listeners, and element counts per frame. With sampleMs it also reports main-thread work (task, script, layout, style) during that window. Numbers only; attaches and detaches in one call.',
		request: { command: 'get_page_metrics', id: 'gpm_1', params: { sampleMs: 2000 } },
	},
	async handle(ctx, params) {
		const sampleMs = optionalCount(params, 'sampleMs', 0, 10000);
		requirePerformanceHelper(ctx);
		const r = await cdpRoundTrip(ctx, 'agentCdpGetPageMetrics', {
			...(sampleMs !== undefined ? { sampleMs } : {}),
			url: params?.url,
			tabId: params?.tabId,
		});
		return {
			metrics: r.metrics || {},
			heapScope: r.heapScope ?? null,
			...(r.work ? { work: r.work } : {}),
			frames: Array.isArray(r.frames) ? r.frames : [],
			tabId: r.tabId,
		};
	},
};

const get_load_timing: CommandHandler = {
	name: 'get_load_timing',
	requiresBrowser: true,
	docs: {
		summary: 'Read what each frame of the connected ServiceNow tab recorded about its own load, via the Chrome debugger (Pro): navigation timing, paint, long tasks and the ServiceNow load marks (parse, css, script, database context), with the content frame start relative to the shell. Works after the page has loaded; numbers only; attaches and detaches in one call.',
		request: { command: 'get_load_timing', id: 'glt_1', params: {} },
	},
	async handle(ctx, params) {
		requirePerformanceHelper(ctx);
		const r = await cdpRoundTrip(ctx, 'agentCdpGetLoadTiming', {
			url: params?.url,
			tabId: params?.tabId,
		});
		const frames = Array.isArray(r.frames) ? r.frames : [];
		return { frames, count: r.count ?? frames.length, tabId: r.tabId };
	},
};

const start_lifecycle_capture: CommandHandler = {
	name: 'start_lifecycle_capture',
	requiresBrowser: true,
	docs: {
		summary: 'Start recording frame and page lifecycle on the connected ServiceNow tab via the Chrome debugger (Pro): navigation, DOMContentLoaded, load, network idle and first paint per frame, plus main-thread work during the capture. Pair with stop_lifecycle_capture.',
		request: { command: 'start_lifecycle_capture', id: 'slc_1', params: {} },
	},
	async handle(ctx, params) {
		const maxEvents = optionalCount(params, 'maxEvents', 1, 10000);
		requirePerformanceHelper(ctx);
		const r = await cdpRoundTrip(ctx, 'agentCdpStartLifecycleCapture', {
			...(maxEvents !== undefined ? { maxEvents } : {}),
			url: params?.url,
			tabId: params?.tabId,
		});
		return { capturing: true, startTimeMs: r.startTimeMs ?? null, maxEvents: r.maxEvents ?? null, tabId: r.tabId };
	},
};

const stop_lifecycle_capture: CommandHandler = {
	name: 'stop_lifecycle_capture',
	requiresBrowser: true,
	docs: {
		summary: 'Stop the lifecycle capture started by start_lifecycle_capture and return the load milestones per frame, the event timeline and the main-thread work during the capture. Times are on the same clock as network capture entries. Pass saveToFile to write the event timeline to captures/ in the workspace and keep the milestones in the reply. Detaches the debugger if nothing else is active.',
		request: { command: 'stop_lifecycle_capture', id: 'slc_2', params: {} },
	},
	async handle(ctx, params) {
		const file = captureFileFor(ctx, params, 'lifecycle');
		const r = await cdpRoundTrip(ctx, 'agentCdpStopLifecycleCapture', {
			url: params?.url,
			tabId: params?.tabId,
		});
		const events = Array.isArray(r.events) ? r.events : [];
		const full = {
			capture: r.capture || {},
			frames: Array.isArray(r.frames) ? r.frames : [],
			events,
			count: r.count ?? events.length,
			dropped: typeof r.dropped === 'number' ? r.dropped : 0,
			...(r.work ? { work: r.work } : {}),
			...(r.metrics ? { metrics: r.metrics } : {}),
			tabId: r.tabId,
		};
		return file ? saveCapture(ctx, file, 'stop_lifecycle_capture', full, 'events') : full;
	},
};

export const cdpCommands: CommandHandler[] = [
	start_network_capture,
	stop_network_capture,
	start_console_capture,
	stop_console_capture,
	capture_full_page,
	set_dialog_handler,
	clear_dialog_handler,
	debugger_detach,
	get_page_metrics,
	get_load_timing,
	start_lifecycle_capture,
	stop_lifecycle_capture,
];
