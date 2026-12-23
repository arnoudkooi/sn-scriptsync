import { activeDeployApprovals } from '../../NowSdkBuild';
import { publicCapabilities, usageModeOf, usageStatus } from '../usageMetrics';
import * as fs from 'fs';
import * as path from 'path';
import { CommandHandler } from '../types';
import { AgentError } from '../errors';
import { ExtensionUtils } from '../../ExtensionUtils';
import { listInstanceFolders } from '../instanceResolver';
import { getSetting, restRequest } from './_shared';
import {
	canonicalOrigin,
	getSession,
	noteProbeResult,
	authStateForStatus,
	AuthState,
} from '../sessionHealth';
import { AGENT_API_VERSION } from '../portFile';
import { hasReview, waitForReview, getReviewCommand, isReviewRunning } from '../reviewRegistry';

const eu = new ExtensionUtils();

const check_connection: CommandHandler = {
	name: 'check_connection',
	noInstance: true,
	docs: {
		summary: 'Verify that the WS server is running and a browser tab is connected, and learn which SN Utils build you are talking to.',
		request: { command: 'check_connection', id: 'chk_1' },
		response: {
			status: 'success',
			result: {
				ready: true,
				serverRunning: true,
				browserConnected: true,
				message: 'Connected and ready',
				helper: { debuggerAvailable: false, tier: 'pro', proFeatures: true },
			},
		},
		notes: '`helper` is the connected SN Utils build\'s self-report: `debuggerAvailable` is true only on the Debug edition (most users run the regular build). Screenshots need no planning — take_screenshot auto-routes to the best available path — but explicit debugger commands (capture_full_page, network/console capture, dialogs) return E_CDP_UNAVAILABLE without the Debug edition. `helper` is null when the handshake has not arrived; `tier`/`proFeatures` may lag the build info by a moment. get_capabilities remains the authoritative, browser-verified view.',
	},
	async handle(ctx) {
		const serverRunning = ctx.isServerRunning();
		const browserConnected = serverRunning && ctx.hasBrowserClient();

		if (!serverRunning) {
			return {
				ready: false,
				serverRunning: false,
				browserConnected: false,
				message: 'WebSocket server not running. Click sn-scriptsync in VS Code status bar to start.',
			};
		}
		if (!browserConnected) {
			return {
				ready: false,
				serverRunning: true,
				browserConnected: false,
				message: 'No browser connected - open helper tab with /token',
			};
		}
		const helper = ctx.getHelperBuildInfo();
		return {
			ready: true,
			serverRunning: true,
			browserConnected: true,
			// Transport-level only. This says the bridge and the helper tab are
			// up; it does NOT say ServiceNow still accepts the session, which is
			// what auth_status answers. Conflating the two is how an instance
			// returning 401 was reported as "Connected and ready".
			message: 'Bridge and helper connected. Run auth_status to confirm the ServiceNow session.',
			authChecked: false,
			// Which SN Utils build is on the other end — lets an agent pick the
			// right capture strategy up front instead of discovering it via errors.
			helper: helper
				? {
					debuggerAvailable: !!helper.debuggerAvailable,
					tier: helper.tier ?? null,
					proFeatures: !!helper.proFeatures,
				}
				: null,
		};
	},
};


/**
 * Bounded, read-only authentication probe.
 *
 * The one question `connected` never answered: does ServiceNow still accept
 * this session? Everything else the bridge reports is inferred from local
 * state, which is why the transport, the listener and the helper tab could all
 * be healthy while every operation returned 401.
 *
 * Deliberately the cheapest authenticated read available — one row, one field —
 * so it can be called on any health check without being a cost.
 */
const auth_status: CommandHandler = {
	name: 'auth_status',
	docs: {
		summary: 'Check whether ServiceNow still accepts this instance\'s browser session, using a bounded read-only request.',
		request: { command: 'auth_status', id: 'auth_1', instance: 'ven08329' },
		response: {
			status: 'success',
			result: {
				state: 'AUTH_OK',
				ok: true,
				instance: 'ven08329',
				origin: 'https://ven08329.service-now.com',
				lastValidatedAt: 1788040000000,
			},
		},
		notes: 'Returns a state rather than throwing: AUTH_OK, AUTH_EXPIRED, AUTH_MISSING, HELPER_DISCONNECTED, INSTANCE_NOT_FOUND or AUTH_UNKNOWN. A 403 is AUTH_OK — the session authenticated and an ACL refused the row, which is a different problem from an expired session.',
	},
	async handle(ctx) {
		const instanceName = path.basename(ctx.instanceFolder);
		const settings = eu.getInstanceSettings(instanceName);
		const origin = canonicalOrigin(settings?.url);

		const base = { instance: instanceName, origin };

		if (!ctx.isServerRunning()) {
			return { ...base, ok: false, state: 'HELPER_DISCONNECTED' as const, message: 'The ScriptSync bridge is not running.' };
		}
		if (!settings || !settings.url) {
			return { ...base, ok: false, state: 'INSTANCE_NOT_FOUND' as const, message: `No settings for instance '${instanceName}'.` };
		}
		if (!ctx.hasBrowserClient()) {
			const record = getSession(origin);
			return {
				...base,
				ok: false,
				state: 'HELPER_DISCONNECTED' as const,
				message: 'The SN Utils helper tab is not open, so the session cannot be checked.',
				receivedAt: record?.receivedAt,
				lastValidatedAt: record?.lastValidatedAt,
			};
		}

		let state: AuthState;
		let detail: string | undefined;
		try {
			await restRequest(ctx, settings, {
				endpoint: '/api/now/table/sys_user',
				method: 'GET',
				queryParams: { sysparm_limit: '1', sysparm_fields: 'sys_id', sysparm_no_count: 'true' },
			});
			state = 'AUTH_OK';
		} catch (err: any) {
			const status: number | undefined = err?.details?.status;
			state = authStateForStatus(status);
			detail = err?.message;
			// No session material ever seen and the request failed outright:
			// that reads as missing rather than expired.
			if (state === 'AUTH_UNKNOWN' && !getSession(origin)?.receivedAt) {
				state = 'AUTH_MISSING';
			}
		}

		noteProbeResult(origin, state);
		const record = getSession(origin);

		return {
			...base,
			ok: state === 'AUTH_OK',
			state,
			message: AUTH_MESSAGES[state],
			detail,
			receivedAt: record?.receivedAt,
			lastValidatedAt: record?.lastValidatedAt,
			lastUsedAt: record?.lastUsedAt,
			quarantinedAt: record?.quarantinedAt,
		};
	},
};

const AUTH_MESSAGES: Record<AuthState, string> = {
	AUTH_OK: 'ServiceNow accepted the session.',
	AUTH_EXPIRED: 'ServiceNow rejected the session (401). Open the instance in the browser and run /token to refresh it.',
	AUTH_MISSING: 'No session material for this instance yet. Open the instance in the browser and run /token.',
	HELPER_DISCONNECTED: 'The SN Utils helper tab is not connected.',
	INSTANCE_NOT_FOUND: 'This instance is not known to the bridge.',
	AUTH_UNKNOWN: 'The session check could not complete. This is not a verdict — retry before acting on it.',
};

const get_sync_status: CommandHandler = {
	name: 'get_sync_status',
	noInstance: true,
	docs: {
		summary: 'Inspect the extension-wide pending-file queue.',
		response: { status: 'success', result: { serverRunning: true, pendingFiles: [], pendingCount: 0, syncingFiles: [], syncingCount: 0, isPaused: false } },
	},
	async handle(ctx) {
		// The queue state lives in extension.ts. The runtime exposes it via the
		// syncState shim to keep this module host-agnostic.
		const state = getSyncState();
		const syncingFiles = state.syncingFiles ?? [];
		return {
			serverRunning: ctx.isServerRunning(),
			pendingFiles: state.pendingFiles,
			pendingCount: state.pendingFiles.length,
			// Sent and waiting for the instance's answer; never flushed twice.
			syncingFiles,
			syncingCount: syncingFiles.length,
			isPaused: state.isPaused,
		};
	},
};

const get_last_error: CommandHandler = {
	name: 'get_last_error',
	docs: {
		summary: 'Read the last remote sync error (written by the WS bridge).',
	},
	async handle(ctx) {
		const errorFile = path.join(ctx.instanceFolder, '_last_error.json');
		if (!fs.existsSync(errorFile)) {
			return { hasError: false, message: 'No errors recorded' };
		}
		try {
			const data = JSON.parse(fs.readFileSync(errorFile, 'utf8'));
			const isRecent = data.timestamp && Date.now() - data.timestamp < 60_000;
			return {
				hasError: true,
				isRecent,
				error: data.error,
				time: data.time,
				timestamp: data.timestamp,
				details: data.details,
				instance: data.instance || undefined,
			};
		} catch {
			return { hasError: false, message: 'No recent errors' };
		}
	},
};

const clear_last_error: CommandHandler = {
	name: 'clear_last_error',
	docs: {
		summary: 'Delete _last_error.json for the resolved instance.',
	},
	async handle(ctx) {
		const errorFile = path.join(ctx.instanceFolder, '_last_error.json');
		if (fs.existsSync(errorFile)) {
			fs.unlinkSync(errorFile);
			return { cleared: true, message: 'Error cleared' };
		}
		return { cleared: false, message: 'No error to clear' };
	},
};

const sync_now: CommandHandler = {
	name: 'sync_now',
	noInstance: true,
	docs: {
		summary: 'Flush the pending files in the sync queue immediately. Saves the user made without Ctrl+S / Cmd+S stay held for them and are not listed or synced. Disabled while review mode (sn-scriptsync.agentApi.reviewWrites) is on: the user approves the queue in VS Code instead.',
	},
	async handle(ctx) {
		const state = getSyncState();
		// Review mode is on: the user signs off on the queue in VS Code (per-file ✓
		// or the Sync Now button). An agent must not be able to flush pending
		// changes itself — otherwise editing a file directly and then calling
		// sync_now bypasses review entirely.
		if (ctx.reviewWritesEnabled()) {
			return {
				synced: false,
				blocked: true,
				count: state.pendingFiles.length,
				files: state.pendingFiles.slice(),
				message: 'Review mode is on (sn-scriptsync.agentApi.reviewWrites): pending changes are held for the user to approve in VS Code (per-file ✓ or the Sync Now button). sync_now is disabled for agents while review is on.',
			};
		}
		if (state.pendingFiles.length === 0) {
			return { synced: false, message: 'No pending files to sync', count: 0 };
		}
		const files = state.pendingFiles.slice();
		const count = files.length;
		state.processPendingFiles();
		return { synced: true, message: `Synced ${count} file(s) immediately`, count, files };
	},
};

// _settings.json is rewritten (refreshing g_ck) every time this instance's
// helper tab talks to the extension, so its mtime is a per-instance freshness
// proxy. Within this window the cached g_ck is almost certainly still valid.
const RECENT_ACTIVITY_WINDOW_MS = 10 * 60 * 60 * 1000; // 10h

const get_instance_info: CommandHandler = {
	name: 'get_instance_info',
	docs: {
		summary: 'Return the resolved instance name, connection flags, and per-instance activity freshness.',
	},
	async handle(ctx) {
		const instanceName = path.basename(ctx.instanceFolder);
		const settings = eu.getInstanceSettings(instanceName);

		// Per-instance freshness from the _settings.json mtime. A single helper
		// tab relays for every instance the browser has a session for, so
		// `connected` (bridge-level) is true for every instance whenever the
		// helper tab is up; `recentlyActive` is the signal that distinguishes
		// the most-recently-active instance.
		let lastActiveAgeMs: number | null = null;
		let recentlyActive = false;
		try {
			const { mtimeMs } = fs.statSync(path.join(ctx.instanceFolder, '_settings.json'));
			lastActiveAgeMs = Math.max(0, Date.now() - mtimeMs);
			recentlyActive = lastActiveAgeMs < RECENT_ACTIVITY_WINDOW_MS;
		} catch {
			// No _settings.json → this instance was never connected.
		}

		return {
			instanceName,
			hasSettings: !!(settings && settings.url),
			// Bridge-level: WS server up + the helper tab connected. NOT
			// exclusive to this instance — the one helper tab relays for many.
			connected: ctx.isServerRunning() && ctx.hasBrowserClient(),
			// Per-instance: was this instance's session refreshed within ~10h?
			recentlyActive,
			lastActiveAgeMs,
		};
	},
};

const list_instances: CommandHandler = {
	name: 'list_instances',
	noInstance: true,
	docs: {
		summary: 'List every instance folder in the workspace with its URL and per-instance activity freshness, plus a suggested default — purely local, no browser round-trip.',
		response: {
			status: 'success',
			result: {
				instances: [
					{ name: 'ven08329', url: 'https://ven08329.service-now.com', recentlyActive: true, lastActiveAgeMs: 425000, hasSettings: true },
				],
				count: 1,
				connected: true,
				defaultInstance: 'ven08329',
				needsConfirmation: false,
			},
		},
	},
	async handle(ctx) {
		const now = Date.now();
		const instances = listInstanceFolders().map((folder) => {
			const name = path.basename(folder);
			const settings = eu.getInstanceSettings(name);
			let lastActiveAgeMs: number | null = null;
			let recentlyActive = false;
			try {
				const { mtimeMs } = fs.statSync(path.join(folder, '_settings.json'));
				lastActiveAgeMs = Math.max(0, now - mtimeMs);
				recentlyActive = lastActiveAgeMs < RECENT_ACTIVITY_WINDOW_MS;
			} catch {
				// No _settings.json mtime → treat as never-active.
			}
			return {
				name,
				url: (settings && settings.url) || null,
				hasSettings: !!(settings && settings.url),
				recentlyActive,
				lastActiveAgeMs,
			};
		});

		// Freshest first; instances that were never active (null age) sink last.
		instances.sort((a, b) => {
			if (a.lastActiveAgeMs == null) return b.lastActiveAgeMs == null ? 0 : 1;
			if (b.lastActiveAgeMs == null) return -1;
			return a.lastActiveAgeMs - b.lastActiveAgeMs;
		});

		// Default only when exactly one instance is recently active; otherwise
		// (none recent, or two-plus recent) the agent should confirm with the user.
		const recent = instances.filter((i) => i.recentlyActive);
		const defaultInstance = recent.length === 1 ? recent[0].name : null;

		return {
			instances,
			count: instances.length,
			connected: ctx.isServerRunning() && ctx.hasBrowserClient(),
			defaultInstance,
			needsConfirmation: recent.length !== 1,
		};
	},
};

const get_capabilities: CommandHandler = {
	name: 'get_capabilities',
	noInstance: true,
	requiresBrowser: true,
	docs: {
		summary: 'Ask the connected SN Utils helper tab what it can do RIGHT NOW: the Agent API version, license tier, whether the Chrome DevTools Protocol browser debugger (network/console capture, full-page screenshots, native dialog handling) is usable, the protocol `capabilities` the helper supports (two-phase command review, per-instance security gates), and the per-instance gate snapshots. get_discovery includes this probe; use this lower-level command only when you need to refresh helper capabilities.',
		request: { command: 'get_capabilities', id: 'cap_1' },
		response: {
			status: 'success',
			result: {
				apiVersion: 8,
				tier: 'pro',
				proFeatures: true,
				cdp: { available: true, reason: null },
				capabilities: { protocolVersion: 1, commandReview: 1, instanceSecurityGates: 1 },
				instanceGates: {
					'https://example.service-now.com': {
						revision: 3,
						gates: { backgroundScripts: 'approve', deleteRecords: 'off', createArtifacts: 'auto', browserDebugger: 'auto', restRequest: 'auto' },
					},
				},
			},
		},
		notes: 'Requires a connected helper tab (E_BROWSER_DISCONNECTED otherwise). `cdp.available` is true on SN Utils Debug with an active Pro, Trial or Enterprise license. Otherwise, `cdp.reason` is `E_CDP_UNAVAILABLE` for a build without the adapter or `E_PRO_REQUIRED` for an ineligible license. `capabilities.commandReview: 1` means high-risk commands go through the helper-tab Review Queue (expect E_REVIEW_PENDING, then get_review_result); absent means an older SN Utils build, where high-risk commands run directly and are gated by the sn-scriptsync VS Code settings. `instanceGates` holds the per-instance tri-state grants (`off` refuses, `auto` runs without review, `approve` requires review) keyed by instance origin; a gate that is missing for an instance is treated as `off`, except `updateRecords`, which an older helper build does not publish at all and which then follows `createArtifacts`.',
	},
	async handle(ctx) {
		const correlationId = `agent_${ctx.request.id}_${Date.now()}`;
		const pending = ctx.waitForBrowserResponse<any>(correlationId);
		ctx.sendToBrowser({ action: 'agentGetCapabilities', agentRequestId: correlationId, appName: 'VS Code' });
		ctx.log('Agent API: Sent agentGetCapabilities');
		const r = await pending;
		if (r?.success === false) {
			throw new AgentError(r?.code || 'E_INTERNAL', r?.error || 'get_capabilities failed');
		}
		const cdp = r?.cdp || {};
		return {
			apiVersion: AGENT_API_VERSION,
			tier: typeof r?.tier === 'string' ? r.tier : null,
			proFeatures: !!r?.proFeatures,
			cdp: {
				available: !!cdp.available,
				reason: cdp.reason || null,
			},
			capabilities: publicCapabilities(r?.capabilities || { protocolVersion: 1 }),
			instanceGates: r?.instanceGates || {},
			deployApprovals: activeDeployApprovals(ctx.getHelperBuildInfo?.()?.deployApprovals),
			// A current helper answers with its mode; an older one only told the
			// host through helperUsageInfo.
			usage: usageModeOf(r?.usageMode) ? usageStatus({ usageMode: r.usageMode }) : usageStatus(ctx.getHelperBuildInfo?.()?.capabilities),
		};
	},
};

const get_review_result: CommandHandler = {
	name: 'get_review_result',
	noInstance: true,
	docs: {
		summary: 'Collect the outcome of a pending human review (E_REVIEW_PENDING). Long-polls up to waitSeconds (default 30, max 55); returns the original command\'s result once approved, or its error if rejected/expired.',
		request: { command: 'get_review_result', id: 'revres_1', params: { reviewId: 'rev_...', waitSeconds: 30 } },
	},
	async handle(_ctx, params) {
		const reviewId = params?.reviewId;
		if (!reviewId || typeof reviewId !== 'string') {
			throw new AgentError('E_INVALID_PARAMS', 'Missing required param: reviewId (from the E_REVIEW_PENDING response)');
		}
		if (!hasReview(reviewId)) {
			throw new AgentError('E_NOT_FOUND', 'Unknown or expired reviewId (results are kept ~10 minutes after the review settles). If the review may have been approved, the command may already have run: check the instance before re-issuing it, and never re-issue a write such as sdk_deploy without confirming it did not happen.');
		}
		const waitSeconds = Math.min(Math.max(Number(params?.waitSeconds) || 30, 0), 55);
		const resp = await waitForReview(reviewId, waitSeconds * 1000);
		if (!resp) {
			if (isReviewRunning(reviewId)) {
				throw new AgentError(
					'E_REVIEW_PENDING',
					'Approved: the command is running now. Call get_review_result again to collect the outcome; do not re-issue the command.',
					{ reviewId, running: true },
				);
			}
			throw new AgentError(
				'E_REVIEW_PENDING',
				'Still awaiting developer approval in the SN Utils helper tab Review Queue. Remind the user to approve, then call get_review_result again.',
				{ reviewId },
			);
		}
		if (resp.status === 'error') {
			throw new AgentError((resp.code as any) || 'E_INTERNAL', resp.error || 'Reviewed command failed', resp.details);
		}
		return { reviewId, command: getReviewCommand(reviewId) || resp.command, ...(typeof resp.result === 'object' && resp.result !== null ? resp.result : { result: resp.result }) };
	},
};

export const connectionCommands: CommandHandler[] = [
	check_connection,
	auth_status,
	get_sync_status,
	get_last_error,
	clear_last_error,
	sync_now,
	get_instance_info,
	list_instances,
	get_capabilities,
	get_review_result,
];

// ---------------------------------------------------------------------------
// Sync-state shim. extension.ts owns the pendingFiles queue; it registers an
// accessor so command handlers can observe and flush the queue without
// reaching into that file.
// ---------------------------------------------------------------------------
export interface SyncState {
	pendingFiles: string[];
	/** Files sent to the instance and waiting for the helper tab's confirmation. */
	syncingFiles?: string[];
	isPaused: boolean;
	processPendingFiles(): void;
}

let syncStateProvider: () => SyncState = () => ({
	pendingFiles: [],
	isPaused: false,
	processPendingFiles: () => { /* no-op until host wires it up */ },
});

export function setSyncStateProvider(fn: () => SyncState) {
	syncStateProvider = fn;
}

function getSyncState(): SyncState {
	return syncStateProvider();
}
