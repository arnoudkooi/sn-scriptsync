import { recordHistoryHtml } from "./RecordHistoryView";
import { updateSetField, recordFieldFiles, updateSetComparisonAccess, HistoryBaseline, historyDate, sortHistory, historyReadError, historyPayloadReader, findHistoryBaseline, historyActionFeedback } from "./UpdateSetCompare";
import { randomUUID } from 'crypto';
import { window, workspace, commands, Disposable, ExtensionContext, StatusBarAlignment, StatusBarItem, TextDocument } from 'vscode';

import * as WebSocket from 'ws';
import * as vscode from 'vscode';
import { ScopeTreeViewProvider } from "./ScopeTreeViewProvider";
import { discoverScopeFields, readAllPages, scalar, FetchPage } from "./ScopeDiscovery";
import { usageModeOf } from "./agent/usageMetrics";
import { HelperConnection } from "./HelperConnection";
import { loadBridgeId } from "./BridgeIdentity";
import { InfoTreeViewProvider } from "./InfoTreeViewProvider";
import { NowSdkTreeViewProvider } from "./NowSdkTreeView";
import { QueueTreeViewProvider } from "./QueueTreeViewProvider";
import { ExtensionUtils } from "./ExtensionUtils";
import { changeNowSdkInstance, deployNowSdkApp, nowSdkMenu, pullNowSdkApp, registerNowSdkStatusBar, NowSdkDeployDeps } from "./NowSdkDeploy";
import { NOW_CONFIG_FILE, findNowSdkSourceProjectRoot } from "./NowSdkProject";
import { Constants } from "./constants";
import {
	getWorkspaceRoot,
	resetWorkspaceRoot,
	setRememberedWorkspaceRoot,
	getSyncFolderCandidates,
	needsFolderChoice,
	isMultiRootWorkspace,
	assertPathUnderRoot,
	safeJoinUnderRoot,
	sanitizePathComponent,
} from "./workspaceRoot";
import * as path from "path";
import nodePath = require('path');
import * as fs from 'fs';
import * as os from 'os';
import { readErrorInstance, instanceFolderMatchesError } from './agent/errorRelay';
import { ExplicitSaveIntents, SyncIntent, decideEditorSave, filesForSync } from './saveIntent';
import { InFlightSave, SubmittedFile, SyncTarget, SyncTracker, revisionOf } from './syncTracker';
import {
	setRuntime as setAgentRuntime,
	setSyncStateProvider,
	startAgentHttpServer,
	setGlobalPortFileEnabled,
	reassertPortFiles,
	AGENT_CONNECT_SNIPPET,
	stopAgentHttpServer,
	dispatchAgentCommand,
	pendingRegistry,
	markReviewRunning,
	inferCodeFromMessage,
	AGENT_API_VERSION,
	HttpServerState,
	AgentRequest,
	AgentResponse,
	findPortListener,
	classifyListener,
	terminateListener,
	isPortFree,
	AGENT_API_FIXED_PORT,
	BROWSER_SAVE_PORT,
	BridgeLifecycle,
	LifecycleState,
	evaluateLease,
	probeBridgeHealth,
	resolveBridgeOwnership,
	readLease,
	writeLease,
	releaseLease,
	processStartTime,
	OwnerLease,
	LEASE_HEARTBEAT_MS,
} from './agent';
import { stagedBatchDecision } from './agent/commands/bulk';



let sass = require('sass');
let metaDataRelations : any;
let scopeTableResponseCount = 0;
// Scope loads share the header-aware pager with the Agent API.
let scopeLoadActive = false;
let scopeLoadCounts: Record<string, number> = {};
let scopeJson : any = {};

let wss;
const nowSdkConnectionChanged = new vscode.EventEmitter<void>();
const helperConnection = new HelperConnection<WebSocket>(() => {
	connectedHelperInfo = null;
	legacyHelperSaveNoticeShown = false;
	abandonInFlightSaves('the helper tab disconnected');
	helperInstanceGates.clear();
	helperInstanceGateRevisions.clear();
	helperLiveInstances.clear();
	pendingRegistry.rejectAll('E_BROWSER_DISCONNECTED', 'Browser helper disconnected. Open the SN Utils helper tab and try again.');
	nowSdkConnectionChanged.fire();
});
let serverRunning = false;
let agentHttpState: HttpServerState | undefined;
/** Editor commands/views are registered once per activation, never per start. */
let queueViewsRegistered = false;
/** Inputs the transport start needs, published by startServers() just before it
 * asks the lifecycle to bind. The lifecycle is a singleton, so the hook cannot
 * close over startServers()' locals. */
let bridgeStartContext: { docsDir: string; workspaceRoot: string } | undefined;
let leaseHeartbeat: NodeJS.Timeout | undefined;
//let openFiles = {};

let scriptSyncStatusBarItem: vscode.StatusBarItem;

// Multi-root: the folder the user explicitly chose for this workspace, persisted
// across reloads so we never re-prompt once answered.
let extensionContext: vscode.ExtensionContext;
const CHOSEN_FOLDER_KEY = 'sn-scriptsync.chosenFolder';

// Let the user pick which workspace folder ScriptSync syncs into and remember
// it. Returns the chosen fsPath, or undefined if the user dismissed the picker.
async function pickSyncFolder(): Promise<string | undefined> {
	const folders = vscode.workspace.workspaceFolders || [];
	if (folders.length <= 1) {
		return folders[0]?.uri.fsPath;
	}

	const candidates = getSyncFolderCandidates();
	const reasonLabel: Record<string, string> = {
		initialized: 'already a ScriptSync folder',
		name: 'matches the configured sync-folder name',
		empty: 'empty — ready to use',
	};
	const candidatePaths = new Set(candidates.map((c) => c.path));

	const items: (vscode.QuickPickItem & { fsPath: string })[] = folders.map((f) => {
		const hit = candidates.find((c) => c.path === f.uri.fsPath);
		return {
			label: f.name,
			description: f.uri.fsPath,
			detail: hit ? `Detected: ${reasonLabel[hit.reason]}` : undefined,
			fsPath: f.uri.fsPath,
		};
	});
	// Surface detected candidates first.
	items.sort((a, b) => Number(candidatePaths.has(b.fsPath)) - Number(candidatePaths.has(a.fsPath)));

	const picked = await vscode.window.showQuickPick(items, {
		title: 'ScriptSync — choose the folder to sync into',
		placeHolder: 'Select which workspace folder ScriptSync should use',
		ignoreFocusOut: true,
	});
	if (!picked) return undefined;

	await extensionContext.workspaceState.update(CHOSEN_FOLDER_KEY, picked.fsPath);
	setRememberedWorkspaceRoot(picked.fsPath);
	debugLog(`ScriptSync sync folder chosen: ${picked.fsPath}`);
	return picked.fsPath;
}

// Make sure we have a sync folder before starting. Prompts only when the choice
// is genuinely ambiguous and hasn't been answered yet.
async function ensureSyncFolderChosen(): Promise<void> {
	if (needsFolderChoice()) {
		await pickSyncFolder();
	}
}

// Update context menu visibility based on settings and active editor
function updateContextMenuVisibility() {
	const editor = vscode.window.activeTextEditor;
	// Get config scoped to current document (for language-specific overrides) or global
	const config = vscode.workspace.getConfiguration('sn-scriptsync', editor?.document);
	const showMenu = config.get<boolean>('showContextMenu', true);
	vscode.commands.executeCommand('setContext', 'sn-scriptsync.showContextMenu', showMenu);
	// Routes Ctrl+S / Cmd+S to Save & Sync (package.json keybindings).
	const syncable = !!editor && !editor.document.isUntitled && isSyncableFile(editor.document.fileName);
	vscode.commands.executeCommand('setContext', 'sn-scriptsync.syncableFileActive', syncable);
}

// Update server running context
function setServerRunningContext(running: boolean) {
	serverRunning = running;
	nowSdkConnectionChanged.fire();
	vscode.commands.executeCommand('setContext', 'sn-scriptsync.serverRunning', running);
	// An instance folder can appear on connect; re-check the active file.
	updateContextMenuVisibility();
}
let eu = new ExtensionUtils();
let watcher: vscode.FileSystemWatcher | undefined;
let queueProvider: QueueTreeViewProvider;

let lastSave = Math.floor(+new Date() / 1000); 

// Documents Save & Sync is saving right now (see src/saveIntent.ts). Only a save
// carrying this mark pushes; every other save of a synced file is held.
const explicitSaveIntents = new ExplicitSaveIntents();
// Track editor save revisions so their duplicate watcher events can be ignored.
const recentManualSaves = new Map<string, { at: number; revision: string }>();

// Global debounce state
let globalDebounceTimer: NodeJS.Timeout | undefined;
const pendingFiles = new Set<string>();
// Pending files saved without Save & Sync (Save All, refactoring auto-save,
// another extension's save). Never pushed by the queue timer or an agent's
// sync_now; only the user syncs them from Pending Saves.
const heldSaves = new Set<string>();

// Agent API writes staged for manual review (sn-scriptsync.agentApi.reviewWrites).
// When the setting is on, update_record / update_record_batch / create_artifact
// no longer push to the instance. Instead the proposed content is written to the
// real local mirror file (<instance>/<scope>/<table>/<name>.<field>.<ext>) and
// added to the existing Pending Saves queue (monitor-only). The user reviews/edits
// the file(s) and approves everything with Sync Now (or discards via the ✕ /
// "Clear All Pending"). Nothing is special about the queue item — it's a normal
// pending file.
//
// Updates round-trip cleanly through the file: Sync Now -> processPendingFiles
// reads the file back and pushes it. Creates can't (a brand-new record's non-code
// config fields don't live in a code file), so we additionally remember the
// original create payload and, on Sync Now, replay create_artifact with the
// latest (possibly edited) file content merged in.
interface StagedCreate {
	reviewId: string;
	label: string;
	request: AgentRequest;
	instanceFolder: string;
	files: Array<{ field: string; filePath: string }>;
}
const agentStagedCreates = new Map<string, StagedCreate>();   // reviewId -> staged create
const agentCreateFilesByPath = new Map<string, string>();      // filePath  -> reviewId
// Pre-stage snapshot of each materialised review file, so rejecting it can undo
// our write rather than leaving an orphan create file on disk or an update file
// silently diverged from the instance. { existed:false } => we created it for
// review (delete on reject); { existed:true } => we overwrote it (restore on reject).
const reviewBaselines = new Map<string, { existed: boolean; content: string }>();
let agentReviewSeq = 0;

// --- Review QuickDiff -------------------------------------------------------
// In review mode the staged write overwrites the local file in place, so an
// open tab looks unchanged and there's nothing to diff against. We expose each
// pending file's pre-stage baseline (the value still on the instance, captured
// in reviewBaselines) through a virtual scheme and hand it to VS Code's native
// QuickDiff, so the editor shows the usual gutter change-bars + inline peek for
// the proposed-but-unapproved lines. The SCM source control exists whenever
// review mode is on (created up front, before any file is opened) so the
// provider is in place to associate an original — VS Code does not retroactively
// attach one to editors that were already open when the provider first appears.
const SNSS_BASELINE_SCHEME = 'snss-baseline';
const reviewBaselineChanged = new vscode.EventEmitter<vscode.Uri>();
let reviewSourceControl: vscode.SourceControl | undefined;

// Canonical map key. Baselines are keyed by the OS path; VS Code hands us
// uri.fsPath, so normalise both ends through Uri.file().fsPath to survive
// symlinked roots (/private/var vs /var), separators and case differences.
function reviewKey(filePath: string): string {
	return vscode.Uri.file(filePath).fsPath;
}

function baselineUriFor(filePath: string): vscode.Uri {
	return vscode.Uri.file(filePath).with({ scheme: SNSS_BASELINE_SCHEME });
}

const reviewQuickDiffProvider: vscode.QuickDiffProvider = {
	provideOriginalResource: (uri) =>
		(uri.scheme === 'file' && reviewBaselines.has(reviewKey(uri.fsPath))) ? baselineUriFor(uri.fsPath) : undefined,
};

// Tell VS Code the baseline for this file changed (staged / approved / rejected)
// so the QuickDiff gutter recomputes against the new original content, and nudge
// it to re-associate the original for editors that were already open.
function notifyBaselineChanged(filePath: string) {
	reviewBaselineChanged.fire(baselineUriFor(filePath));
	nudgeReviewQuickDiff();
}

// Force VS Code to re-run provideOriginalResource for already-open editors. The
// content-provider onDidChange only refreshes original *content*, not the
// original *association*, so toggle the provider off/on to trigger a re-query.
function nudgeReviewQuickDiff() {
	const sc = reviewSourceControl;
	if (!sc) return;
	sc.quickDiffProvider = undefined;
	setTimeout(() => { if (reviewSourceControl === sc) sc.quickDiffProvider = reviewQuickDiffProvider; }, 0);
}

// Register the virtual-baseline content provider once at activation (cheap).
function registerReviewBaselineProvider(context: vscode.ExtensionContext) {
	context.subscriptions.push(
		vscode.workspace.registerTextDocumentContentProvider(SNSS_BASELINE_SCHEME, {
			onDidChange: reviewBaselineChanged.event,
			provideTextDocumentContent: (uri) => reviewBaselines.get(reviewKey(uri.fsPath))?.content ?? '',
		}),
		reviewBaselineChanged,
	);
}

// Create the SCM source control that carries the QuickDiff provider. Created up
// front while review mode is enabled (so the provider predates any open editor),
// but only then — users who never turn on review writes never see the SCM entry.
function ensureReviewSourceControl() {
	if (reviewSourceControl || !extensionContext) return;
	const sc = vscode.scm.createSourceControl('snScriptSyncReview', 'ScriptSync Review');
	sc.quickDiffProvider = reviewQuickDiffProvider;
	reviewSourceControl = sc;
	extensionContext.subscriptions.push(sc);
}

function reviewWritesEnabled(): boolean {
	return vscode.workspace.getConfiguration('sn-scriptsync').get('agentApi.reviewWrites') === true;
}

// Field name -> ServiceNow fieldType key (drives the file extension picked by
// saveFieldAsFile). Best-effort: the agent write payload doesn't carry the
// dictionary type, so we infer it from the field name.
function inferFieldType(field: string): string {
	const f = (field || '').toLowerCase();
	if (f === 'css') return 'css';
	if (f === 'template' || f.endsWith('_template')) return 'template';
	if (f.includes('html')) return 'html';
	if (f === 'option_schema' || f === 'demo_data' || f.endsWith('schema') || f.endsWith('_data') || f.endsWith('_json')) return 'json';
	if (f.includes('script') || f === 'link' || f === 'processor' || f.includes('expression') || f.includes('condition')) return 'script';
	return 'string';
}
function isCodeField(field: string): boolean {
	return ['script', 'template', 'html', 'css', 'json'].includes(inferFieldType(field));
}
function extForFieldType(fieldType: string): string {
	return (Constants.FIELDTYPES as any)[fieldType]?.extension || '.txt';
}

// Force a freshly-materialised file into the Pending Saves queue in monitor-only
// mode, regardless of the syncDelay/auto-sync setting (review must always hold,
// even when auto-sync is otherwise on).
function enqueueForReview(filePath: string) {
	pendingFiles.add(filePath);
	queueProvider?.setPendingStatus(filePath, 'Review before sync is enabled.');
	if (queueProvider) queueProvider.updateQueue(pendingFiles, 0, !!globalDebounceTimer || queueProvider.isPaused);
}

function openForReview(filePath: string, attempt = 0) {
	// The materialised write is async, so the file may not be on disk the instant
	// we try to open it. Retry a few times, then give up (the queue item is still
	// clickable to open it).
	vscode.workspace.openTextDocument(filePath).then(
		doc => { vscode.window.showTextDocument(doc, { preview: false }); },
		() => { if (attempt < 5) setTimeout(() => openForReview(filePath, attempt + 1), 150); }
	);
}

// Write the agent's proposed value for one field to its canonical local file and
// return the path. Reuses saveFieldAsFile for all the scope/name/extension/folder
// logic; `name`/`scopeName` come from a get_record lookup so the file lands where
// a normal pull would. stagingOnly stops it from notifying the helper tab.
function materializeUpdateField(instance: any, table: string, sysId: string, scopeName: string, name: string, field: string, content: any): string | undefined {
	const posted: any = {
		instance,
		table,
		sys_id: sysId,
		field,
		name: name || '',
		content: typeof content === 'string' ? content : JSON.stringify(content, null, 2),
		fieldType: inferFieldType(field),
		resolvedScopeName: scopeName || 'global',
		scopeResolveAttempted: true,
		stagingOnly: true,
	};
	return saveFieldAsFile(posted);
}

// Materialise an update (single or batch): look up the record's display name +
// scope once, write each field to its local file, and queue them for review.
async function stageUpdateToFiles(reviewId: string, request: AgentRequest, instanceFolder: string, label: string) {
	const params = request.params || {};
	const table = params.table;
	const sysId = params.sys_id;
	const instance = eu.getInstanceSettings(path.basename(instanceFolder));
	if (!instance) {
		vscode.window.showErrorMessage(`sn-scriptsync: cannot stage "${label}" — instance settings not found.`);
		return;
	}
	const fields: Record<string, any> = request.command === 'update_record_batch'
		? (params.fields || {})
		: { [params.field]: params.content };

	// Resolve display name + scope folder in one read so the file lands at the
	// same path a normal pull produces (and overwrites the existing file).
	let name = '';
	let scopeName = 'global';
	try {
		const resp = await dispatchAgentCommand({
			id: `${reviewId}_meta`.replace(/[^a-zA-Z0-9_-]/g, '_'),
			command: 'get_record',
			instance: path.basename(instanceFolder),
			params: { table, sys_id: sysId, fields: 'sys_name,sys_scope.scope' },
			timestamp: Date.now(),
		});
		if (resp.status === 'success') {
			const rec = resp.result?.record || {};
			name = rec['sys_name'] || '';
			scopeName = rec['sys_scope.scope'] || 'global';
		}
	} catch (e) {
		debugLog(`stageUpdateToFiles meta lookup failed: ${e}`);
	}

	let firstPath: string | undefined;
	for (const [field, content] of Object.entries(fields)) {
		const p = materializeUpdateField(instance, table, sysId, scopeName, name, field, content);
		if (p) {
			enqueueForReview(p);
			if (!firstPath) firstPath = p;
		}
	}
	if (firstPath) openForReview(firstPath);
}

// Materialise a create: write each code field to a local file under the target
// scope/table, queue them, and remember the payload so Sync Now can replay the
// full create_artifact (config fields included).
function stageCreateToFiles(reviewId: string, request: AgentRequest, instanceFolder: string, label: string) {
	const params = request.params || {};
	const table = params.table;
	const scopeName = params.scope || 'global';
	const fields: Record<string, any> = params.fields || {};
	const recName = String(fields.name || reviewId);
	const cleanName = recName.replace(/[^a-z0-9\._\-+]+/gi, '').replace(/\./g, '-') || reviewId;
	const isFolder = Constants.FOLDERRECORDTABLES.includes(table);
	const workspaceRoot = getWorkspaceRoot() || '';
	const staged: StagedCreate = { reviewId, label, request, instanceFolder, files: [] };
	let firstPath: string | undefined;

	for (const [field, content] of Object.entries(fields)) {
		if (!isCodeField(field)) continue;
		const fieldFileName = field + extForFieldType(inferFieldType(field));
		const filePath = isFolder
			? safeJoinUnderRoot(workspaceRoot, path.basename(instanceFolder), scopeName, table, cleanName, fieldFileName)
			: safeJoinUnderRoot(workspaceRoot, path.basename(instanceFolder), scopeName, table, `${cleanName}.${fieldFileName}`);
		const text = typeof content === 'string' ? content : JSON.stringify(content, null, 2);
		captureReviewBaseline(filePath);
		eu.writeFile(filePath, text, false, function () { });
		staged.files.push({ field, filePath });
		agentCreateFilesByPath.set(filePath, reviewId);
		enqueueForReview(filePath);
		if (!firstPath) firstPath = filePath;
	}

	agentStagedCreates.set(reviewId, staged);
	if (firstPath) openForReview(firstPath);
}

// A record batch (create_records / update_records) is held as one JSON file of
// rows the user can edit or trim. It rides the staged-create bookkeeping, so
// Sync Now replays it with the rows as the user left them, and the replay is
// validated again before the helper tab reviews or runs it.
const BATCH_ROWS_FIELD = '__rows';
function isBatchCommand(command: string): boolean {
	return command === 'create_records' || command === 'update_records';
}

function stageBatchToFile(reviewId: string, request: AgentRequest, instanceFolder: string, label: string, preview: string) {
	const batch = (request.params as any)?.__batch || {};
	const workspaceRoot = getWorkspaceRoot() || '';
	const fileName = `${sanitizePathComponent(String(batch.batchId || reviewId))}.${sanitizePathComponent(String(batch.table || 'records'))}.rows.json`;
	const filePath = safeJoinUnderRoot(workspaceRoot, path.basename(instanceFolder), '_agent_batches', fileName);
	captureReviewBaseline(filePath);
	eu.writeFile(filePath, preview, false, function () { });
	agentStagedCreates.set(reviewId, { reviewId, label, request, instanceFolder, files: [{ field: BATCH_ROWS_FIELD, filePath }] });
	agentCreateFilesByPath.set(filePath, reviewId);
	enqueueForReview(filePath);
	openForReview(filePath);
}

/**
 * The params a staged create or batch is replayed with: the original payload
 * with the (possibly edited) review files merged in. Null when a batch rows
 * file no longer parses, so a damaged file is never sent.
 */
function stagedReplayParams(c: StagedCreate): any | null {
	const params: any = { ...(c.request.params || {}) };
	if (isBatchCommand(c.request.command)) {
		const file = c.files.find(f => f.field === BATCH_ROWS_FIELD);
		try {
			params.rows = JSON.parse(fs.readFileSync(file?.filePath || '', 'utf8'));
		} catch {
			vscode.window.showErrorMessage(`sn-scriptsync: "${c.label}" was not synced: its rows file is not valid JSON.`);
			return null;
		}
		// Keep only the id, so the replay is validated from the edited rows.
		params.__batch = { batchId: params.__batch?.batchId };
	} else {
		const mergedFields: Record<string, any> = { ...(params.fields || {}) };
		for (const f of c.files) {
			try { mergedFields[f.field] = fs.readFileSync(f.filePath, 'utf8'); } catch { /* keep original payload value */ }
		}
		params.fields = mergedFields;
	}
	params.__review_bypass = true;
	return params;
}

/**
 * Sync one staged record batch. Its rows file stays on disk, held, until the
 * batch has run: a payload that fails validation, a review that is rejected or
 * expires, or an answer that is lost puts it straight back in Pending Saves
 * with the user's edits and the same batch id (the helper never runs one id
 * twice, so syncing it again after a lost answer only collects the outcome).
 * After a run, rows that did not succeed go back as a new batch; rows with no
 * answer are left out, because they may exist.
 */
function replayStagedBatch(c: StagedCreate) {
	if (stagedBatchesInFlight.has(c.reviewId)) return;
	const file = c.files.find(f => f.field === BATCH_ROWS_FIELD);
	if (!file) return;
	const params = stagedReplayParams(c);
	if (!params) return; // unparseable: left exactly where it is
	stagedBatchesInFlight.add(c.reviewId);
	agentStagedCreates.delete(c.reviewId);
	pendingFiles.delete(file.filePath);
	queueProvider?.removeFromQueue(file.filePath);

	const restore = (request: AgentRequest) => {
		// Discarded by the user while it was syncing: stays discarded.
		if (!agentCreateFilesByPath.has(file.filePath) || !fs.existsSync(file.filePath)) return;
		agentStagedCreates.set(c.reviewId, { ...c, request });
		agentCreateFilesByPath.set(file.filePath, c.reviewId);
		enqueueForReview(file.filePath);
	};
	const instance = path.basename(c.instanceFolder);
	void (async () => {
		let resp: AgentResponse | undefined;
		try {
			resp = await dispatchAgentCommand({
				id: `${c.reviewId}_sync`.replace(/[^a-zA-Z0-9_-]/g, '_'),
				command: c.request.command, instance, params, timestamp: Date.now(),
			}, { internal: true });
			// Wait for the helper review to settle before deciding about the file.
			for (let i = 0; i < 12 && resp.code === 'E_REVIEW_PENDING' && resp.details?.reviewId; i++) {
				resp = await dispatchAgentCommand({
					id: `${c.reviewId}_review_${i}`.replace(/[^a-zA-Z0-9_-]/g, '_'),
					command: 'get_review_result', instance,
					params: { reviewId: resp.details.reviewId, waitSeconds: 55 }, timestamp: Date.now(),
				}, { internal: true });
			}
		} catch (e: any) {
			resp = { id: c.reviewId, command: c.request.command, status: 'error', code: 'E_INTERNAL', error: e?.message || String(e), timestamp: Date.now() };
		}
		stagedBatchesInFlight.delete(c.reviewId);

		const decision = stagedBatchDecision(resp, Array.isArray(params.rows) ? params.rows : []);
		if (decision.action === 'keep') {
			// Nothing ran (or we cannot tell yet): the file and its edits stay.
			const { __review_bypass, ...kept } = params;
			restore({ ...c.request, params: kept });
			reportStagedReplay(c.label, c.request.command, resp);
			return;
		}
		const retry = decision.retryRows;
		const unknown = decision.unknown;
		if (!retry.length) {
			agentCreateFilesByPath.delete(file.filePath);
			undoReviewFile(file.filePath);
		} else {
			// The rest goes back as a new batch, so it can run once fixed.
			try { ExtensionUtils.markSelfWrite(file.filePath); fs.writeFileSync(file.filePath, JSON.stringify(retry, null, 2)); } catch { /* keep the old file */ }
			const { __batch, __review_bypass, ...rest } = params;
			restore({ ...c.request, params: { ...rest, rows: retry } });
		}
		reportStagedReplay(c.label, c.request.command, resp,
			retry.length ? `${retry.length} row${retry.length === 1 ? '' : 's'} that did not succeed ${retry.length === 1 ? 'is' : 'are'} back in Pending Saves.` : undefined,
			unknown ? `${unknown} row${unknown === 1 ? '' : 's'} had no answer and may exist: check the table before adding ${unknown === 1 ? 'it' : 'them'} again.` : undefined);
	})();
}
const stagedBatchesInFlight = new Set<string>();

/** Tell the user how a replayed staged write went. */
function reportStagedReplay(label: string, command: string, resp: AgentResponse, ...notes: Array<string | undefined>) {
	const extra = notes.filter(Boolean).join(' ');
	if (extra && resp.status === 'error') {
		vscode.window.showErrorMessage(`sn-scriptsync: ${command} for "${label}": ${resp.error} ${extra}`);
		return;
	}
	if (resp.status !== 'error') {
		const result: any = resp.result;
		if (isBatchCommand(command) && result?.counts) {
			vscode.window.showInformationMessage(`sn-scriptsync: "${label}": all ${result.counts.total} rows written.`);
		}
		debugLog(`Agent staged ${command} synced: ${label}`);
	} else if (resp.code === 'E_REVIEW_PENDING') {
		vscode.window.showInformationMessage(`sn-scriptsync: "${label}" is waiting for approval in the SN Utils helper tab.`);
	} else {
		vscode.window.showErrorMessage(`sn-scriptsync: ${command} failed for "${label}": ${resp.error}`);
	}
}

// Entry point wired into the agent runtime. Kicks off materialisation and
// immediately tells the agent the write is staged (await is ignored).
function stageAgentWrite(input: {
	label: string;
	description?: string;
	preview?: string;
	previewLanguage?: string;
	fileName?: string;
	request: AgentRequest;
	instanceFolder: string;
}) {
	const reviewId = `rev_${Date.now().toString(36)}_${(agentReviewSeq++).toString(36)}`;
	auditLog('agent_write_staged', { reviewId, command: input.request.command, label: input.label });

	if (input.request.command === 'create_artifact') {
		stageCreateToFiles(reviewId, input.request, input.instanceFolder, input.label);
	} else if (isBatchCommand(input.request.command)) {
		stageBatchToFile(reviewId, input.request, input.instanceFolder, input.label, input.preview || '[]');
	} else {
		// update_record / update_record_batch (async meta lookup, fire-and-forget)
		stageUpdateToFiles(reviewId, input.request, input.instanceFolder, input.label);
	}

	return {
		staged: true as const,
		reviewId,
		message: `Held for review in VS Code. The proposed change has been written to its local file in the workspace and added to the "Pending Saves" panel — it has NOT reached the instance. The user reviews/edits the file and approves it with "Sync Now" (or discards it). 'await' is ignored while review mode is on.`,
	};
}

// On Sync Now: replay any staged creates (merging the latest edited file content
// into the original payload so config fields survive), removing their review
// files from the queue. Remaining queued files are ordinary updates handled by
// processPendingFiles.
//
// Two phases: phase 1 is synchronous — it reads the (possibly edited) files and
// removes them from the queue *before* this function's first await, so a
// processPendingFiles() call right after this returns won't treat create files
// as lossy file-creates. Phase 2 awaits the actual create replays.
function flushStagedCreates() {
	if (agentStagedCreates.size === 0) return;
	const all = Array.from(agentStagedCreates.values());
	// Record batches keep their rows file until they have run (see replayStagedBatch).
	for (const c of all) if (isBatchCommand(c.request.command)) replayStagedBatch(c);
	const creates = all.filter(c => !isBatchCommand(c.request.command));
	for (const c of creates) {
		agentStagedCreates.delete(c.reviewId);
		for (const f of c.files) agentCreateFilesByPath.delete(f.filePath);
	}

	// Phase 1 (sync): capture content + pull files out of the queue.
	const replays = creates.map((c) => {
		const params = stagedReplayParams(c);
		for (const f of c.files) {
			pendingFiles.delete(f.filePath);
			queueProvider?.removeFromQueue(f.filePath);
			acceptReviewBaseline(f.filePath);
		}
		return { reviewId: c.reviewId, label: c.label, command: c.request.command, instanceFolder: c.instanceFolder, params };
	});

	// Phase 2 (async): replay the creates with their full payloads.
	void (async () => {
		for (const r of replays) {
			if (!r.params) continue;
			try {
				const resp = await dispatchAgentCommand({
					id: r.reviewId.replace(/[^a-zA-Z0-9_-]/g, '_'),
					command: r.command,
					instance: path.basename(r.instanceFolder),
					params: r.params,
					timestamp: Date.now(),
				}, { internal: true });
				reportStagedReplay(r.label, r.command, resp);
			} catch (e: any) {
				vscode.window.showErrorMessage(`sn-scriptsync: ${r.command} error for "${r.label}": ${e?.message || e}`);
			}
		}
	})();
}

// Snapshot a file's current on-disk state just before staging overwrites/creates
// it, so a later reject can undo exactly what we did. First snapshot wins (a field
// re-staged before it's accepted/rejected keeps its true pre-stage baseline).
function captureReviewBaseline(filePath: string) {
	const key = reviewKey(filePath);
	if (reviewBaselines.has(key)) return;
	try {
		if (fs.existsSync(filePath)) {
			reviewBaselines.set(key, { existed: true, content: fs.readFileSync(filePath, 'utf8') });
		} else {
			reviewBaselines.set(key, { existed: false, content: '' });
		}
	} catch {
		reviewBaselines.set(key, { existed: false, content: '' });
	}
	ensureReviewSourceControl();
	notifyBaselineChanged(filePath);
}

// File was approved/pushed — keep it as-is, just forget the snapshot.
function acceptReviewBaseline(filePath: string) {
	if (!reviewBaselines.delete(reviewKey(filePath))) return;
	notifyBaselineChanged(filePath);
}

// File was rejected — undo what staging wrote: restore the prior content if we
// overwrote an existing file (update), or delete the file if we created it for
// review (create), tidying a now-empty folder-record directory. No-op for files
// we never staged (ordinary user-queued files are only de-queued, never deleted).
function undoReviewFile(filePath: string) {
	const base = reviewBaselines.get(reviewKey(filePath));
	reviewBaselines.delete(reviewKey(filePath));
	if (!base) return;
	try {
		assertPathUnderRoot(filePath); // applies to both restoration and deletion
		if (base.existed) {
			ExtensionUtils.markSelfWrite(filePath);
			fs.writeFileSync(filePath, base.content);
		} else {
			if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
			try {
				const dir = nodePath.dirname(filePath);
				if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
			} catch { /* leave non-empty dirs alone */ }
		}
	} catch (e) {
		debugLog(`undoReviewFile failed for ${filePath}: ${e}`);
	}
	notifyBaselineChanged(filePath);
}

// Reject one queued file: drop it from the queue + any staged-create bookkeeping,
// and undo the materialised file(s) on disk. A staged create discards all of its
// sibling code files together. Ordinary (non-agent) queued files are only
// de-queued — their on-disk content is left untouched.
function discardReviewFile(filePath: string) {
	const reviewId = agentCreateFilesByPath.get(filePath);
	if (reviewId) {
		const c = agentStagedCreates.get(reviewId);
		agentStagedCreates.delete(reviewId);
		const files = c ? c.files.map(f => f.filePath) : [filePath];
		for (const fp of files) {
			agentCreateFilesByPath.delete(fp);
			pendingFiles.delete(fp);
			queueProvider?.removeFromQueue(fp);
			undoReviewFile(fp);
		}
		return;
	}
	pendingFiles.delete(filePath);
	heldSaves.delete(filePath);
	queueProvider?.removeFromQueue(filePath);
	undoReviewFile(filePath);
}

// Pending files only the user may push: saves made without Save & Sync, and
// staged agent review files. The queue timer and sync_now skip them.
function isHeldPendingFile(filePath: string): boolean {
	return heldSaves.has(filePath)
		|| agentCreateFilesByPath.has(filePath)
		|| reviewBaselines.has(reviewKey(filePath));
}

function showPendingReason(filePath: string, newerChanges = false) {
	const review = reviewWritesEnabled() || agentCreateFilesByPath.has(filePath) || reviewBaselines.has(reviewKey(filePath));
	const heldReason = review ? 'Review before sync is enabled.'
		: heldSaves.has(filePath) ? 'This file was saved locally without Save & Sync and needs a manual sync.' : undefined;
	queueProvider?.setPendingStatus(filePath, heldReason, newerChanges);
}

// File watchers and editor save events can arrive after the matching saveResult.
// Ignore only identical, recently confirmed content; a new revision or a staged
// review must still be handled normally. Explicit Save & Sync always runs.
function isDuplicateConfirmedSave(filePath: string): boolean {
	if (agentCreateFilesByPath.has(filePath) || reviewBaselines.has(reviewKey(filePath))) return false;
	try {
		if (!syncTracker.isRecentlyConfirmed(filePath, fs.readFileSync(filePath, 'utf8'))) return false;
		auditLog('file_event_ignored', { filePath, reason: 'recently_confirmed_content' });
		return true;
	} catch {
		syncTracker.forgetConfirmation(filePath);
		return false;
	}
}

function clearStagedCreates() {
	agentStagedCreates.clear();
	agentCreateFilesByPath.clear();
}

// Approve + push a single staged create (per-file ✓ on a create review file):
// replay its full create_artifact payload with the latest edited file content.
function replayStagedCreate(reviewId: string) {
	const c = agentStagedCreates.get(reviewId);
	if (!c) return;
	if (isBatchCommand(c.request.command)) { replayStagedBatch(c); return; }
	agentStagedCreates.delete(reviewId);
	const params = stagedReplayParams(c);
	for (const f of c.files) {
		pendingFiles.delete(f.filePath);
		queueProvider?.removeFromQueue(f.filePath);
		agentCreateFilesByPath.delete(f.filePath);
		acceptReviewBaseline(f.filePath);
	}
	if (!params) return;
	void (async () => {
		try {
			const resp = await dispatchAgentCommand({
				id: c.reviewId.replace(/[^a-zA-Z0-9_-]/g, '_'),
				command: c.request.command,
				instance: path.basename(c.instanceFolder),
				params,
				timestamp: Date.now(),
			}, { internal: true });
			reportStagedReplay(c.label, c.request.command, resp);
		} catch (e: any) {
			vscode.window.showErrorMessage(`sn-scriptsync: ${c.request.command} error for "${c.label}": ${e?.message || e}`);
		}
	})();
}

// Approve + push one queued file (the per-file ✓ button). For an ordinary update
// file this pushes it via the normal save path; for a staged-create review file
// it replays the full create_artifact payload instead.
function syncQueuedFile(filePath: string) {
	const reviewId = agentCreateFilesByPath.get(filePath);
	if (reviewId) {
		replayStagedCreate(reviewId);
		return;
	}
	// With a confirming helper the file stays, shown as syncing, until the
	// instance answers (or follows an earlier unanswered save of the same file).
	if (pushQueuedFile(filePath, 'queue_sync') || syncTracker.isInFlight(filePath)) return;
	// Older helper: no answer will come, so the file leaves the queue now.
	pendingFiles.delete(filePath);
	heldSaves.delete(filePath);
	queueProvider?.removeFromQueue(filePath);
	acceptReviewBaseline(filePath);
	if (pendingFiles.size === 0 && globalDebounceTimer) {
		clearTimeout(globalDebounceTimer);
		globalDebounceTimer = undefined;
	}
}

// --- Confirmed saves ---------------------------------------------------------
// Every editor save carries a syncId and the helper tab (SN Utils with the
// saveAck capability) answers it with a saveResult. Until then the file stays
// in Pending Saves as syncing (src/syncTracker.ts). An older helper never
// answers; with one, files leave the queue when they are sent, as before, and
// the user is told once that confirmation needs an updated SN Utils.
const SAVE_CONFIRM_TIMEOUT_MS = 30_000;
const syncTracker = new SyncTracker();
const saveConfirmTimers = new Map<string, NodeJS.Timeout>();
// Files the user pushed again (Save & Sync, per-file check) while an earlier
// revision was still unanswered; pushed as soon as that answer arrives.
const deferredPushes = new Set<string>();
let legacyHelperSaveNoticeShown = false;

function helperConfirmsSaves(): boolean {
	return Number(connectedHelperInfo?.capabilities?.saveAck) >= 1;
}

function saveTargetOf(scriptObj: any): SyncTarget {
	const fields: string[] = scriptObj.fields && typeof scriptObj.fields === 'object'
		? Object.keys(scriptObj.fields)
		: String(scriptObj.fieldName || '').split(',').map((f: string) => f.trim()).filter(Boolean);
	return {
		instance: String(scriptObj.instance?.url || scriptObj.instance?.name || ''),
		table: String(scriptObj.tableName || ''),
		sysId: String(scriptObj.sys_id || ''),
		fields,
	};
}

/**
 * Register a save that is about to go out and mark its files as syncing.
 * Returns false with an older helper (no answer will come); the caller then
 * keeps the old behaviour and removes the files when they are sent.
 */
function trackSave(scriptObj: any, files: SubmittedFile[], runId: string): boolean {
	if (!helperConfirmsSaves()) {
		if (!legacyHelperSaveNoticeShown) {
			legacyHelperSaveNoticeShown = true;
			vscode.window.showInformationMessage('This SN Utils version does not confirm saves, so files leave Pending Saves as soon as they are sent. Update SN Utils to keep each file there until the instance confirms it.');
		}
		return false;
	}
	const syncId = syncTracker.newSyncId();
	scriptObj.syncId = syncId;
	syncTracker.submit(syncId, saveTargetOf(scriptObj), files);
	for (const file of files) {
		if (!pendingFiles.has(file.filePath)) {
			pendingFiles.add(file.filePath);
			queueProvider?.addToQueue(file.filePath);
		}
		queueProvider?.setFileStatus(file.filePath, 'syncing');
	}
	const timer = setTimeout(() => abandonSave(syncId, `no answer from the helper tab within ${SAVE_CONFIRM_TIMEOUT_MS / 1000} seconds`), SAVE_CONFIRM_TIMEOUT_MS);
	timer.unref?.();
	saveConfirmTimers.set(syncId, timer);
	auditLog('save_tracked', { syncId, files: files.map(f => f.filePath), tableName: scriptObj.tableName, sys_id: scriptObj.sys_id }, runId);
	return true;
}

function clearSaveTimer(syncId: string) {
	const timer = saveConfirmTimers.get(syncId);
	if (timer) clearTimeout(timer);
	saveConfirmTimers.delete(syncId);
}

function describeSaveError(msg: any): string {
	const raw: string = typeof msg?.error === 'string' ? msg.error : String(msg?.error?.detail || msg?.error?.message || '');
	const code = typeof msg?.code === 'string' && msg.code ? msg.code : inferCodeFromMessage(raw);
	switch (code) {
		case 'E_ACL':
			return 'ACL Error, try changing scope in the browser.';
		case 'E_TOKEN_EXPIRED':
			return 'Could not sync file, no valid token. Try typing the slashcommand /token in a active browser session and retry.';
		default:
			return raw || 'the instance did not accept the save.';
	}
}

// The helper tab answered a save. Confirmed files leave the queue; a file that
// changed since it was sent stays pending with its newer change; failed files
// stay, held, with the reason. Answers for unknown or already answered saves
// change nothing.
function handleSaveResult(msg: any) {
	const syncId = typeof msg?.syncId === 'string' ? msg.syncId : '';
	const ok = msg?.ok === true;
	clearSaveTimer(syncId);
	const result = syncTracker.resolve(syncId, ok, filePath => {
		try { return fs.readFileSync(filePath, 'utf8'); } catch { return undefined; }
	});
	if (!result) {
		auditLog('save_result_ignored', { syncId, ok, reason: 'unknown_or_answered' });
		return;
	}
	const detail = ok ? '' : describeSaveError(msg);
	auditLog('save_result', { syncId, ok, detail: detail || null, files: result.files.map(f => `${f.outcome}:${f.filePath}`) });
	for (const file of result.files) {
		if (file.outcome === 'confirmed') {
			pendingFiles.delete(file.filePath);
			heldSaves.delete(file.filePath);
			acceptReviewBaseline(file.filePath);
			queueProvider?.removeFromQueue(file.filePath);
		} else if (file.outcome === 'superseded') {
			// The instance now holds what was sent; a review file diffs and
			// restores against that, not against the value from before the save.
			rebaseReviewBaseline(file.filePath, file.submittedContent);
			showPendingReason(file.filePath, true);
		} else {
			heldSaves.add(file.filePath);
			queueProvider?.setFileStatus(file.filePath, 'failed', detail);
		}
	}
	if (!ok) {
		relayErrorToAgent(detail, msg);
		pauseAutoSyncQuietly();
		const names = result.files.map(f => path.basename(f.filePath)).join(', ');
		vscode.window.showErrorMessage(`Sync failed for ${names}: ${detail} The file stays in Pending Saves.`, 'Retry').then(choice => {
			if (choice === 'Retry') result.files.forEach(f => syncQueuedFile(f.filePath));
		});
	}
	settleAfterSave(result.files.map(f => f.filePath));
}

// No answer will come for this save (timeout): keep its files, held, and say
// why. Syncing again sends the current content.
function abandonSave(syncId: string, reason: string) {
	clearSaveTimer(syncId);
	const save = syncTracker.expire(syncId);
	if (save) reportUnconfirmed([save], reason);
}

// No answer will come for any save (helper disconnected, bridge stopped).
function abandonInFlightSaves(reason: string) {
	const saves = syncTracker.drain();
	for (const save of saves) clearSaveTimer(save.syncId);
	if (saves.length) reportUnconfirmed(saves, reason);
}

function reportUnconfirmed(saves: InFlightSave[], reason: string) {
	const files: string[] = [];
	for (const save of saves) {
		for (const file of save.files) {
			if (!pendingFiles.has(file.filePath)) continue;
			heldSaves.add(file.filePath);
			queueProvider?.setFileStatus(file.filePath, 'unconfirmed', reason);
			files.push(file.filePath);
		}
	}
	auditLog('save_unconfirmed', { reason, files });
	if (!files.length) return;
	const names = files.map(f => path.basename(f)).join(', ');
	vscode.window.showWarningMessage(`Not confirmed: ${names} (${reason}). The file stays in Pending Saves; check the helper tab log and sync it again.`);
	settleAfterSave(files);
}

// Pause the auto-sync timer after a failure, as the error path always did,
// without a second message. A monitor-only queue has nothing to pause.
function pauseAutoSyncQuietly() {
	if (globalDebounceTimer) {
		clearTimeout(globalDebounceTimer);
		globalDebounceTimer = undefined;
	}
	if (queueProvider && !queueProvider.isPaused && queueProvider.togglePause()) {
		vscode.commands.executeCommand('setContext', 'sn-scriptsync.queuePaused', true);
	}
}

// After an answer (or none): push what the user asked for in the meantime,
// then either empty the view or re-arm the auto-sync timer for what is left.
function settleAfterSave(files: string[]) {
	for (const filePath of files) {
		if (!deferredPushes.has(filePath)) continue;
		deferredPushes.delete(filePath);
		if (!pendingFiles.has(filePath)) continue;
		if (helperConnection.connected) pushQueuedFile(filePath, 'save_command');
		else heldSaves.add(filePath);
	}
	if (pendingFiles.size === 0) {
		queueProvider?.clearQueue();
		if (globalDebounceTimer) {
			clearTimeout(globalDebounceTimer);
			globalDebounceTimer = undefined;
		}
		vscode.commands.executeCommand('setContext', 'sn-scriptsync.queuePaused', false);
		return;
	}
	rearmAutoSync();
}

// Files that waited behind a busy destination get their timer back once the
// earlier save is answered.
function rearmAutoSync() {
	if (globalDebounceTimer || !queueProvider || queueProvider.isPaused) return;
	const settings = vscode.workspace.getConfiguration('sn-scriptsync');
	const debounceSeconds = (settings.get('externalChanges.syncDelay') as number) ?? 0;
	const monitorFileChanges = (settings.get('externalChanges.monitorFileChanges') as boolean) ?? true;
	if (!monitorFileChanges || debounceSeconds <= 0 || reviewWritesEnabled()) return;
	const waiting = filesForSync(pendingFiles, 'queue_auto_sync', isHeldPendingFile).filter(f => !syncTracker.isInFlight(f));
	if (!waiting.length) return;
	const delay = debounceSeconds * 1000;
	globalDebounceTimer = setTimeout(() => processPendingFiles('queue_auto_sync'), delay);
	queueProvider.updateQueue(pendingFiles, delay);
}

// Push one queued file now. With a confirming helper it stays in the queue,
// shown as syncing, until the instance answers; a file whose earlier save is
// still unanswered follows right after that answer. Returns true when the save
// went out tracked.
function pushQueuedFile(filePath: string, intent: SyncIntent): boolean {
	if (syncTracker.isInFlight(filePath)) {
		deferredPushes.add(filePath);
		auditLog('save_deferred', { filePath, reason: 'earlier_save_in_flight' });
		return false;
	}
	saveFieldsToServiceNow(filePath, true, intent);
	return syncTracker.isInFlight(filePath);
}

// The instance holds `content` now. A review file keeps its diff and undo
// against that; a plain queued file has no baseline and gets none.
function rebaseReviewBaseline(filePath: string, content: string) {
	const key = reviewKey(filePath);
	if (!reviewBaselines.has(key)) return;
	reviewBaselines.set(key, { existed: true, content });
	notifyBaselineChanged(filePath);
}

// Pending artifact creations (waiting for name check)
const pendingCreations: Map<string, any> = new Map();
const NON_SYNC_FOLDER_NAMES = new Set(['.vscode', '.cursor', '.git', 'node_modules', 'profiles', 'profile']);

// Process all pending files - extracted for reuse by Sync Now
function processPendingFiles(intent: SyncIntent) {
	const runId = buildRunId();
	// The timer and agents push only what is not held; Sync Now pushes all.
	// A file still waiting for the helper's answer is never sent twice.
	const files = filesForSync(pendingFiles, intent, isHeldPendingFile).filter(file => !syncTracker.isInFlight(file));
	auditLog('pending_processing_started', { pendingCount: pendingFiles.size, syncCount: files.length, intent }, runId);
	// Group files by record (same instance/scope/table/sys_id)
	const recordGroups = new Map<string, { scriptObj: any, fields: Map<string, string>, files: SubmittedFile[] }>();
	// Files sent without a confirmation to wait for; they leave the queue now.
	const sentUntracked: string[] = [];
	
	files.forEach(file => {
		const scriptObj = eu.fileNameToObject(file);
		if (scriptObj === true || !scriptObj?.sys_id) {
			// Can't group, save individually
			auditLog('pending_file_individual_dispatch', { filePath: file, reason: 'invalid_or_missing_sys_id' }, runId);
			saveFieldsToServiceNow(file, true, intent);
			sentUntracked.push(file);
			return;
		}
		
		// Create unique key for this record
		const recordKey = `${scriptObj.instance?.name}|${scriptObj.scopeName}|${scriptObj.tableName}|${scriptObj.sys_id}`;
		
		if (!recordGroups.has(recordKey)) {
			recordGroups.set(recordKey, { 
				scriptObj: { ...scriptObj, fields: {} }, 
				fields: new Map(),
				files: []
			});
		}
		
		const group = recordGroups.get(recordKey)!;
		group.scriptObj.syncIntent = intent;
		group.fields.set(scriptObj.fieldName, scriptObj.content);
		group.files.push({ filePath: file, content: String(scriptObj.content ?? '') });
	});
	
	// Process each record group
	recordGroups.forEach((group, key) => {
		if (group.fields.size === 1) {
			// Single field - use existing flow
			const [fieldName, content] = group.fields.entries().next().value;
			group.scriptObj.fieldName = fieldName;
			group.scriptObj.content = content;
			delete group.scriptObj.fields;
			auditLog('pending_group_dispatch', {
				recordKey: key,
				mode: 'single_field',
				tableName: group.scriptObj.tableName,
				sys_id: group.scriptObj.sys_id
			}, runId);
		} else {
			// Multiple fields - combine into single request
			group.scriptObj.fields = Object.fromEntries(group.fields);
			group.scriptObj.fieldName = Array.from(group.fields.keys()).join(', ');
			group.scriptObj.content = ''; // Not used for multi-field
			auditLog('pending_group_dispatch', {
				recordKey: key,
				mode: 'multi_field',
				fieldCount: group.fields.size,
				tableName: group.scriptObj.tableName,
				sys_id: group.scriptObj.sys_id
			}, runId);
		}
		// An earlier save to the same record fields is still unanswered: this
		// one waits in the queue and gets its timer back after that answer.
		if (syncTracker.destinationBusy(saveTargetOf(group.scriptObj))) {
			auditLog('pending_group_deferred', { recordKey: key, reason: 'destination_in_flight' }, runId);
			return;
		}
		// Without a helper tab nothing is sent; the files stay pending.
		if (!helperConnection.connected) {
			sendToServiceNow(group.scriptObj);
			return;
		}
		const tracked = trackSave(group.scriptObj, group.files, runId);
		sendToServiceNow(group.scriptObj);
		if (!tracked) sentUntracked.push(...group.files.map(f => f.filePath));
	});
	
	// Files sent to an older helper (or creates) were just pushed with nothing
	// to wait for: forget their staging snapshots so a later Clear All /
	// re-stage never tries to "undo" an already-synced file, and drop them.
	sentUntracked.forEach(file => {
		acceptReviewBaseline(file);
		pendingFiles.delete(file);
		heldSaves.delete(file);
	});
	if (pendingFiles.size === 0) {
		queueProvider?.clearQueue();
	} else {
		queueProvider?.updateQueue(pendingFiles, 0);
	}
	vscode.commands.executeCommand('setContext', 'sn-scriptsync.queuePaused', false);
	
	if (globalDebounceTimer) {
		clearTimeout(globalDebounceTimer);
		globalDebounceTimer = undefined;
	}
}

// Debug logging - only logs when server is running and debugLogging is enabled
function debugLog(message: string) {
	if (!serverRunning) return;
	
	try {
		const settings = vscode.workspace.getConfiguration('sn-scriptsync');
		const enabled = settings.get('debugLogging') as boolean;
		if (!enabled) return;

		const logPath = path.join(getWorkspaceRoot() || '', 'debug.log');
		const timestamp = new Date().toISOString();
		const logLine = `[${timestamp}] ${message}\n`;
		fs.appendFileSync(logPath, logLine);
	} catch (e) {
		// Silently ignore if we can't write to debug.log (e.g., read-only file system)
	}
}

function buildRunId(): string {
	return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function sanitizeAuditData(value: any): any {
	if (Array.isArray(value)) {
		return value.map(item => sanitizeAuditData(item));
	}
	if (value && typeof value === 'object') {
		const sanitized: Record<string, any> = {};
		Object.entries(value).forEach(([key, val]) => {
			const k = key.toLowerCase();
			if (k.includes('token') || k.includes('password') || k.includes('authorization') || k === 'g_ck' || k === 'content') {
				sanitized[key] = '[redacted]';
			} else {
				sanitized[key] = sanitizeAuditData(val);
			}
		});
		return sanitized;
	}
	return value;
}

function auditLog(event: string, data: Record<string, any> = {}, runId?: string) {
	if (!serverRunning) return;
	try {
		const settings = vscode.workspace.getConfiguration('sn-scriptsync');
		const enabled = settings.get('debugLogging') as boolean;
		if (!enabled) return;

		const logPath = path.join(getWorkspaceRoot() || '', 'audit.log');
		const payload = {
			timestamp: new Date().toISOString(),
			event,
			runId: runId || buildRunId(),
			data: sanitizeAuditData(data)
		};
		fs.appendFileSync(logPath, `${JSON.stringify(payload)}\n`);
	} catch (_) {
		// Silently ignore logging failures.
	}
}

// A frame that isn't valid JSON used to be swallowed by the message handler's
// catch-all, so a broken sender looked exactly like a no-op. Surface it instead
// — once per session, since a misbehaving sender tends to repeat. The raw frame
// is deliberately not logged: it carries g_ck and record content.
let malformedFrameReported = false;
function reportMalformedFrame(raw: any, err: any) {
	const bytes = typeof raw?.length === 'number' ? raw.length : String(raw).length;
	const reason = err instanceof SyntaxError ? 'invalid JSON syntax' : 'message parse failure';
	console.error(`[sn-scriptsync] discarded malformed WebSocket frame (${bytes} bytes): ${reason}`);
	debugLog(`Discarded malformed WebSocket frame (${bytes} bytes): ${reason}`);
	auditLog('malformed_frame', { bytes, reason });

	if (malformedFrameReported) return;
	malformedFrameReported = true;
	vscode.window.showErrorMessage('sn-scriptsync ignored a message that is not valid JSON. Enable debug logging for diagnostic metadata.');
}

function nowSdkDeployDeps(): NowSdkDeployDeps {
	return {
		isRunning: () => serverRunning,
		onConnectionChanged: nowSdkConnectionChanged.event,
		listInstances: () => {
			const root = getWorkspaceRoot();
			if (!root) return [];
			let names: string[] = [];
			try {
				names = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
			} catch {
				return [];
			}
			return names
				.filter((name) => isValidInstanceRoot(path.join(root, name)))
				.map((name) => ({ name, url: eu.getInstanceSettings(name)?.url }))
				.filter((i) => typeof i.url === 'string' && i.url.length > 0)
				.sort((a, b) => a.name.localeCompare(b.name));
		},
		getInstanceSettings: (name) => eu.getInstanceSettings(name),
		helperCapabilities: () => (connectedHelperInfo ? connectedHelperInfo.capabilities || {} : null),
		helperProFeatures: () => (connectedHelperInfo?.licenseResolved ? connectedHelperInfo.proFeatures === true : undefined),
		sendToHelper: (payload) => broadcastToHelperTab(payload),
		waitForHelper: (id, timeoutMs, instanceName) => pendingRegistry.register<any>({
			id,
			command: 'deploy_app',
			instanceFolder: path.join(getWorkspaceRoot() || '', instanceName),
			timeoutMs,
		}),
	};
}

function getInstanceRootForPath(filePath: string): string | undefined {
	const workspaceRoot = getWorkspaceRoot() || '';
	if (!workspaceRoot || !filePath.startsWith(workspaceRoot)) {
		return undefined;
	}
	const relativePath = filePath.replace(workspaceRoot, '').replace(/^[\\/]/, '');
	const parts = relativePath.split(path.sep).filter(Boolean);
	if (!parts.length) {
		return undefined;
	}
	return path.join(workspaceRoot, parts[0]);
}

function isValidInstanceSettingsObject(settings: any, expectedName?: string): boolean {
	if (!settings || typeof settings !== 'object') return false;
	if (typeof settings.name !== 'string' || !settings.name.trim()) return false;
	if (expectedName && settings.name !== expectedName) return false;
	if (typeof settings.url !== 'string' || !settings.url.trim()) return false;
	try {
		const parsedUrl = new URL(settings.url);
		if (!parsedUrl.hostname || !parsedUrl.protocol.startsWith('http')) return false;
	} catch {
		return false;
	}
	return true;
}

function isValidInstanceRoot(instanceFolder: string): boolean {
	const workspaceRoot = getWorkspaceRoot() || '';
	if (!workspaceRoot || !instanceFolder || !instanceFolder.startsWith(workspaceRoot)) {
		return false;
	}
	const folderName = path.basename(instanceFolder);
	if (!folderName || NON_SYNC_FOLDER_NAMES.has(folderName.toLowerCase())) {
		return false;
	}
	const settingsPath = path.join(instanceFolder, '_settings.json');
	const oldSettingsPath = path.join(instanceFolder, 'settings.json');
	const candidatePath = fs.existsSync(settingsPath) ? settingsPath : oldSettingsPath;
	if (!candidatePath || !fs.existsSync(candidatePath)) {
		return false;
	}
	try {
		const settings = JSON.parse(fs.readFileSync(candidatePath, 'utf8'));
		return isValidInstanceSettingsObject(settings, folderName);
	} catch {
		return false;
	}
}

function canCreateArtifactFromFile(filePath: string, scriptObj: any): { ok: boolean; reason?: string } {
	const instanceRoot = getInstanceRootForPath(filePath);
	if (!instanceRoot || !isValidInstanceRoot(instanceRoot)) {
		return { ok: false, reason: 'invalid_instance_root' };
	}
	if (!scriptObj || !scriptObj.tableName || !scriptObj.fieldName || !scriptObj.name || !scriptObj.scopeName) {
		return { ok: false, reason: 'missing_required_fields' };
	}
	if (!isValidInstanceSettingsObject(scriptObj.instance, path.basename(instanceRoot))) {
		return { ok: false, reason: 'invalid_instance_settings' };
	}
	if (scriptObj.fieldName.startsWith('_') || scriptObj.tableName === 'background') {
		return { ok: false, reason: 'blocked_table_or_field' };
	}
	const baseName = path.basename(filePath);
	const validFilePattern = /^[^.]+\.[^.]+\.[^.]+$/;
	if (!validFilePattern.test(baseName)) {
		return { ok: false, reason: 'invalid_filename_pattern' };
	}
	const mapPath = path.join(path.dirname(filePath), '_map.json');
	if (!fs.existsSync(mapPath)) {
		return { ok: false, reason: 'missing_map_file' };
	}
	return { ok: true };
}

function isCreateArtifactsEnabled(instanceUrl?: string): boolean {
	if (instanceUrl) {
		try {
			const origin = new URL(instanceUrl).origin.toLowerCase();
			const gates = helperInstanceGates.get(origin);
			if (gates) {
				// Helper-published gates are authoritative: only an explicit grant passes.
				return gates.createArtifacts === 'auto' || gates.createArtifacts === 'approve';
			}
		} catch {}
	}
	// Legacy helper: same VS Code setting and default as v4.7.9.
	const settings = vscode.workspace.getConfiguration('sn-scriptsync');
	return (settings.get('createArtifacts.enabled') as boolean) ?? true;
}

function enqueuePendingFile(
	filePath: string,
	reason: string,
	runId: string,
	debounceSeconds: number,
	debounceDelay: number
) {
	pendingFiles.add(filePath);
	showPendingReason(filePath);
	auditLog('queue_decision', { filePath, queued: true, reason }, runId);

	// While review mode is on, nothing the watcher sees may auto-push: staged agent
	// writes AND files an agent edited directly on disk must wait for the user's
	// explicit approval in VS Code, even when auto-sync (syncDelay) is otherwise on.
	// (The user's own in-editor saves still go through onDidSaveTextDocument.)
	const holdForReview = reviewWritesEnabled() || isHeldPendingFile(filePath);

	// Monitor-only: update queue/badge but don't schedule auto sync.
	if (debounceSeconds <= 0 || holdForReview) {
		queueProvider.updateQueue(pendingFiles, 0, !!globalDebounceTimer || queueProvider.isPaused);
		auditLog('queue_monitor_only', { filePath, pendingCount: pendingFiles.size, reviewHold: holdForReview }, runId);
		return;
	}

	// If paused, do not schedule auto-sync; just refresh UI.
	if (queueProvider?.isPaused) {
		queueProvider.updateQueue(pendingFiles, debounceDelay);
		auditLog('queue_paused', { filePath, pendingCount: pendingFiles.size }, runId);
		return;
	}

	// Reset global timer
	if (globalDebounceTimer) {
		clearTimeout(globalDebounceTimer);
	}

	globalDebounceTimer = setTimeout(() => {
		auditLog('queue_debounce_elapsed', { pendingCount: pendingFiles.size, debounceDelayMs: debounceDelay }, runId);
		processPendingFiles('queue_auto_sync');
	}, debounceDelay);

	// Update UI
	queueProvider.updateQueue(pendingFiles, debounceDelay);
}

// ---------------------------------------------------------------------------
// Agent API bridge: thin helpers that forward WebSocket responses from the
// SN Utils helper tab into the agent module's pendingRegistry. The heavy
// lifting lives in src/agent/ so this file stays focused on VS Code wiring.
// ---------------------------------------------------------------------------

function resolvePending(agentRequestId: string, value: any): boolean {
	return pendingRegistry.resolve(agentRequestId, value);
}

function rejectPending(agentRequestId: string, code: any, message: string): boolean {
	return pendingRegistry.reject(agentRequestId, code, message);
}

// Legacy WS response handlers. They forward straight into the registry so
// the waiting command handler resumes with the browser payload.
function handleAgentParentOptionsResponse(responseJson: any) {
	if (responseJson?.agentRequestId) resolvePending(responseJson.agentRequestId, responseJson);
}
function handleAgentQueryRecordsResponse(responseJson: any) {
	if (responseJson?.agentRequestId) resolvePending(responseJson.agentRequestId, responseJson);
}
function handleAgentCodeSearchResponse(responseJson: any) {
	if (responseJson?.agentRequestId) resolvePending(responseJson.agentRequestId, responseJson);
}
function handleActivateTabResponse(responseJson: any) {
	if (responseJson?.agentRequestId && resolvePending(responseJson.agentRequestId, responseJson)) return;
	debugLog(`activateTabResponse (non-agent): ${responseJson?.url || responseJson?.error}`);
}
function handleRunSlashCommandResponse(responseJson: any) {
	if (responseJson?.agentRequestId && resolvePending(responseJson.agentRequestId, responseJson)) return;
	debugLog(`runSlashCommandResponse (non-agent): ${responseJson?.command || responseJson?.error}`);
}
function handleSwitchContextResponse(responseJson: any) {
	if (responseJson?.agentRequestId && resolvePending(responseJson.agentRequestId, responseJson)) return;
	debugLog(`switchContextResponse (non-agent): ${responseJson?.switchType || responseJson?.error}`);
}
function handleUploadAttachmentResponse(responseJson: any) {
	if (responseJson?.agentRequestId && resolvePending(responseJson.agentRequestId, responseJson)) return;
	if (responseJson?.success) {
		vscode.window.showInformationMessage(`Attachment uploaded: ${responseJson.fileName}`);
	} else {
		vscode.window.showErrorMessage(`Attachment upload failed: ${responseJson?.error}`);
	}
}

// Screenshot from the browser: when it's tied to an Agent API request let
// the command handler (see src/agent/commands/browser.ts) save it. Otherwise
// this is a manual `Take Screenshot` command and we save it here for UX.
function handleScreenshotResponse(responseJson: any) {
	if (responseJson?.agentRequestId && resolvePending(responseJson.agentRequestId, responseJson)) return;

	if (responseJson?.error) {
		vscode.window.showErrorMessage(`Screenshot failed: ${responseJson.error}`);
		return;
	}
	if (!responseJson?.imageData) {
		vscode.window.showErrorMessage('Screenshot failed: No image data received');
		return;
	}
	try {
		const workspacePath = getWorkspaceRoot();
		if (!workspacePath) throw new Error('No workspace folder open');
		const screenshotsFolder = path.join(workspacePath, 'screenshots');
		if (!fs.existsSync(screenshotsFolder)) fs.mkdirSync(screenshotsFolder, { recursive: true });
		const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
		const fileName = responseJson.fileName || `screenshot_${timestamp}.png`;
		const filePath = path.join(screenshotsFolder, fileName);
		assertPathUnderRoot(filePath); // instance-supplied fileName must not escape the sync root
		const buf = Buffer.from(responseJson.imageData, 'base64');
		fs.writeFileSync(filePath, new Uint8Array(buf));
		debugLog(`Screenshot saved to ${filePath}`);
		vscode.window.showInformationMessage(`Screenshot saved: ${fileName}`, 'Open File', 'Open Folder').then(selection => {
			if (selection === 'Open File') vscode.commands.executeCommand('vscode.open', vscode.Uri.file(filePath));
			else if (selection === 'Open Folder') vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(filePath));
		});
	} catch (e: any) {
		vscode.window.showErrorMessage(`Failed to save screenshot: ${e?.message || e}`);
		debugLog(`Screenshot save error: ${e}`);
	}
}

// Write _last_error.json for the instance folder the error came from so
// `get_last_error` works, and fail any pending HTTP/file requests pointing at
// that folder. Errors from helper builds that do not tag the instance (no
// `errorInstance` on the message) fall back to every instance folder.
function relayErrorToAgent(errorMessage: string, rawError?: any) {
	try {
		const workspaceRoot = getWorkspaceRoot() || '';
		if (!workspaceRoot) return;
		const errorInstance = readErrorInstance(rawError);
		const folders = fs.readdirSync(workspaceRoot, { withFileTypes: true })
			.filter(d => d.isDirectory() && !d.name.startsWith('.'));
		for (const folder of folders) {
			const settingsPath = path.join(workspaceRoot, folder.name, '_settings.json');
			const oldSettingsPath = path.join(workspaceRoot, folder.name, 'settings.json');
			const presentSettingsPath = fs.existsSync(settingsPath) ? settingsPath : (fs.existsSync(oldSettingsPath) ? oldSettingsPath : null);
			if (!presentSettingsPath) continue;
			if (errorInstance) {
				let settingsUrl: string | undefined;
				try { settingsUrl = JSON.parse(fs.readFileSync(presentSettingsPath, 'utf8'))?.url; } catch { settingsUrl = undefined; }
				if (!instanceFolderMatchesError(folder.name, settingsUrl, errorInstance)) continue;
			}

			const errorPath = path.join(workspaceRoot, folder.name, '_last_error.json');
			fs.writeFileSync(errorPath, JSON.stringify({
				timestamp: Date.now(),
				time: new Date().toISOString(),
				error: errorMessage,
				details: rawError?.error || null,
				instance: errorInstance ? { name: errorInstance.name || folder.name, url: errorInstance.url || null } : null,
			}, null, 2));
			debugLog(`Agent API: Error relayed to ${folder.name}/_last_error.json`);

			const instanceFolder = path.join(workspaceRoot, folder.name);
			const code = inferCodeFromMessage(errorMessage);
			pendingRegistry.rejectForInstance(instanceFolder, code, errorMessage);
		}
	} catch (e) {
		console.log(`[sn-scriptsync] Error relaying to agent: ${e}`);
	}
}

// Pause queue on sync error
function pauseQueueOnError(errorMessage: string) {
	if (queueProvider && pendingFiles.size > 0) {
		queueProvider.togglePause();
		vscode.commands.executeCommand('setContext', 'sn-scriptsync.queuePaused', true);
		
		if (globalDebounceTimer) {
			clearTimeout(globalDebounceTimer);
			globalDebounceTimer = undefined;
		}
		
		vscode.window.showErrorMessage(`Sync failed: ${errorMessage}. Queue paused.`, 'Resume').then(selection => {
			if (selection === 'Resume') {
				vscode.commands.executeCommand('extension.resumeQueue');
			}
		});
	}
}

function setupWatcher() {
	if (watcher) {
		watcher.dispose();
		watcher = undefined;
	}
	const settings = vscode.workspace.getConfiguration('sn-scriptsync');
	const debounceSeconds = (settings.get('externalChanges.syncDelay') as number) ?? 0;
	const monitorFileChanges = (settings.get('externalChanges.monitorFileChanges') as boolean) ?? true;
	const autoSyncEnabled = monitorFileChanges && debounceSeconds > 0;
	vscode.commands.executeCommand('setContext', 'sn-scriptsync.queueAutoSyncEnabled', autoSyncEnabled);

	// The file-based Agent API transport is wired separately in activate();
	// this watcher only cares about queueing external code changes.
	if (!monitorFileChanges) {
		return;
	}

	const DEBOUNCE_DELAY = debounceSeconds > 0 ? debounceSeconds * 1000 : 0;

		watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(getWorkspaceRoot() || '', "**/*"));

		watcher.onDidChange(uri => {
			const runId = buildRunId();
			const fileName = path.basename(uri.fsPath);
			auditLog('watcher_event_received', { filePath: uri.fsPath, fileName }, runId);

			// Ignore debug.log to prevent infinite loop
			if (fileName === 'debug.log' || fileName === 'audit.log') {
				auditLog('watcher_event_ignored', { reason: 'internal_log_file', filePath: uri.fsPath }, runId);
				return;
			}

			// The file-based Agent API transport owns everything under /agent/.
			if (uri.fsPath.includes(`${path.sep}agent${path.sep}`)) {
				auditLog('watcher_event_ignored', { reason: 'agent_folder', filePath: uri.fsPath }, runId);
				return;
			}
			
			// Ignore system/hidden files
			const ignoredFiles = ['.DS_Store', '.gitignore', '.git', 'Thumbs.db', '.env', '.vscode'];
			if (fileName.startsWith('.') || fileName.startsWith('_') || ignoredFiles.includes(fileName)) {
				auditLog('watcher_event_ignored', { reason: 'hidden_or_system_file', filePath: uri.fsPath }, runId);
				return;
			}

			// Only queue files in instance folders (folders containing _settings.json)
			// Path structure: workspace/instance/table/file.js (minimum 3 levels)
			const relativePath = uri.fsPath.replace(getWorkspaceRoot() || '', '');
			const pathParts = relativePath.split(path.sep).filter(p => p);
			
			// Must be at least: instance/table/file (3 parts minimum)
			// Files directly in instance folder should be ignored
			if (pathParts.length < 3) {
				auditLog('watcher_event_ignored', { reason: 'outside_table_folder', filePath: uri.fsPath }, runId);
				return; // Not in a table folder
			}
			
			const instanceFolder = path.join(getWorkspaceRoot() || '', pathParts[0]);
			if (!isValidInstanceRoot(instanceFolder)) {
				auditLog('watcher_event_ignored', { reason: 'invalid_instance_root', filePath: uri.fsPath, instanceFolder }, runId);
				return; // Not a synced instance folder
			}

			// A save can also trigger a change event for the parent directory (#170).
			try {
				if (!fs.statSync(uri.fsPath).isFile()) return;
			} catch {
				// The path may have disappeared before the watcher ran.
				auditLog('watcher_event_ignored', { reason: 'stat_failed', filePath: uri.fsPath }, runId);
				return;
			}

			// Ignore if this is a result of our own write. Time-window based (not
			// one-shot): a single write can produce multiple watcher events.
			if (ExtensionUtils.wasRecentSelfWrite(uri.fsPath)) {
				syncTracker.forgetConfirmation(uri.fsPath);
				auditLog('watcher_event_ignored', { reason: 'self_write_guard', filePath: uri.fsPath }, runId);
				return;
			}

			if (isDuplicateConfirmedSave(uri.fsPath)) return;

			// Ignore duplicate events from a recent editor save, never a newer edit.
			const lastManualSave = recentManualSaves.get(uri.fsPath);
			if (lastManualSave) {
				try {
					if (Date.now() - lastManualSave.at < 2000 && revisionOf(fs.readFileSync(uri.fsPath, 'utf8')) === lastManualSave.revision) {
						auditLog('watcher_event_ignored', { reason: 'recent_manual_save', filePath: uri.fsPath }, runId);
						return;
					}
				} catch { /* unreadable content is not evidence of a duplicate */ }
				recentManualSaves.delete(uri.fsPath);
			}

			// Check if this is a NEW artifact (no sys_id) - execute immediately, don't queue
			// This allows AI agents to create artifacts without waiting for the debounce timer
			const scriptObj = eu.fileNameToObject(uri.fsPath);
			if (scriptObj !== true && !scriptObj.sys_id && scriptObj.tableName && scriptObj.fieldName) {
				const createSent = saveFieldsToServiceNow(uri.fsPath, false);
				auditLog('create_candidate_from_watcher', {
					filePath: uri.fsPath,
					tableName: scriptObj.tableName,
					fieldName: scriptObj.fieldName,
					createSent
				}, runId);
				if (!createSent) {
					enqueuePendingFile(uri.fsPath, 'create_preconditions_failed', runId, debounceSeconds, DEBOUNCE_DELAY);
				}
				return;
			}

			enqueuePendingFile(uri.fsPath, 'watcher_update', runId, debounceSeconds, DEBOUNCE_DELAY);
		});
}

// Saves VS Code reports as Manual. That reason also covers Save All, saves by
// other extensions and refactoring auto-save, so it never authorizes a push; it
// only decides whether a held save is worth a notice (autoSave saves are not).
const manualReasonSaves = new Set<string>();
vscode.workspace.onWillSaveTextDocument((event) => {
	if (event.reason === vscode.TextDocumentSaveReason.Manual) {
		manualReasonSaves.add(event.document.uri.toString());
	}
});

// A save pushes only when Save & Sync marked it (#105, #119, SNU0000010184).
// Every other save of a synced file goes to Pending Saves, held from auto sync.
vscode.workspace.onDidSaveTextDocument(document => {
	const key = document.uri.toString();
	const explicit = explicitSaveIntents.take(key);
	const manualReason = manualReasonSaves.delete(key);
	if (!serverRunning) return;
	// Save & Sync already pushed exactly this version (its save event arrived
	// after the command finished): nothing left to hold.
	const pushed = explicitPushes.get(key);
	if (!explicit && pushed && pushed.version === document.version && Date.now() - pushed.at < 5000) return;

	const filePath = document.fileName;
	const decision = decideEditorSave({
		syncable: isSyncableFile(filePath),
		// A staged agent review file (reviewWrites is on) is only synced via the
		// per-file ✓ / Sync Now, never because the user saved while reviewing it.
		// Creates are tracked in agentCreateFilesByPath (and must be replayed from
		// the original payload so non-code config fields survive); updates are
		// tracked in reviewBaselines.
		reviewStaged: agentCreateFilesByPath.has(filePath) || reviewBaselines.has(reviewKey(filePath)),
		explicit,
	});
	auditLog('editor_save_decision', { filePath, decision, manualReason }, buildRunId());

	if (decision === 'ignore') return;
	if (decision === 'queue_held' && isDuplicateConfirmedSave(filePath)) return;
	recentManualSaves.set(filePath, { at: Date.now(), revision: revisionOf(document.getText()) });
	if (decision === 'push') {
		pushEditorSave(document);
	} else if (decision === 'queue_held') {
		heldSaves.add(filePath);
		enqueuePendingFile(filePath, 'editor_save_without_sync', buildRunId(), 0, 0);
		if (manualReason) noteHeldSave();
	}
});

const explicitPushes = new Map<string, { version: number; at: number }>();
function pushEditorSave(document: TextDocument) {
	explicitPushes.set(document.uri.toString(), { version: document.version, at: Date.now() });
	recentManualSaves.set(document.fileName, { at: Date.now(), revision: revisionOf(document.getText()) });
	if (syncTracker.isInFlight(document.fileName)) {
		// An earlier revision is still unanswered; this one follows right after.
		deferredPushes.add(document.fileName);
		auditLog('save_deferred', { filePath: document.fileName, reason: 'earlier_save_in_flight' });
		return;
	}
	if (!saveFieldsToServiceNow(document, true, 'save_command')) {
		markFileAsDirty(document);
		return;
	}
	// With a confirming helper the file now sits in Pending Saves as syncing
	// until the instance answers. Otherwise there is nothing to wait for.
	if (!syncTracker.isInFlight(document.fileName)) {
		pendingFiles.delete(document.fileName);
		heldSaves.delete(document.fileName);
		queueProvider?.removeFromQueue(document.fileName);
	}
}

/**
 * A file below a synced instance folder that a save could push: not hidden or
 * internal, not an agent or background script file, not a NOW SDK source.
 * Path checks only, so it is cheap enough to run on every editor change.
 */
function isSyncableFile(filePath: string): boolean {
	const workspaceRoot = getWorkspaceRoot();
	if (!workspaceRoot || !filePath.startsWith(workspaceRoot + path.sep)) return false;
	const fileName = path.basename(filePath);
	if (fileName.startsWith('.') || fileName.startsWith('_')) return false;
	const parts = filePath.slice(workspaceRoot.length).split(path.sep).filter(Boolean);
	// instance/table/file at minimum, as the watcher requires.
	if (parts.length < 3 || parts.includes('agent') || parts[1] === 'background') return false;
	if (!isValidInstanceRoot(path.join(workspaceRoot, parts[0]))) return false;
	return !findNowSdkSourceProjectRoot(filePath, workspaceRoot);
}

/**
 * Save & Sync: Ctrl+S / Cmd+S in a synced file (package.json keybindings).
 * Marks the active document, runs VS Code's own save (so format on save and
 * other participants still run), and the did-save handler pushes the saved
 * contents. A file without changes raises no save event; it is pushed as is,
 * as Ctrl+S always did.
 */
async function saveAndSync(withoutFormatting: boolean) {
	const saveCommand = withoutFormatting ? 'workbench.action.files.saveWithoutFormatting' : 'workbench.action.files.save';
	const document = vscode.window.activeTextEditor?.document;
	if (!document || document.isUntitled || !isSyncableFile(document.fileName)) {
		await vscode.commands.executeCommand(saveCommand);
		return;
	}
	const key = document.uri.toString();
	explicitSaveIntents.mark(key);
	try {
		await vscode.commands.executeCommand(saveCommand);
	} finally {
		if (explicitSaveIntents.take(key) && !document.isDirty && serverRunning) {
			pushEditorSave(document);
		}
	}
}

// One notice per burst of held saves (a rename can save hundreds of files).
let heldNoticeTimer: NodeJS.Timeout | undefined;
let heldNoticeCount = 0;
function noteHeldSave() {
	// With the shortcut push turned off, holding is what the user asked for.
	if (!vscode.workspace.getConfiguration('sn-scriptsync').get<boolean>('save.pushOnSaveShortcut', true)) return;
	heldNoticeCount++;
	if (heldNoticeTimer) clearTimeout(heldNoticeTimer);
	heldNoticeTimer = setTimeout(async () => {
		const count = heldNoticeCount;
		heldNoticeCount = 0;
		heldNoticeTimer = undefined;
		const files = count === 1 ? '1 saved file was' : `${count} saved files were`;
		const choice = await vscode.window.showInformationMessage(
			`sn-scriptsync: ${files} not synced. Only Ctrl+S / Cmd+S in a file syncs it; saves from Save All, a rename across files or another extension wait in Pending Saves.`,
			'Show Pending Saves'
		);
		if (choice === 'Show Pending Saves') {
			vscode.commands.executeCommand('queueTreeView.focus');
		}
	}, 800);
}

// Build/license handshake of the currently connected helper tab (from its
// helperBuildInfo / helperLicenseInfo messages). Module-level so the Agent API
// can report at connect time which SN Utils build it is talking to.
let connectedHelperInfo: import('./agent/types').HelperBuildInfo | null = null;

// Per-instance gate snapshots published by a v8 helper (helperGatesUpdated).
// Snapshots are validated strictly and applied only when their revision is
// higher than the one already stored, so a stale or malformed message can
// never widen permissions. Both maps are cleared when the helper disconnects.
const helperInstanceGates = new Map<string, Record<string, any>>();
const helperInstanceGateRevisions = new Map<string, number>();
// Every gate a helper must publish for its snapshot to count as well-formed.
const HELPER_GATE_KEYS = ['backgroundScripts', 'deleteRecords', 'createArtifacts', 'browserDebugger', 'restRequest'];
// Gates only newer helper builds know about. Kept out of HELPER_GATE_KEYS so an
// older helper's snapshot is still accepted; a gate missing here resolves
// through GATE_FALLBACKS at enforcement time.
const HELPER_OPTIONAL_GATE_KEYS = ['updateRecords'];
const helperLiveInstances = new Map<string, { name: string; url: string; lastActiveAt: number }>();

function noteHelperLiveInstance(instance: any): void {
	if (!instance?.url || typeof instance.url !== 'string') return;
	try {
		const parsed = new URL(instance.url);
		const origin = parsed.origin.toLowerCase();
		const name = typeof instance.name === 'string' && instance.name.trim()
			? instance.name.trim()
			: parsed.hostname.split('.')[0];
		helperLiveInstances.set(origin, { name, url: origin, lastActiveAt: Date.now() });
	} catch {}
}

export function activate(context: vscode.ExtensionContext) {

	extensionContext = context;
	// Re-hydrate the remembered multi-root sync folder so resolution is stable
	// from the first call (before any picker prompt).
	setRememberedWorkspaceRoot(context.workspaceState.get<string>(CHOSEN_FOLDER_KEY));

	// Wire the agent module's host shims. This must happen before any
	// command handler runs so getRuntime()/getSyncState() don't throw.
	setAgentRuntime({
		sendToBrowser: (payload) => broadcastToHelperTab(payload),
		hasBrowserClient: () => helperConnection.connected,
		isServerRunning: () => serverRunning,
		log: (msg) => debugLog(msg),
		reviewWritesEnabled: () => reviewWritesEnabled(),
		stageAgentWrite: (input) => stageAgentWrite(input),
		getHelperBuildInfo: () => connectedHelperInfo,
		getInstanceGates: (origin: string) => helperInstanceGates.get(origin.toLowerCase()) || null,
		getLiveInstances: () => [...helperLiveInstances.values()].sort((a, b) => b.lastActiveAt - a.lastActiveAt),
		// Remote lifecycle control, so `snu stop`/`snu restart` can recover an
		// editor-hosted bridge instead of the user hunting for a PID to kill.
		stopBridge: () => bridgeLifecycle.stop(),
		restartBridge: async () => {
			await bridgeLifecycle.stop();
			await startServers();
		},
		bridgeState: () => bridgeLifecycle.state,
	});
	setSyncStateProvider(() => ({
		// Agents see and flush only what is not held for the user.
		pendingFiles: filesForSync(pendingFiles, 'agent_sync', isHeldPendingFile).filter(file => !syncTracker.isInFlight(file)),
		syncingFiles: syncTracker.busyFiles(),
		isPaused: !!queueProvider && queueProvider.isPaused,
		processPendingFiles: () => processPendingFiles('agent_sync'),
	}));

	// Serve pre-stage baselines for native QuickDiff gutter bars on review files.
	// Create the SCM provider up front while review mode is on, so it predates any
	// open editor (VS Code won't retroactively attach an original otherwise).
	registerReviewBaselineProvider(context);
	if (reviewWritesEnabled()) ensureReviewSourceControl();

	// Ctrl+S / Cmd+S in a synced file while ScriptSync runs (package.json
	// keybindings). Registered here, not with the servers, so the shortcut never
	// points at a missing command.
	context.subscriptions.push(
		vscode.commands.registerCommand('extension.saveAndSync', () => saveAndSync(false)),
		vscode.commands.registerCommand('extension.saveWithoutFormattingAndSync', () => saveAndSync(true))
	);

	//initialize statusbaritem and click events
	const toggleSyncID = 'sample.toggleScriptSync';
	vscode.commands.registerCommand(toggleSyncID, () => {
		if (serverRunning)
			vscode.commands.executeCommand("extension.snScriptSyncDisable");
		else
			vscode.commands.executeCommand("extension.snScriptSyncEnable");

	});
	scriptSyncStatusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
	scriptSyncStatusBarItem.command = toggleSyncID;


	updateScriptSyncStatusBarItem('click to start.');

	let settings = vscode.workspace.getConfiguration('sn-scriptsync');
	let syncDir: string = settings.get('path');
	syncDir = syncDir.replace('~', '');	
	if (nodePath.sep == "\\"){ //reverse slash when windows.
		syncDir = syncDir.replace(/\//g,'\\');
	}
	
	// Initialize context menu visibility tracking (#115, #116)
	// Must be done BEFORE startServers() so it doesn't overwrite the server running state
	vscode.commands.executeCommand('setContext', 'sn-scriptsync.serverRunning', false);
	updateContextMenuVisibility();
	
	// Track active editor changes for context menu visibility
	context.subscriptions.push(
		vscode.window.onDidChangeActiveTextEditor(() => updateContextMenuVisibility())
	);
	
	// Track configuration changes for context menu visibility
	context.subscriptions.push(
		vscode.workspace.onDidChangeConfiguration(e => {
			if (e.affectsConfiguration('sn-scriptsync.showContextMenu')) {
				updateContextMenuVisibility();
			}
			// The configured sync-dir name feeds the multi-root folder resolver.
			if (e.affectsConfiguration('sn-scriptsync.path')) {
				resetWorkspaceRoot();
			}
			// Turning on review mode: stand up the QuickDiff SCM provider now so it
			// exists before any file is staged/opened.
			if (e.affectsConfiguration('sn-scriptsync.agentApi.reviewWrites') && reviewWritesEnabled()) {
				ensureReviewSourceControl();
			}
		})
	);

	// Re-resolve the sync folder when folders are added/removed/reordered.
	context.subscriptions.push(
		vscode.workspace.onDidChangeWorkspaceFolders(() => resetWorkspaceRoot())
	);

	// Commands and views first: they must exist regardless of whether the bridge
	// starts, and registering them exactly once is what stops a second start
	// (or a second window) from throwing "command already exists".
	registerQueueViewsAndCommands(context);

	const resolvedRoot = getWorkspaceRoot();
	if (!resolvedRoot) {
		//
	}
	else if (resolvedRoot.endsWith(syncDir)) {
		startServers();
	}
	setupWatcher();

	vscode.commands.registerCommand('extension.snScriptSyncDisable', () => {
		stopServers();
	});

	vscode.commands.registerCommand('extension.snScriptSyncEnable', () => {
		startServers();
	});

	vscode.commands.registerCommand('extension.copyAgentConnectInstructions', async () => {
		// Agent connectivity is a Pro feature. Only hard-block when the
		// connected helper positively reports a non-Pro license; with no helper
		// connected we can't know, and the API commands gate themselves anyway.
		if (connectedHelperInfo?.licenseResolved && !connectedHelperInfo?.proFeatures) {
			const pick = await vscode.window.showInformationMessage(
				'Connecting terminal AI agents (Claude Code, Codex) from any directory is a SN Utils Pro feature. Agents inside your editor workspace keep working free.',
				'Start free trial'
			);
			if (pick === 'Start free trial') {
				vscode.env.openExternal(vscode.Uri.parse('https://snutils.com/trial?utm_source=scriptsync&utm_medium=referral&utm_campaign=agent_connect'));
			}
			return;
		}
		// Static on purpose: fixed port + global port file mean the snippet is
		// valid regardless of where the user pastes it (global CLAUDE.md,
		// AGENTS.md, a Devin playbook, any system prompt).
		await vscode.env.clipboard.writeText(AGENT_CONNECT_SNIPPET);
		vscode.window.showInformationMessage('ScriptSync agent connect instructions copied. Paste them into any AI agent\'s instructions or config.');
	});

	vscode.commands.registerCommand('extension.snScriptSyncSelectFolder', async () => {
		if (!isMultiRootWorkspace()) {
			vscode.window.showInformationMessage('ScriptSync: folder selection only applies to multi-root workspaces.');
			return;
		}
		const wasRunning = serverRunning;
		const picked = await pickSyncFolder();
		if (!picked) return;
		// Re-target a running server at the newly chosen folder.
		if (wasRunning) {
			stopServers();
			startServers();
		}
	});

	vscode.commands.registerCommand('extension.bgScriptGlobal', (context) => {
		selectionToBG(true);
	});
	vscode.commands.registerCommand('extension.bgScriptScope', (context) => {
		selectionToBG(false);
	});
	vscode.commands.registerCommand('extension.bgScriptExecute', () => {
		bgScriptExecute();
	});

	vscode.commands.registerCommand('extension.openInInstance', (context) => {
		openInInstance();
	});

	context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider('sn-update-set', {
		provideTextDocumentContent: uri => updateSetBaselines.get(uri.toString())
	}), vscode.workspace.onDidCloseTextDocument(doc => { updateSetBaselines.delete(doc.uri.toString()); updateSetBaselineLinks.delete(doc.uri.toString()); }));
	context.subscriptions.push(vscode.commands.registerCommand('extension.showRecordHistory', (resource?: vscode.Uri) => compareRecordHistory(resource, false, false, true)));
	context.subscriptions.push(vscode.commands.registerCommand('extension.compareAllRecordHistory', (resource?: vscode.Uri) => compareRecordHistory(resource, true, true)));
	context.subscriptions.push(vscode.commands.registerCommand('extension.openHistorySource', (resource?: vscode.Uri) => {
		const uri = resource || vscode.window.activeTextEditor?.document.uri;
		const url = uri && updateSetBaselineLinks.get(uri.toString());
		if (url) return vscode.env.openExternal(vscode.Uri.parse(url));
		vscode.window.showInformationMessage('Open a record history comparison first, then use this action on its baseline.');
	}));
	for (const [command, choose] of [['extension.compareRecommendedHistory', false], ['extension.compareRecordHistory', true]] as const) {
		context.subscriptions.push(vscode.commands.registerCommand(command, (resource?: vscode.Uri) => compareRecordHistory(resource, choose)));
	}

	vscode.commands.registerCommand('extension.refreshFromInstance', (context) => {
		refreshFromInstance();
	});

	vscode.commands.registerCommand('extension.requestInstanceMetaData', (context) => {
		requestInstanceMetaData();
	});

	vscode.commands.registerCommand('extension.requestScopeArtifacts', (context) => {
		requestScopeArtifacts();
	});

	vscode.commands.registerCommand('extension.requestScopeArtifactsAll', (context) => {
		requestScopeArtifacts(true);
	});

	vscode.commands.registerCommand('extension.createArtifact', (artifact) => {
		createArtifact(artifact);
	});

	vscode.commands.registerCommand('extension.takeScreenshot', () => {
		takeScreenshot();
	});

	vscode.commands.registerCommand('extension.snScriptSyncWelcome', () => {
		const version: string = context.extension?.packageJSON?.version || '';
		showWelcomePanel(context, version);
	});

	vscode.commands.registerCommand('extension.nowSdkDeploy', (resource?: vscode.Uri) => {
		deployNowSdkApp(nowSdkDeployDeps(), resource instanceof vscode.Uri ? resource : undefined);
	});

	vscode.commands.registerCommand('extension.nowSdkPull', (resource?: vscode.Uri) => {
		pullNowSdkApp(nowSdkDeployDeps(), resource instanceof vscode.Uri ? resource : undefined);
	});

	vscode.commands.registerCommand('extension.nowSdkChangeInstance', (resource?: vscode.Uri) => {
		changeNowSdkInstance(nowSdkDeployDeps(), resource instanceof vscode.Uri ? resource : undefined);
	});

	vscode.commands.registerCommand('extension.nowSdkMenu', () => {
		nowSdkMenu(nowSdkDeployDeps());
	});
	context.subscriptions.push(...registerNowSdkStatusBar());




	// vscode.workspace.onDidCloseTextDocument(listener => {
	// 	delete openFiles[listener.fileName];
	// });

	vscode.workspace.onDidRenameFiles(fileRenameEvent => {
		if (!serverRunning) {
			return;
		}

		const modifiedMapFiles = new Map<string, object>();

		fileRenameEvent.files.forEach(file => {
			const newPath = file.newUri.fsPath;
			const oldPath = file.oldUri.fsPath;
			const isFolderRecordTable = !eu.isFile(newPath)

			const mapFilePath = eu.joinPaths(eu.pathOfBaseDirectory(newPath), "_map.json");

			// Map file not present. File is not a synced file.
			if(!eu.fileExsists(mapFilePath)) {
				return;
			}

			const oldRecordInfo = eu.dissasembleFilePath(oldPath, isFolderRecordTable);
			const newRecordInfo = eu.dissasembleFilePath(newPath, isFolderRecordTable);

			// Old file name does not follow a known format. Probably not a synced file. Abort.
			if(!oldRecordInfo) {
				return;
			}

			// The new file name is invalid. Revert and abort.
			if(!newRecordInfo) {
				vscode.window.showInformationMessage(
					`Invalid file name:\n
					File name needs to be in the format "[name of your choosing].${oldRecordInfo.fieldName}.${oldRecordInfo.fileExtension}".`
				);
				eu.renamePath(newPath, oldPath);
				return;
			}

			// File extension and field name cannot change. If they changed, revert and abort.
			if(
				oldRecordInfo.fileExtension !== newRecordInfo.fileExtension ||
				oldRecordInfo.fieldName !== newRecordInfo.fieldName
			) {
				vscode.window.showInformationMessage(
					`Invalid file name:\n
					File name needs to be in the format "[name of your choosing].${oldRecordInfo.fieldName}.${oldRecordInfo.fileExtension}".`
				);

				vscode.commands.executeCommand("workbench.action.closeActiveEditor");
				setTimeout(()=>{ //in a timeout to prevnt fileonotfounderror
					eu.renamePath(newPath, oldPath); 
					vscode.workspace.openTextDocument(oldPath).then(doc => {
						vscode.window.showTextDocument(doc, { "preview": false });
					});
				},300);
				
				return;
			}

			// Cache the map file, if not done already
			if(!modifiedMapFiles.has(mapFilePath)) {
				modifiedMapFiles.set(mapFilePath, eu.writeOrReadNameToSysIdMapping(mapFilePath));
			}

			const map = modifiedMapFiles.get(mapFilePath);
				
			// File is not in _map.json, so it's unknown to us.
			if(!map.hasOwnProperty(oldRecordInfo.recordName)) {
				return;
			}

			const sysId = map[oldRecordInfo.recordName];
			delete map[oldRecordInfo.recordName];
			map[newRecordInfo.recordName] = sysId;
		});

		modifiedMapFiles.forEach((map, path) => eu.writeOrReadNameToSysIdMapping(path, map, true));
	});


	vscode.workspace.onDidChangeConfiguration(event => {
		settings = vscode.workspace.getConfiguration('sn-scriptsync');
		setupWatcher();
    })

	vscode.workspace.onDidChangeTextDocument(listener => {
		if (!serverRunning) return;

		if (listener.document.fileName.endsWith('css') && listener.document.fileName.includes('sp_widget')) {
			if (!helperConnection.connected) {
				vscode.window.showErrorMessage("No WebSocket connection. Please open SN Utils Helper tab in a browser via slashcommand /token");
			}
			var scriptObj = <any>{};
			scriptObj.liveupdate = true;
			var filePath = listener.document.fileName.substring(0, listener.document.fileName.lastIndexOf(nodePath.sep));
			scriptObj.sys_id = eu.getFileAsJson(filePath + nodePath.sep + "_widget.json")['sys_id'];
			var scss = ".v" + scriptObj.sys_id + " { " + listener.document.getText() + " }";
			var cssObj = sass.renderSync({
				"data": scss,
				"outputStyle": "expanded"
			});

			var testUrls = eu.getFileAsArray(filePath + nodePath.sep + "_test_urls.txt");
			for (var testUrl in testUrls) {
				testUrls[testUrl] += "*";
			}
			scriptObj.testUrls = testUrls;

		if (scriptObj.testUrls.length) {
			scriptObj.css = cssObj.css.toString();
			broadcastToHelperTab(scriptObj);
		}
	}
});

	// Show setup once after installation, without reopening it on updates.
	void maybeShowWelcomePanel(context);

}

export function deactivate() {
	// Release the lease BEFORE the ports close: a window that takes over next
	// should find no claim at all, rather than having to prove ours is stale.
	releaseOwnerLease();
	stopAgentHttpServer(agentHttpState).catch(() => { /* ignore */ });
	agentHttpState = undefined;
}

// ---------------------------------------------------------------------------
// Settings and release notes, shown once on installation or opened on request.
// ---------------------------------------------------------------------------

// Settings surfaced as inline toggles in the Settings tab. Labels/descriptions
// mirror package.json so the tab is a one-stop place to review configuration.
// Every `sn-scriptsync.*` setting is surfaced here, so this page is the single
// place to review them without going through VS Code Settings. Keep it in sync
// with contributes.configuration in package.json when adding a setting.
type WelcomeSetting = {
	key: string;
	label: string;
	description: string;
	group: string;
	type: 'boolean' | 'string' | 'number';
	default: boolean | string | number;
	link?: { url: string; text: string };
};

const GROUP_WORKSPACE = 'Workspace and syncing';
const GROUP_AGENT = 'Agent capabilities';
const GROUP_TROUBLESHOOTING = 'Troubleshooting';

const WELCOME_SETTINGS: WelcomeSetting[] = [
	{
		key: 'path',
		label: 'Sync folder name',
		description: 'Folder name sn-scriptsync looks for when deciding which workspace folder to sync into. A folder that already contains a synced instance always wins, so changing this does not move files that are already synced.',
		group: GROUP_WORKSPACE,
		type: 'string',
		default: 'scriptsync',
	},
	{
		key: 'save.pushOnSaveShortcut',
		label: 'Ctrl+S / Cmd+S syncs the file',
		description: 'Ctrl+S / Cmd+S in a synced file saves it and syncs it to the instance. Other saves (Save All, a rename across files, auto save, another extension) wait in Pending Saves. Turn off to only save locally and sync from Pending Saves.',
		group: GROUP_WORKSPACE,
		type: 'boolean',
		default: true,
	},
	{
		key: 'externalChanges.monitorFileChanges',
		label: 'Monitor external file changes',
		description: 'Watch for edits made by AI agents, git or other tools and list them in the Pending Saves queue. Turn off to disable monitoring entirely.',
		group: GROUP_WORKSPACE,
		type: 'boolean',
		default: true,
	},
	{
		key: 'externalChanges.syncDelay',
		label: 'Auto-sync delay (seconds)',
		description: '0 means manual sync. A positive value auto-syncs external changes written directly to disk after that many seconds. This can happen before you click Keep in Copilot; Keep is not a ScriptSync approval. Saves through the editor without Save & Sync still wait for Sync Now.',
		group: GROUP_WORKSPACE,
		type: 'number',
		default: 0,
	},
	{
		key: 'showContextMenu',
		label: 'Show commands in the editor context menu',
		description: 'Show sn-scriptsync commands when you right-click in the editor. Can be narrowed per language in VS Code Settings.',
		group: GROUP_WORKSPACE,
		type: 'boolean',
		default: true,
	},
	{
		key: 'agentInstructions.autoUpdate',
		group: GROUP_AGENT,
		type: 'boolean',
		label: 'Keep my agent instruction files updated',
		description: 'Add and refresh the managed sn-scriptsync reference block inside your own CLAUDE.md / AGENTS.md / .cursorrules / etc. Turn this off to leave those files untouched — agentinstructions.md and the skills folder are kept current either way.',
		default: true,
	},
	{
		key: 'agentApi.reviewWrites',
		group: GROUP_AGENT,
		type: 'boolean',
		label: 'Agent API: review writes before sync',
		description: 'Hold Agent API writes (update_record, update_record_batch, create_artifact) in the Pending Saves queue so you can review and approve each one with Sync Now, instead of pushing them to the instance immediately. Off by default.',
		default: false,
	},
	{
		key: 'debugLogging',
		group: GROUP_TROUBLESHOOTING,
		type: 'boolean',
		label: 'Verbose debug logging',
		description: 'Write detailed diagnostics to debug.log in the workspace root. Useful when reporting an issue, but it can produce a lot of output when the auto-sync delay is above 0.',
		default: false,
	},
];

async function maybeShowWelcomePanel(context: vscode.ExtensionContext) {
	try {
		const version: string = context.extension?.packageJSON?.version || '';
		if (!version) return;
		// Reuse the existing marker so an upgrade does not look like a new install.
		if (context.globalState.get<string>('snScriptSyncWelcomeVersion')) return;
		await context.globalState.update('snScriptSyncWelcomeVersion', version);
		showWelcomePanel(context, version);
	} catch (e) {
		debugLog(`welcome panel error: ${e}`);
	}
}

function showWelcomePanel(context: vscode.ExtensionContext, version: string) {
	const panel = vscode.window.createWebviewPanel(
		'snScriptSyncWelcome',
		'sn-scriptsync Settings',
		vscode.ViewColumn.One,
		{ enableScripts: true, retainContextWhenHidden: true }
	);

	const config = vscode.workspace.getConfiguration('sn-scriptsync');
	const settings = WELCOME_SETTINGS.map(s => ({ ...s, value: config.get(s.key, s.default as any) }));
	const highlights = getChangelogHighlightsHtml(context, version);

	panel.webview.html = getWelcomeHtml(version, settings, highlights);

	panel.webview.onDidReceiveMessage((msg: any) => {
		if (msg?.type === 'updateSetting' && typeof msg.key === 'string') {
			// Coerce to the declared type. A blank/invalid number falls back to the
			// declared default rather than writing NaN into the config.
			const declared = WELCOME_SETTINGS.find(s => s.key === msg.key);
			if (!declared) return;
			let value: boolean | string | number;
			if (declared.type === 'boolean') {
				value = !!msg.value;
			} else if (declared.type === 'number') {
				const n = Number(msg.value);
				value = Number.isFinite(n) && n >= 0 ? Math.floor(n) : (declared.default as number);
			} else {
				const s = String(msg.value ?? '').trim();
				value = s || (declared.default as string);
			}
			vscode.workspace.getConfiguration('sn-scriptsync')
				.update(msg.key, value, vscode.ConfigurationTarget.Global)
				.then(
					() => debugLog(`settings page: set sn-scriptsync.${msg.key} = ${value}`),
					(err: any) => debugLog(`settings page: failed to set ${msg.key}: ${err?.message || err}`)
				);
		} else if (msg?.type === 'openSettings') {
			vscode.commands.executeCommand('workbench.action.openSettings', 'sn-scriptsync');
		}
	}, undefined, context.subscriptions);
}

function getChangelogHighlightsHtml(context: vscode.ExtensionContext, version: string): string {
	try {
		let md: string;
		try {
			// VSIX packaging normalizes the changelog filename to lowercase.
			md = fs.readFileSync(path.join(context.extensionPath, 'changelog.md'), 'utf8');
		} catch (error) {
			if (error.code !== 'ENOENT') throw error;
			md = fs.readFileSync(path.join(context.extensionPath, 'CHANGELOG.md'), 'utf8');
		}
		const lines = md.split(/\r?\n/);
		// The changelog also carries `@snutils/snu` sections. Prefer the section of
		// the running extension version; otherwise the first extension section.
		const isSection = (l: string) => l.startsWith('## ');
		const isExtensionSection = (l: string) => /^## \d+\.\d+\.\d+/.test(l);
		let start = version ? lines.findIndex(l => l.startsWith(`## ${version} `) || l === `## ${version}`) : -1;
		if (start === -1) start = lines.findIndex(isExtensionSection);
		if (start === -1) start = lines.findIndex(isSection);
		if (start === -1) return '';
		let end = lines.findIndex((l, i) => i > start && isSection(l));
		if (end === -1) end = lines.length;
		return markdownToHtml(lines.slice(start, end).join('\n'));
	} catch (e) {
		debugLog(`welcome changelog read error: ${e}`);
		return '';
	}
}

// Minimal, safe Markdown -> HTML for the curated changelog block. Escapes HTML
// first, then re-applies a small allow-list (headings, bold, inline code, links,
// lists). Not a general Markdown engine — just enough for our changelog style.
function markdownToHtml(md: string): string {
	const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
	const inline = (s: string) => esc(s)
		.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
		.replace(/`([^`]+?)`/g, '<code>$1</code>')
		.replace(/\[([^\]]+?)\]\((https?:\/\/[^)\s]+?)\)/g, '<a href="$2">$1</a>');
	const out: string[] = [];
	let inList = false;
	const closeList = () => { if (inList) { out.push('</ul>'); inList = false; } };
	for (const raw of md.split(/\r?\n/)) {
		const line = raw.trim();
		if (line.startsWith('## ')) { closeList(); out.push(`<h2>${inline(line.slice(3))}</h2>`); continue; }
		if (line.startsWith('### ')) { closeList(); out.push(`<h3>${inline(line.slice(4))}</h3>`); continue; }
		if (/^[-*] /.test(line)) {
			if (!inList) { out.push('<ul>'); inList = true; }
			out.push(`<li>${inline(line.replace(/^[-*] /, ''))}</li>`);
			continue;
		}
		closeList();
		if (line === '') continue;
		out.push(`<p>${inline(line)}</p>`);
	}
	closeList();
	return out.join('\n');
}

function getWelcomeNonce(): string {
	let text = '';
	const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
	for (let i = 0; i < 32; i++) text += chars.charAt(Math.floor(Math.random() * chars.length));
	return text;
}

function getWelcomeHtml(
	version: string,
	settings: (WelcomeSetting & { value: boolean | string | number })[],
	highlightsHtml: string
): string {
	const nonce = getWelcomeNonce();
	const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
	const intro = 'Review your sn-scriptsync settings and what changed in this release.';

	const renderSetting = (s: WelcomeSetting & { value: boolean | string | number }) => {
		const meta = `
			<span class="setting-label">${esc(s.label)}</span>
			<span class="setting-desc">${esc(s.description)}${s.link ? ` <a class="setting-link" href="${esc(s.link.url)}">${esc(s.link.text)}</a>` : ''}</span>
			<span class="setting-key">sn-scriptsync.${esc(s.key)}</span>`;

		if (s.type === 'boolean') {
			return `
		<label class="setting">
			<input type="checkbox" data-key="${esc(s.key)}" data-type="boolean" ${s.value ? 'checked' : ''} />
			<span class="setting-text">${meta}</span>
		</label>`;
		}

		// Text/number settings commit on blur or Enter, not on every keystroke.
		const inputAttrs = s.type === 'number'
			? `type="number" min="0" step="1" class="setting-input setting-input-num"`
			: `type="text" class="setting-input"`;
		return `
		<div class="setting setting-value">
			<span class="setting-text">${meta}</span>
			<input ${inputAttrs} data-key="${esc(s.key)}" data-type="${esc(s.type)}" value="${esc(String(s.value))}" />
		</div>`;
	};

	// Preserve the declaration order of the groups as they first appear.
	const groups: string[] = [];
	for (const s of settings) if (!groups.includes(s.group)) groups.push(s.group);
	const toggles = groups.map(g => `
		<h3 class="group">${esc(g)}</h3>
		${settings.filter(s => s.group === g).map(renderSetting).join('\n')}`).join('\n');

	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>sn-scriptsync Settings</title>
<style>
	body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); background: var(--vscode-editor-background); padding: 24px 28px; line-height: 1.5; }
	.wrap { max-width: 760px; margin: 0 auto; }
	h1 { font-size: 1.5rem; margin: 0 0 4px; }
	.version { color: var(--vscode-descriptionForeground); font-size: 0.85rem; }
	.intro { margin: 12px 0 12px; color: var(--vscode-descriptionForeground); }
	.note { margin: 0 0 24px; padding: 10px 14px; border-radius: 6px; font-size: 0.85rem; background: var(--vscode-editorWidget-background, rgba(127,127,127,0.08)); border-left: 3px solid var(--vscode-textLink-foreground, #4daafc); color: var(--vscode-descriptionForeground); }
	.card { background: var(--vscode-editorWidget-background, rgba(127,127,127,0.08)); border: 1px solid var(--vscode-widget-border, rgba(127,127,127,0.25)); border-radius: 8px; padding: 16px 18px; margin-bottom: 22px; }
	h2 { font-size: 1.05rem; margin: 0 0 12px; }
	.changelog h2 { font-size: 1rem; }
	.changelog h3 { font-size: 0.92rem; margin: 14px 0 6px; }
	.changelog p { margin: 8px 0; }
	.changelog code { background: var(--vscode-textCodeBlock-background, rgba(127,127,127,0.15)); padding: 1px 5px; border-radius: 4px; font-family: var(--vscode-editor-font-family, monospace); font-size: 0.85em; }
	.changelog a { color: var(--vscode-textLink-foreground); }
	.setting { display: flex; gap: 10px; padding: 10px 0; border-top: 1px solid var(--vscode-widget-border, rgba(127,127,127,0.18)); align-items: flex-start; }
	.setting:first-of-type { border-top: none; }
	.group { font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--vscode-descriptionForeground); margin: 20px 0 2px; }
	.group:first-of-type { margin-top: 4px; }
	.group + .setting { border-top: none; }
	.setting-value { align-items: center; justify-content: space-between; }
	.setting-value .setting-text { flex: 1; min-width: 0; }
	.setting-input { background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border, rgba(127,127,127,0.35)); border-radius: 4px; padding: 4px 8px; font-family: var(--vscode-font-family); font-size: 0.85rem; flex: 0 0 auto; width: 190px; }
	.setting-input:focus { outline: 1px solid var(--vscode-focusBorder); }
	.setting-input-num { width: 90px; }
	.setting input { margin-top: 3px; }
	.setting-text { display: flex; flex-direction: column; gap: 2px; }
	.setting-label { font-weight: 600; }
	.setting-desc { color: var(--vscode-descriptionForeground); font-size: 0.85rem; }
	.setting-link { color: var(--vscode-textLink-foreground); white-space: nowrap; }
	.setting-key { color: var(--vscode-descriptionForeground); font-size: 0.75rem; opacity: 0.7; font-family: var(--vscode-editor-font-family, monospace); }
	.actions { margin-top: 12px; display: flex; align-items: center; }
	button { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; padding: 7px 14px; border-radius: 4px; cursor: pointer; font-size: 0.85rem; }
	button:hover { background: var(--vscode-button-hoverBackground); }
	.saved { color: var(--vscode-descriptionForeground); font-size: 0.8rem; margin-left: 10px; }
</style>
</head>
<body>
<div class="wrap">
	<h1>sn-scriptsync Settings</h1>
	<div class="version">v${esc(version)}</div>
	<p class="intro">${intro}</p>

	<div class="note">Review the agent capabilities below so you stay in control of what an AI agent is allowed to do on your instance. Changes save as soon as you make them.</div>

	<div class="card">
		<h2>All settings</h2>
		${toggles}
		<div class="actions">
			<button id="openSettings" type="button">Open in VS Code Settings</button>
			<span class="saved" id="saved"></span>
		</div>
	</div>

	${highlightsHtml ? `<div class="card changelog"><h2>What's new</h2>${highlightsHtml}</div>` : ''}
</div>
<script nonce="${nonce}">
	const vscode = acquireVsCodeApi();
	function flashSaved() {
		const saved = document.getElementById('saved');
		saved.textContent = 'Saved';
		setTimeout(function () { saved.textContent = ''; }, 1500);
	}
	function send(el, value) {
		vscode.postMessage({ type: 'updateSetting', key: el.getAttribute('data-key'), value: value });
		flashSaved();
	}
	document.querySelectorAll('input[type=checkbox][data-key]').forEach(function (el) {
		el.addEventListener('change', function () { send(el, el.checked); });
	});
	// Text and number fields commit on blur or Enter, so we don't write a config
	// value on every keystroke.
	document.querySelectorAll('input.setting-input[data-key]').forEach(function (el) {
		let last = el.value;
		function commit() {
			if (el.value === last) return;
			last = el.value;
			send(el, el.value);
		}
		el.addEventListener('blur', commit);
		el.addEventListener('keydown', function (e) {
			if (e.key === 'Enter') { e.preventDefault(); el.blur(); }
		});
	});
	document.getElementById('openSettings').addEventListener('click', function () {
		vscode.postMessage({ type: 'openSettings' });
	});
</script>
</body>
</html>`;
}


function setScopeTreeView(jsn?: any) {
	if (!metaDataRelations)
		metaDataRelations = eu.getFileAsJson(path.join(__filename, '..', '..', 'resources', 'metaDataRelations.json'));

	//const scopeTreeViewProvider = new ScopeTreeViewProvider(jsn, metaDataRelations);
	//vscode.window.registerTreeDataProvider("scopeTreeView", scopeTreeViewProvider);
}

let webViewPanel: vscode.WebviewPanel | null = null;
let updateInterval = null;
const updateIntervalTime = 100;
function initializeWebViewPanelIfNotExists() {
	clearInterval(updateInterval);
	updateInterval = null;

	if (webViewPanel === null) {
		webViewPanel = vscode.window.createWebviewPanel("sn-scriptsync Background", "Background Script", vscode.ViewColumn.Beside, { enableScripts: true });
		webViewPanel.onDidDispose(() => {
			webViewPanel = null;
			clearInterval(updateInterval);
		});
		clearInterval(updateInterval);
		updateInterval = null;
	}
}

function writeBGScriptStartToWebViewPanel(scriptObj: any) {
	initializeWebViewPanelIfNotExists();
	
	webViewPanel.webview.html = `
	<!DOCTYPE html>
	<html>
		<head>
			<meta charset="UTF-8">
			<meta name="viewport" content="width=device-width, initial-scale=1.0">
			<title>Background Script</title>
			<base href="${scriptObj.instance.url}">

			<style>
				body { font-family: monospace; }
			</style>

		</head>
		<body>
			
			[<span id="timer">[0.000]</span>] - Background script running... 
			<a href="/cancel_my_transactions.do" target="_blank" title="Cancel running this backgroundscript">cancel</a>

			<script>
				let transactionTime = 0;
				updateInterval = setInterval(() => {
					transactionTime += ${updateIntervalTime};
					document.getElementById("timer").innerText = (transactionTime / 1000).toFixed(3);
				}, ${updateIntervalTime});
			</script>
		</body>
	</html>
	`;
}

function writeResponseToWebViewPanel(jsn: any) {
	initializeWebViewPanelIfNotExists();
	if (jsn.data == "not authorized") jsn.data = `Not authorized<br /> 
	please run /token in a <a href='/' target='_blank'>browser session</a> to refresh token`;
	webViewPanel.webview.html = `
	<!DOCTYPE html>
	<html>
		<head>
			<meta charset="UTF-8">
			<meta name="viewport" content="width=device-width, initial-scale=1.0">
			<title>Background Script</title>
			<base href="${jsn?.instance?.url}">

			<style>
				pre { font-family: monospace; white-space: pre-wrap; word-wrap: break-word; max-width: 99%; }
			</style>

		</head>
		<body>
			${jsn.data}
		</body>
	</html>`

}


function setScopeTree(showWarning = false) {

	let scriptObj:any = true;
	let editor = vscode.window?.activeTextEditor;
	if (editor)
		scriptObj = eu.fileNameToObject(editor.document);

	if (scriptObj === true) {
		if (showWarning)
			eu.showMessage("Please open a scope file to load matching scope tree",3000);
		return; //not a valid file
	} 


	let basePath = getWorkspaceRoot() + nodePath.sep + scriptObj.instance.name + nodePath.sep;
	let scopePath = basePath + scriptObj.scopeName + nodePath.sep ;

	let scopeTree  = eu.getFileAsJson(path.join(scopePath + "scope.json"));

	if (Object.keys(scopeTree).length == 0) {
		if (showWarning)
			eu.showMessage("File scope.json not found, run Load Scope first!",4000);
		return; //not a valid file
	} 


	// Check for _settings.json first, fall back to settings.json for backwards compatibility
	let settingsPath = path.join(basePath, "_settings.json");
	if (!fs.existsSync(settingsPath)) {
		settingsPath = path.join(basePath, "settings.json");
	}
	let instance  = eu.getFileAsJson(settingsPath);

	if (!metaDataRelations)
		metaDataRelations = eu.getFileAsJson(path.join(__filename, '..', '..', 'resources', 'metaDataRelations.json'));

	if (scopeTree?.scopeTree)	{
		const definitions = scopeTree.tableDefinitions ? { ...metaDataRelations, tableFields: scopeTree.tableDefinitions } : metaDataRelations;
		const scopeTreeViewProvider = new ScopeTreeViewProvider(scopeTree, definitions, instance);
		vscode.window.registerTreeDataProvider("scopeTreeView", scopeTreeViewProvider);		
	}

}

function markFileAsDirty(file: TextDocument): void {

	if (!serverRunning) return;

	let insertEdit: vscode.WorkspaceEdit = new vscode.WorkspaceEdit();
	let removeEdit: vscode.WorkspaceEdit = new vscode.WorkspaceEdit();
	let lastLineIndex: number = file.lineCount - 1;
	let lastCharacterIndex: number = file.lineAt(lastLineIndex).range.end.character;

	insertEdit.insert(file.uri, new vscode.Position(lastLineIndex, lastCharacterIndex), " ");
	removeEdit.delete(file.uri, new vscode.Range(
		new vscode.Position(lastLineIndex, lastCharacterIndex), new vscode.Position(lastLineIndex, lastCharacterIndex + 1)));
	workspace.applyEdit(insertEdit).then(() => {
		workspace.applyEdit(removeEdit);
	});
}

async function startServers() {

	if (!getWorkspaceRoot()) {
		vscode.window.showWarningMessage("Please open a folder, before running ScriptSync");
		return;
	}

	// In an ambiguous multi-root workspace, confirm the target folder once.
	await ensureSyncFolderChosen();

	const syncRoot = getWorkspaceRoot();
	if (!syncRoot) {
		vscode.window.showWarningMessage("Please open a folder, before running ScriptSync");
		return;
	}
	debugLog(`ScriptSync sync folder: ${syncRoot}`);


	let sourceDir = path.join(__filename, '..', '..', 'autocomplete') + nodePath.sep;
	let targetDir = path.join(getWorkspaceRoot() || '', 'autocomplete') + nodePath.sep;
	eu.copyFile(sourceDir + 'client.d.ts.txt', targetDir + 'client.d.ts', function () { });
	eu.copyFile(sourceDir + 'server.d.ts.txt', targetDir + 'server.d.ts', function () { });
	eu.copyFile(sourceDir + 'GlideQuery.js.txt', targetDir + 'GlideQuery.js', function () { });
	targetDir = path.join(getWorkspaceRoot() || '', '') + nodePath.sep;
	eu.copyFileIfNotExists(sourceDir + 'jsconfig.json.txt', targetDir + 'jsconfig.json', function () { });

	// Refresh AI agent instructions. `agentinstructions.md` is the extension's
	// OWN file — the single full source of truth — and is created/replaced as a
	// whole. Tool-standard files the USER authors (CLAUDE.md, AGENTS.md,
	// .cursorrules, ...) must never be overwritten: when present they only
	// receive a tiny managed REFERENCE block (agentreference.md) that imports
	// agentinstructions.md, appended after the user's own content. Everything
	// outside the SN-SCRIPTSYNC markers is always preserved.
	//
	// Opt-out (issue #150): `sn-scriptsync.agentInstructions.autoUpdate=false`
	// stops us from injecting the managed REFERENCE block into the user's own
	// tool files (CLAUDE.md, AGENTS.md, .cursorrules, ...). It does NOT hide the
	// docs: the extension's own `agentinstructions.md` and the on-demand
	// `agentrules/skills/` folder are ALWAYS kept current so an opted-out user
	// can point their agent at `@agentinstructions.md` / the skills on demand.
	const autoUpdateAgentInstructions = vscode.workspace
		.getConfiguration('sn-scriptsync')
		.get<boolean>('agentInstructions.autoUpdate', true);
	let agentRulesSourceDir = path.join(__filename, '..', '..', 'agentrules') + nodePath.sep;
	const instructionsSource = agentRulesSourceDir + 'agentinstructions.md';
	const referenceSource = agentRulesSourceDir + 'agentreference.md';
	const OWN_INSTRUCTION_FILE = 'agentinstructions.md';

	if (autoUpdateAgentInstructions) {
		const instructionTargets = [
			OWN_INSTRUCTION_FILE,
			'.cursorrules',
			'.windsurfrules',
			'.clinerules',
			'CLAUDE.md',
			'AGENTS.md',
			path.join('.github', 'copilot-instructions.md'),
		];
		// Only bootstrap the default agentinstructions.md when the user has no
		// instruction file at all — avoids creating a stray duplicate next to a
		// file they already renamed.
		const anyInstructionFileExists = instructionTargets.some(
			rel => fs.existsSync(path.join(getWorkspaceRoot() || '', rel))
		);
		instructionTargets.forEach(rel => {
			const dest = path.join(getWorkspaceRoot() || '', rel);
			const exists = fs.existsSync(dest);
			const isOwnFile = rel === OWN_INSTRUCTION_FILE;
			if (!exists && !(isOwnFile && !anyInstructionFileExists)) {
				return; // never create user tool files that aren't already there
			}
			// Our own file gets the full content; user-authored tool files get
			// only the slim reference block and are never clobbered.
			const source = isOwnFile ? instructionsSource : referenceSource;
			eu.upsertManagedBlock(source, dest, (err: any, status?: string) => {
				if (err) {
					debugLog(`instructions refresh error (${rel}): ${err?.message || err}`);
				} else if (status && status !== 'up_to_date') {
					debugLog(`instructions ${status}: ${rel}`);
				}
			}, { preserveUserFile: !isOwnFile });
		});
	} else {
		// Opted out of touching the user's own tool files: still keep our own
		// agentinstructions.md present and current so it stays referenceable.
		const ownDest = path.join(getWorkspaceRoot() || '', OWN_INSTRUCTION_FILE);
		eu.upsertManagedBlock(instructionsSource, ownDest, (err: any, status?: string) => {
			if (err) {
				debugLog(`instructions refresh error (${OWN_INSTRUCTION_FILE}): ${err?.message || err}`);
			} else if (status && status !== 'up_to_date') {
				debugLog(`instructions ${status}: ${OWN_INSTRUCTION_FILE}`);
			}
		}, { preserveUserFile: false });
		debugLog('agent instructions: tool-file injection opted out (sn-scriptsync.agentInstructions.autoUpdate=false) — maintaining agentinstructions.md + skills only');
	}

	// Mirror the on-demand agent skills (issue #148) into the workspace and
	// reconcile against the build manifest — copies/refreshes managed skill files
	// and deletes any marker-stamped skill no longer in the manifest (renamed or
	// removed), while leaving user-authored files untouched. Always runs so the
	// skills stay available on demand even when tool-file injection is opted out.
	const skillsSourceDir = agentRulesSourceDir + 'skills';
	const skillsDestDir = path.join(getWorkspaceRoot() || '', 'agentrules', 'skills');
	eu.syncManagedSkills(skillsSourceDir, skillsDestDir, (err: any, res?: { copied: number; removed: number }) => {
		if (err) {
			debugLog(`agent skills sync error: ${err?.message || err}`);
		} else if (res && (res.copied || res.removed)) {
			debugLog(`agent skills synced: ${res.copied} written, ${res.removed} removed`);
		}
	});

	bridgeStartContext = { docsDir: agentRulesSourceDir, workspaceRoot: syncRoot };

	// A healthy bridge in another window keeps the fixed ports; this window
	// becomes a client instead of starting a competing server. Ownership can
	// still be moved deliberately — but never taken by accident, which is what
	// two windows racing for 1977/1978 amounted to.
	const owner = findLiveForeignOwner();
	if (owner) {
		const where = owner.workspaceRoot ? ` (${owner.workspaceRoot})` : '';
		updateScriptSyncStatusBarItem('hosted by another window');
		debugLog(`bridge owned by pid ${owner.pid} (${owner.editorKind}) — standing down`);
		const pick = await vscode.window.showInformationMessage(
			`SN ScriptSync is already hosted by another ${owner.editorKind || 'editor'} window${where}. ` +
			`Agents and the browser helper are connected to that bridge.`,
			'Take over here'
		);
		if (pick !== 'Take over here') return;

		if (!(await requestOwnerStandDown(owner))) {
			vscode.window.showWarningMessage(
				`SN ScriptSync: the window hosting the bridge (PID ${owner.pid}) did not release it. ` +
				`Stop ScriptSync there, then start it here.`
			);
			updateScriptSyncStatusBarItem('click to start.');
			return;
		}
		debugLog(`took bridge ownership from pid ${owner.pid}`);
	}

	try {
		await bridgeLifecycle.start();
	} catch (err: any) {
		if (err instanceof BridgeStartAborted) {
			// The user already saw why (or chose it) — no error dialog.
			debugLog(`bridge start aborted: ${err.message}`);
			if (!err.userCancelled) vscode.window.showWarningMessage(`SN ScriptSync: ${err.message}`);
			return;
		}
		vscode.window.showErrorMessage(`SN ScriptSync: bridge failed to start — ${err?.message || err}`);
		return;
	}

	setScopeTree();
	// Views and commands are registered once at activation (see
	// registerQueueViewsAndCommands). Re-registering them here is what made
	// a second start throw "command already exists".

}

function handleCreateRecordResponse(responseJson) {
	auditLog('remote_create_response', {
		success: !!responseJson.success,
		tableName: responseJson?.newRecord?.tableName,
		name: responseJson?.newRecord?.name,
		error: responseJson?.error || null
	});
	// Agent API requests use pendingRegistry for async round-trips.
	if (responseJson?.agentRequestId && resolvePending(responseJson.agentRequestId, responseJson)) {
		return;
	}
	
	// Original logic for file-based creation flow
	if (responseJson.success) {
		vscode.window.showInformationMessage(`Successfully created artifact: ${responseJson.newRecord.name}`);
		
		// Adapt the response to the structure expected by saveFieldAsFile
		const artifactToSave = {
			instance: responseJson.instance,
			table: responseJson.newRecord.tableName,
			sys_id: responseJson.newRecord.sys_id,
			name: responseJson.newRecord.name,
			scope: responseJson.newRecord.scope,
			field: responseJson.newRecord.field || 'script', // Default to script if not provided
			fieldType: responseJson.newRecord.fieldType || 'script', 
			content: responseJson.newRecord.content
		};

		saveFieldAsFile(artifactToSave);

	} else {
		vscode.window.showErrorMessage(`Failed to create artifact: ${responseJson.error}`);
	}
}

/**
 * Ask the current owner to release the bridge, then wait for the ports to go
 * quiet. Purely cooperative: we send a request over the owner's own HTTP API
 * and never signal its process. If it declines or does not answer, ownership
 * stays where it is.
 */
async function requestOwnerStandDown(owner: OwnerLease, timeoutMs = 8_000): Promise<boolean> {
	try {
		const portFile = path.join(os.homedir(), '.sn-scriptsync', 'agent-port.json');
		const descriptor = JSON.parse(fs.readFileSync(portFile, 'utf8'));
		if (descriptor?.pid !== owner.pid || typeof descriptor?.token !== 'string') {
			debugLog('take over: port descriptor does not match the lease holder');
			return false;
		}
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), 3_000);
		try {
			await fetch(`http://127.0.0.1:${descriptor.port}/api`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', 'X-Agent-Token': descriptor.token },
				body: JSON.stringify({ id: 'vscode_takeover', command: 'yield' }),
				signal: controller.signal,
			});
		} finally {
			clearTimeout(timer);
		}
	} catch (err: any) {
		debugLog(`take over request failed: ${err?.message || err}`);
		return false;
	}

	// Wait for the ports to actually free up before we try to bind them.
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (await isPortFree(BROWSER_SAVE_PORT)) return true;
		await new Promise((resolve) => setTimeout(resolve, 150));
	}
	return isPortFree(BROWSER_SAVE_PORT);
}

/**
 * The single authority on whether this window's bridge is running.
 *
 * Every start/stop path — status bar, enable/disable commands, activation,
 * deactivation, the CLI's yield request — goes through this machine, which is
 * what makes repeated or concurrent calls idempotent instead of racing.
 */
const bridgeLifecycle = new BridgeLifecycle({
	transports: {
		start: () => startBridgeTransports(),
		stop: () => stopBridgeTransports(),
	},
	log: (message) => debugLog(message),
	onStateChange: (next) => onBridgeStateChange(next),
});

function onBridgeStateChange(next: LifecycleState): void {
	const running = next === 'running';
	setServerRunningContext(running);
	if (running) {
		updateScriptSyncStatusBarItem('Running');
		return;
	}
	if (next === 'starting') {
		updateScriptSyncStatusBarItem('starting...');
		return;
	}
	if (next === 'stopping') {
		updateScriptSyncStatusBarItem('stopping...');
		return;
	}
	updateScriptSyncStatusBarItem(next === 'failed' ? 'start failed - click to retry.' : 'click to start.');
}

/** Identify the host editor for diagnostics: code, cursor, windsurf, ... */
function currentEditorKind(): string {
	return (vscode.env.appName || 'unknown').toLowerCase().replace(/\s+/g, '-');
}

function buildOwnerLease(): OwnerLease {
	const now = Date.now();
	return {
		pid: process.pid,
		processStartedAt: processStartTime(process.pid, now) ?? now,
		hostKind: 'vscode',
		editorKind: currentEditorKind(),
		workspaceRoot: getWorkspaceRoot() || undefined,
		extensionVersion: extensionContext?.extension?.packageJSON?.version,
		transportApiVersion: AGENT_API_VERSION,
		lastHeartbeatAt: now,
	};
}

/**
 * Claim ownership and keep proving we are alive. The heartbeat is what lets
 * another window distinguish "someone owns this" from "someone crashed holding
 * it" without killing a healthy bridge to find out.
 */
function acquireOwnerLease(): void {
	writeLease(buildOwnerLease());
	if (leaseHeartbeat) clearInterval(leaseHeartbeat);
	leaseHeartbeat = setInterval(() => { void renewOwnerLease(); }, LEASE_HEARTBEAT_MS);
	leaseHeartbeat.unref?.();
}

/**
 * Renew the lease only while the bridge actually serves.
 *
 * A bare `setInterval(writeLease)` proves one thing: JavaScript still runs in
 * this process. That is not the property anyone depends on. A host whose event
 * loop is healthy while its HTTP listener is wedged would renew forever, and
 * another window would politely refuse to take over a bridge that answers
 * nothing — process liveness standing in for bridge liveness, which is the
 * failure this whole module exists to remove.
 *
 * So the heartbeat probes the same endpoint an external consumer would use. A
 * failed probe does not expire the lease; it just stops renewing it. Ownership
 * then lapses on the existing ~3-missed-beat timeout rather than flapping on a
 * single slow response.
 */
async function renewOwnerLease(): Promise<void> {
	try {
		if (!bridgeLifecycle.isRunning) return;
		const port = agentHttpState?.port;
		if (!port) return;
		if (!(await probeBridgeHealth(port))) {
			debugLog('lease not renewed: our own bridge did not answer /api/health');
			return;
		}
		writeLease(buildOwnerLease());
	} catch { /* best effort */ }
}

function releaseOwnerLease(): void {
	if (leaseHeartbeat) {
		clearInterval(leaseHeartbeat);
		leaseHeartbeat = undefined;
	}
	releaseLease();
}

/**
 * Decide whether this window may claim the bridge.
 *
 * A healthy owner keeps the fixed ports; this window becomes a client rather
 * than starting a competing server. Returns the live lease when we must stand
 * down, or undefined when the ports are ours to take.
 */
function findLiveForeignOwner(): OwnerLease | undefined {
	const verdict = evaluateLease(readLease());
	if (verdict.status === 'live') return verdict.lease;
	if (verdict.status === 'stale') {
		debugLog(`ignoring stale bridge lease (pid ${verdict.lease.pid}, ${verdict.reason})`);
	}
	return undefined;
}

/**
 * Raised when a start cannot proceed for a reason the user already knows about
 * (a port held by another window, a takeover they declined). Distinct from a
 * crash: startServers() reports it quietly instead of as an internal error.
 */
class BridgeStartAborted extends Error {
	constructor(message: string, readonly userCancelled = false) {
		super(message);
		this.name = 'BridgeStartAborted';
	}
}

/**
 * Bind the transports. Called ONLY by the lifecycle state machine, never
 * directly — the machine is what guarantees two of these cannot overlap.
 *
 * Must reject on any failure: a resolved promise is taken as proof the bridge
 * is fully up, and anything short of that used to leave listeners bound while
 * the status bar claimed "Running".
 */
/**
 * Make the bridge ports available before anything binds them.
 *
 * This used to run AFTER the HTTP server started, which was fine for the
 * common case and wrong for a takeover: a wedged host holds 1977 and 1978, so
 * the HTTP bind lost 1977 and fell back to an ephemeral port, and freeing 1978
 * a moment later came too late to help. The bridge then served on a port the
 * static connect instructions do not mention until the next restart moved it
 * back.
 */
async function ensureBridgePortsAvailable(): Promise<void> {
	// Port 1978 must be free for the browser save channel. The graceful yield
	// during the Agent API start above handles a healthy standalone bridge; an
	// orphaned one (stale/clobbered port file — e.g. an `snu --mcp` bridge
	// spawned by Claude Desktop) or a foreign process still holds the port at
	// this point. Identify it and ask the user to take the port over instead of
	// failing with "port 1978 is still in use".
	const holder = await findPortListener(BROWSER_SAVE_PORT);
	if (holder) {
		const kind = classifyListener(holder.command);
		if (kind === 'vscode') {
			// An editor window holding the port is normally someone else's healthy
			// bridge: point the user at that window rather than fighting over it.
			//
			// But "holds the port" is not "is serving". A wedged extension host
			// keeps the socket bound while answering nothing, and refusing here
			// unconditionally left the only escape as finding and killing a PID by
			// hand — the exact manual step this release removes. Ask the one
			// authority on the question before refusing.
			const ownership = await resolveBridgeOwnership();
			if (ownership.state === 'live') {
				throw new BridgeStartAborted(
					`Port 1978 is in use by another VS Code/Cursor window (PID ${holder.pid}) running a healthy bridge. Stop ScriptSync in that window first, then click sn-scriptsync to start.`
				);
			}
			const pick = await vscode.window.showWarningMessage(
				`The editor window holding port 1978 (PID ${holder.pid}) is not answering — its bridge looks wedged.`,
				{
					modal: true,
					detail:
						'Reloading or closing that window is the clean fix. If it is unresponsive, ScriptSync can force-stop that extension host to free the port. ' +
						'That ends ScriptSync in that window; unsaved editor changes are not affected.',
				},
				'Force stop and take over'
			);
			if (pick !== 'Force stop and take over') {
				throw new BridgeStartAborted(
					`Start cancelled: port 1978 is still held by PID ${holder.pid}.`,
					true
				);
			}
			const editorFreed = await terminateListener(holder.pid, BROWSER_SAVE_PORT);
			if (!editorFreed) {
				throw new BridgeStartAborted(`Could not free port 1978 — PID ${holder.pid} did not stop.`);
			}
			debugLog(`took port 1978 from unresponsive editor host PID ${holder.pid} (${ownership.state})`);
		} else {
		const shortCmd = (holder.command || '').length > 80 ? `${holder.command.slice(0, 77)}...` : holder.command;
		const desc = kind === 'snu'
			? `a standalone SN Utils bridge (PID ${holder.pid}, typically started by an AI client like Claude Desktop via "snu --mcp")`
			: `${shortCmd ? `"${shortCmd}"` : 'an unknown process'} (PID ${holder.pid})`;
		const pick = await vscode.window.showWarningMessage(
			`ScriptSync needs port 1978 for the browser connection, but it is in use by ${desc}. Stop that process and take over the port?`,
			{ modal: true },
			'Stop and Take Over'
		);
		if (pick !== 'Stop and Take Over') {
			throw new BridgeStartAborted('Start cancelled: port 1978 is still held by another process.', true);
		}
		const freed = await terminateListener(holder.pid, BROWSER_SAVE_PORT);
		if (!freed) {
			throw new BridgeStartAborted(`Could not free port 1978 — PID ${holder.pid} did not stop.`);
		}
		debugLog(`Took over port 1978 from PID ${holder.pid} (${kind}: ${holder.command || 'unknown command'})`);
		}
	}


	// The holder owned both ports. Give 1977 a moment to be released too, so the
	// HTTP server can take the fixed port instead of falling back.
	for (let i = 0; i < 20 && !(await isPortFree(AGENT_API_FIXED_PORT)); i++) {
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
}

async function startBridgeTransports(): Promise<void> {
	const { docsDir: agentRulesSourceDir, workspaceRoot: syncRoot } = bridgeStartContext
		?? { docsDir: '', workspaceRoot: getWorkspaceRoot() || '' };
	// Start the HTTP Agent API (preferred, event-driven) and optionally the
	// legacy file-based transport. Both sit on top of the same dispatcher.
	// This startup also asks a standalone `snu` bridge to yield ports 1977/1978.
	// Wait for that handoff before binding the browser save channel below;
	// otherwise the first WebSocket bind races the graceful shutdown and the
	// save icons remain connected to the standalone process instead of VS Code.
	// Free the ports first: the HTTP server prefers 1977 and silently falls back
	// to an ephemeral port if something still holds it.
	await ensureBridgePortsAvailable();

	try {
		const state = await startAgentHttpServer({
			onLog: (m) => debugLog(m),
			docsDir: agentRulesSourceDir,
			// Without this the port descriptor and /api/health both report an
			// undefined extensionVersion, so `snu status`/`snu doctor` cannot tell
			// which build owns the bridge.
			extensionVersion: extensionContext?.extension?.packageJSON?.version || undefined,
			workspaceRoot: syncRoot,
		});
		agentHttpState = state;
		debugLog(`Agent HTTP API listening on 127.0.0.1:${state.port}`);
		// Surface the live endpoint so users can confirm the HTTP Agent API is up.
		scriptSyncStatusBarItem.tooltip = `sn-scriptsync running\nAgent HTTP API: 127.0.0.1:${state.port}\nToken: ~/.sn-scriptsync/agent-port.json\nDocs: http://127.0.0.1:${state.port}/api/instructions`;
	} catch (err: any) {
		debugLog(`Agent HTTP API failed to start: ${err?.message || err}`);
		vscode.window.showWarningMessage(`SN ScriptSync: Agent HTTP API failed to start: ${err?.message || err}`);
	}

	//Start WebSocket Server
	// Defensive: if a previous instance is somehow still around (e.g. a rapid
	// stop→start), tear it down so we don't try to bind port 1978 twice.
	helperConnection.stop();
	if (wss) {
		try {
			wss.clients.forEach((client) => { try { client.terminate(); } catch { /* ignore */ } });
			wss.close();
		} catch { /* ignore */ }
		wss = undefined;
	}

	wss = new WebSocket.Server({ port: BROWSER_SAVE_PORT, host: '127.0.0.1' });

	// The constructor binds asynchronously. Without awaiting the outcome the
	// start resolved before 1978 was known to be listening, so an EADDRINUSE
	// surfaced only as a stray warning while the status bar already said
	// "Running" — the partial-listener case in the reliability matrix.
	const wsBindResult = new Promise<void>((resolve, reject) => {
		const server = wss;
		const onListening = () => { server.off('error', onError); resolve(); };
		const onError = (err: any) => { server.off('listening', onListening); reject(err); };
		server.once('listening', onListening);
		server.once('error', onError);
	});
	// Without an error handler an EADDRINUSE (port not yet released) is thrown as
	// an uncaught exception and the server silently never starts. Surface it.
	wss.on('error', (err: any) => {
		debugLog(`WebSocket server error: ${err?.message || err}`);
		if (err && err.code === 'EADDRINUSE') {
			updateScriptSyncStatusBarItem('click to start.');
			setServerRunningContext(false);
			vscode.window.showWarningMessage('SN ScriptSync: port 1978 is still in use. Click sn-scriptsync to start again — if something else holds the port, you will be offered to stop it and take over.');
		}
	});
	wss.on('connection', (ws: WebSocket, req) => {

		// `serverRunning` only flips once the lifecycle reaches 'running', which
		// is a few microtasks after the socket starts accepting connections.
		// Accept during 'starting' too, so a helper that reconnects the instant
		// the port opens is not dropped.
		if (!serverRunning && bridgeLifecycle.state !== 'starting') { ws.terminate(); return; }

		// A (re)connect is a natural moment to heal port files another process
		// may have deleted while this bridge stayed alive. Fire-and-forget: the
		// ownership check behind it may probe a foreign bridge over HTTP.
		void reassertPortFiles();

		if (req.headers.origin !== undefined && !/^(chrome-extension|moz-extension|safari-web-extension):\/\/[^/]+$/.test(req.headers.origin)) { // only allow via extension pages like chrome-extension://;
			ws.close(1008, 'Not allowed');
			return;
		}

		// An automatic reconnect never takes over from a live helper tab.
		if (helperConnection.refuseResume(ws, req.url)) return;
		helperConnection.accept(ws);

		// Name this bridge so the helper tab can recognise it after a restart
		// and refresh session tokens on its own. Helpers that predate the hello
		// ignore it.
		try {
			ws.send(JSON.stringify({
				action: 'hostHello',
				protocolVersion: 1,
				hostKind: 'vscode',
				bridgeId: loadBridgeId(),
				features: { sessionRefresh: 1, deployApprovals: 1 },
			}));
		} catch { /* the helper reconnects and gets another hello */ }

		let helperBuildInfo: {
			debuggerAvailable?: boolean;
			proFeatures?: boolean;
			tier?: 'free' | 'pro' | 'trial' | 'enterprise';
			licenseResolved?: boolean;
			capabilities?: Record<string, any>;
			deployApprovals?: unknown[];
			extensionName?: string;
			extensionVersion?: string;
		} | undefined;
		let capabilityMessageSent = false;
		let debugLicenseTimer: ReturnType<typeof setTimeout> | undefined;
		const sendCapabilityMessage = () => {
			if (capabilityMessageSent || !helperConnection.isActive(ws)) return;

			let message: string | undefined;
			capabilityMessageSent = true;
			if (helperBuildInfo?.debuggerAvailable && helperBuildInfo?.proFeatures) {
				const tierLabel = helperBuildInfo.tier === 'enterprise'
					? 'Enterprise'
					: helperBuildInfo.tier === 'trial'
						? 'Trial'
						: 'Pro';
				message = `<span class="promo-star">★</span> <b class="promo-accent">SN Utils Debug + ${tierLabel} connected.</b> Full agent debugging is active: full-page capture, console errors, network responses, native dialogs.`;
			} else if (helperBuildInfo?.debuggerAvailable) {
				message = helperBuildInfo.licenseResolved
					? `<span class="promo-star">★</span> <b class="promo-accent">SN Utils Debug recognized.</b> Activate Pro or start a free trial to unlock full-page capture, console, network and dialogs. <a href="https://snutils.com/trial?utm_source=scriptsync&amp;utm_medium=referral&amp;utm_campaign=browser_debugger&amp;utm_content=debug_edition_connected" target="_blank" class="promo-link">Start free trial →</a>`
					: `<span class="promo-star">★</span> <b class="promo-accent">SN Utils Debug recognized.</b> Confirm Pro, Trial or Enterprise in the extension popup.`;
			}
			// Regular builds get no promo row here: the debugger pointer only
			// appears contextually when an agent actually needs it (cdp.ts).

			if (message) {
				ws.send(JSON.stringify({
					action: 'logMessage',
					source: 'Team SN Utils',
					promo: true,
					message,
				}), function () { });
			}

			// Follow with the agent connect instructions so they're right in the
			// log at connect time. Agent connectivity is a Pro feature: show the
			// snippet for Pro/Trial/Enterprise, a trial invite otherwise. Escape
			// the literal <port>/<token> placeholders or the sanitizer swallows
			// them as tags.
			if (helperBuildInfo?.proFeatures) {
				const snippetHtml = AGENT_CONNECT_SNIPPET
					.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
				ws.send(JSON.stringify({
					action: 'logMessage',
					source: 'ScriptSync',
					message: `<b>Connect an AI agent</b>: copy this prompt into your agent.<pre class="snippet" title="Click to copy">${snippetHtml}</pre>`,
				}), function () { });
			} else if (helperBuildInfo?.licenseResolved) {
				ws.send(JSON.stringify({
					action: 'logMessage',
					source: 'ScriptSync',
					message: `<b>Connect terminal AI agents</b> (Claude Code, Codex) from any directory is a SN Utils Pro feature. Agents inside your editor workspace keep working free. <a href="https://snutils.com/trial?utm_source=scriptsync&amp;utm_medium=referral&amp;utm_campaign=agent_connect" target="_blank" class="promo-link">Start free trial →</a>`,
				}), function () { });
			}
		};
		const capabilityMessageTimer = setTimeout(sendCapabilityMessage, 1500);
		ws.on('close', () => {
			clearTimeout(capabilityMessageTimer);
			if (debugLicenseTimer) clearTimeout(debugLicenseTimer);
		});

		ws.on('message', function incoming(message) {
			if (!helperConnection.isActive(ws)) return;
			let messageJson;
			try {
				messageJson = JSON.parse(message);
			} catch (e) {
				reportMalformedFrame(message, e);
				return;
			}
			try {
				noteHelperLiveInstance(messageJson?.instance);
				if (messageJson?.action === 'helperBuildInfo') {
					helperBuildInfo = {
						...helperBuildInfo,
						debuggerAvailable: messageJson.debuggerAvailable === true,
						capabilities: (messageJson.capabilities && typeof messageJson.capabilities === 'object') ? messageJson.capabilities : undefined,
						extensionName: typeof messageJson.extensionName === 'string' ? messageJson.extensionName : undefined,
						extensionVersion: typeof messageJson.extensionVersion === 'string' ? messageJson.extensionVersion : undefined,
					};
					connectedHelperInfo = { ...helperBuildInfo };
					nowSdkConnectionChanged.fire();
					clearTimeout(capabilityMessageTimer);
					if (helperBuildInfo.debuggerAvailable) {
						debugLicenseTimer = setTimeout(sendCapabilityMessage, 3000);
					} else {
						sendCapabilityMessage();
					}
					return;
				}
				if (messageJson?.action === 'helperDeployApprovals') {
					helperBuildInfo = { ...helperBuildInfo, deployApprovals: Array.isArray(messageJson.approvals) ? messageJson.approvals : [] };
					connectedHelperInfo = { ...helperBuildInfo };
					return;
				}
                if (messageJson?.action === 'helperUsageInfo') {
                    if (helperBuildInfo?.capabilities?.usageMetrics === 1) {
                        helperBuildInfo.capabilities.usageSession = typeof messageJson.usageSession === 'string'
                            && messageJson.usageSession.length <= 64 ? messageJson.usageSession : '';
                        // Sent with every change of the setting, so no reconnect is needed.
                        helperBuildInfo.capabilities.usageMode = usageModeOf(messageJson.usageMode);
                    }
                    return;
                }
				if (messageJson?.action === 'helperLicenseInfo') {
					const tier = ['free', 'pro', 'trial', 'enterprise'].includes(messageJson.tier)
						? messageJson.tier
						: 'free';
					helperBuildInfo = {
						...helperBuildInfo,
						proFeatures: messageJson.proFeatures === true,
						tier,
						licenseResolved: true,
					};
					connectedHelperInfo = { ...helperBuildInfo };
					nowSdkConnectionChanged.fire();
					// External-agent connectivity (the well-known global port
					// file that lets Claude Code/Codex/terminal tools connect
					// from any directory) is Pro. Workspace agent workflows
					// stay free via the .vscode/ port file.
					setGlobalPortFileEnabled(helperBuildInfo.proFeatures === true);
					if (debugLicenseTimer) clearTimeout(debugLicenseTimer);
					sendCapabilityMessage();
					return;
				}
				// The answer to an editor save (see trackSave). Handled before the
				// generic error path so a failed save marks its own file in the
				// queue instead of dirtying whatever editor happens to be active.
				if (messageJson?.action === 'saveResult') {
					handleSaveResult(messageJson);
					return;
				}
				// Errors that belong to an Agent API round-trip carry an
				// agentRequestId and are surfaced to the calling command via the
				// pending registry below. Skip the global popup / queue-pause /
				// _last_error path for those so a single agent REST failure
				// doesn't spam the UI or clobber the shared error file.
				if (messageJson.hasOwnProperty('error') && !messageJson.agentRequestId && !messageJson.scopeRequestId) {
					auditLog('remote_result_error', { action: messageJson?.action || 'unknown', detail: messageJson.error?.detail || null, instance: readErrorInstance(messageJson)?.name || null });
					let errorDetail = '';
					const rawDetail = messageJson.error?.detail;
					if (rawDetail) {
						const code = inferCodeFromMessage(rawDetail);
						switch (code) {
							case 'E_ACL':
								errorDetail = 'ACL Error, try changing scope in the browser';
								break;
							case 'E_TOKEN_EXPIRED':
								errorDetail = 'Could not sync file, no valid token. Try typing the slashcommand /token in a active browser session and retry.';
								break;
							default:
								errorDetail = rawDetail;
						}
					} else {
						errorDetail = JSON.stringify(messageJson, null, 2);
					}

					// Relay error to Agent API - _last_error.json in the erroring
					// instance folder (every folder for untagged helper errors)
					relayErrorToAgent(errorDetail, messageJson);

					// Pause queue on error if there are pending files
					if (pendingFiles.size > 0) {
						pauseQueueOnError(errorDetail);
					} else {
						vscode.window.showErrorMessage("Error while saving file: " + errorDetail);
					}
					
					if (window.activeTextEditor?.document) {
						markFileAsDirty(window.activeTextEditor.document);
					}
				}

			// start new methods to replace webserver with websocket
			if (messageJson?.instance) {
				let previous: any;
				try { previous = eu.getInstanceSettings(messageJson.instance.name); } catch { /* A fresh session can replace unreadable settings. */ }
				const sessionChanged = previous?.url !== messageJson.instance.url || previous?.g_ck !== messageJson.instance.g_ck;
				eu.writeInstanceSettings(messageJson.instance);
				if (sessionChanged) nowSdkConnectionChanged.fire();
			}
			if (messageJson?.action == 'saveFieldAsFile')
				saveFieldAsFile(messageJson);
			else if (messageJson?.action == 'createRecordResponse')
				handleCreateRecordResponse(messageJson);
			else if (messageJson?.action == 'saveWidget')
				saveWidget(messageJson);
			else if (messageJson?.action == 'linkAppToVSCode')
				linkAppToVSCode(messageJson);
			else if (messageJson?.action == 'tableStructureResponse')
				handleTableStructureResponse(messageJson);
			else if (messageJson?.action == 'checkNameExistsResponse')
				handleCheckNameExistsResponse(messageJson);
			else if (messageJson?.action == 'agentParentOptionsResponse')
				handleAgentParentOptionsResponse(messageJson);
			else if (messageJson?.action == 'agentQueryRecordsResponse')
				handleAgentQueryRecordsResponse(messageJson);
			else if (messageJson?.action == 'agentCodeSearchResponse')
				handleAgentCodeSearchResponse(messageJson);
			else if (messageJson?.action == 'screenshotResponse')
				handleScreenshotResponse(messageJson);
			else if (messageJson?.action == 'uploadAttachmentResponse')
				handleUploadAttachmentResponse(messageJson);
			else if (messageJson?.action == 'activateTabResponse')
				handleActivateTabResponse(messageJson);
			else if (messageJson?.action == 'runSlashCommandResponse')
				handleRunSlashCommandResponse(messageJson);
			else if (messageJson?.action == 'switchContextResponse')
				handleSwitchContextResponse(messageJson);
			else if (messageJson?.action === 'reviewResponse') {
				if (messageJson.approved === false) {
					pendingRegistry.reject(
						messageJson.agentRequestId,
						'E_USER_REJECTED',
						messageJson.userFeedback ? `Execution rejected by developer: "${messageJson.userFeedback}"` : 'Execution rejected by developer in browser helper tab',
						{ userFeedback: messageJson.userFeedback, reviewId: messageJson.reviewId }
					);
				} else {
					// From here the helper runs the command (or hands it back with
					// approvedNotExecuted), so get_review_result stops saying it
					// awaits approval (issue #163).
					markReviewRunning(messageJson.reviewId);
					// The review window was spent on the decision; the approved
					// command gets a fresh window to run in.
					pendingRegistry.extend(messageJson.agentRequestId, pendingRegistry.APPROVED_EXECUTION_TIMEOUT_MS);
					broadcastToHelperTab({
						action: 'executeApproved',
						reviewId: messageJson.reviewId,
						nonce: messageJson.nonce,
						payloadHash: messageJson.payloadHash,
						agentRequestId: messageJson.agentRequestId,
					});
				}
			}
			else if ((messageJson?.agentRequestId || messageJson?.scopeRequestId) && resolvePending(messageJson.agentRequestId || messageJson.scopeRequestId, messageJson)) {
				// Already resolved into a pending Agent API request.
			}
			else if (messageJson.action === 'helperGatesUpdated') {
				const gates = messageJson.gates;
				let origin = '';
				try {
					if (typeof messageJson.instanceOrigin === 'string') origin = new URL(messageJson.instanceOrigin).origin.toLowerCase();
				} catch {}
				const revision = typeof messageJson.revision === 'number' ? Math.floor(messageJson.revision) : NaN;
				const validMode = (v: any) => v === 'off' || v === 'auto' || v === 'approve';
				const valid = !!origin && Number.isSafeInteger(revision) && revision >= 1 &&
					gates && typeof gates === 'object' && HELPER_GATE_KEYS.every((k) => validMode(gates[k]));
				if (valid) {
					const prevRevision = helperInstanceGateRevisions.get(origin);
					if (prevRevision === undefined || revision > prevRevision) {
						const snapshot: Record<string, any> = {};
						for (const k of HELPER_GATE_KEYS) snapshot[k] = gates[k];
						for (const k of HELPER_OPTIONAL_GATE_KEYS) if (validMode(gates[k])) snapshot[k] = gates[k];
						helperInstanceGates.set(origin, snapshot);
						helperInstanceGateRevisions.set(origin, revision);
					}
				}
			}
			else if (messageJson?.instance && !messageJson?.action)
				refreshedToken(messageJson);
			// end new methods to replace webserver with websocket

			else if (messageJson.action == "requestAppMeta") {
				setScopeTreeView(messageJson);
			}
			else if (messageJson.action == "writeInstanceSettings") {
				eu.writeInstanceSettings(messageJson.instance);
			}
            else if (messageJson.action == "responseFromBackgroundScript") {
                writeResponseToWebViewPanel(messageJson);
            }
			else if (messageJson.hasOwnProperty('actionGoal')) {
				if (messageJson.actionGoal == 'resolveScopeForSave') {
					handleResolveScopeForSave(messageJson);
				}
				else if (messageJson.actionGoal == 'getCurrent') {
					eu.writeFile(messageJson.fileName, messageJson.result[messageJson.fieldName], true, function () { });
				}
				else if (messageJson.actionGoal == 'writeInstanceMetaData') {
					writeInstanceMetaData(messageJson);
				}
				// else if (messageJson.actionGoal == 'writeInstanceScriptFields') {
				// 	writeInstanceScriptFields(messageJson);
				// }
				// else if (messageJson.actionGoal == 'writeInstanceMetaDataTables') {
				// 	writeInstanceMetaDataTables(messageJson);
				// }
				else if (messageJson.actionGoal == 'writeInstanceScope') {
					writeInstanceScope(messageJson);
				}
				else if (messageJson.actionGoal == 'writeInstanceMetaDataScope') {
					void writeInstanceMetaDataScope(messageJson).catch(error => vscode.window.showErrorMessage(`Scope load failed: ${error.message}`));
				}
				else if (messageJson.actionGoal == 'writeTableFields') {
					void writeTableFields(messageJson).catch(error => vscode.window.showErrorMessage(`Scope load incomplete: ${error.message}`));
				}
				else {
					saveRequestResponse(messageJson);
				}

			}
			else {
				saveRequestResponse(messageJson); //fallback for older version of browser extension
			}
			} catch (e) {
				console.error('WebSocket message handler error:', e);
				debugLog(`WebSocket message handler error: ${e}`);
				// Don't let errors break the WebSocket connection
			}
		});

		// send immediately a feedback to the incoming connection
		ws.send('["Connected to VS Code ScriptSync WebSocket"]', function () { });
		ws.send(JSON.stringify({
			action: 'bannerMessage',
			message: `AI Agent Bridge active: connect agents via the @snutils/snu CLI or MCP tools; high-risk commands go through the review queue. HTTP API on 127.0.0.1 (port 1977).`,
			class: 'alert alert-primary',
		}), function () { });

	});

	// Only now is the bridge genuinely up on both ports.
	await wsBindResult;
	acquireOwnerLease();
}

/**
 * Editor commands and tree views are registered ONCE, at activation.
 *
 * They used to live inside startServers(), so a second start — a status-bar
 * double-click, an enable command, a reload, or simply a second editor window
 * activating against the same workspace — threw
 * `command 'extension.syncNow' already exists` and aborted the start half-way,
 * leaving listeners bound to a bridge that never finished coming up. That is
 * the 2026-08-29 incident.
 *
 * Nothing here touches a socket: these handlers act on the pending-save queue,
 * which exists whether or not the bridge is running.
 */
function registerQueueViewsAndCommands(context: vscode.ExtensionContext): void {
	if (queueViewsRegistered) return;
	queueViewsRegistered = true;

	const reg = (id: string, handler: (...args: any[]) => any) => {
		context.subscriptions.push(vscode.commands.registerCommand(id, handler));
	};

	const infoTreeViewProvider = new InfoTreeViewProvider();
	context.subscriptions.push(vscode.window.registerTreeDataProvider("infoTreeView", infoTreeViewProvider));
	context.subscriptions.push(...new NowSdkTreeViewProvider(() => nowSdkDeployDeps()).register());

	queueProvider = new QueueTreeViewProvider();
	const queueView = vscode.window.createTreeView("queueTreeView", {
		treeDataProvider: queueProvider
	});
	queueProvider.setView(queueView);
	
	// Set up Sync Now callback. flushStagedCreates() synchronously pulls staged
	// create files out of the queue (and captures their edited content) before
	// processPendingFiles() runs, so creates are replayed via their full payload
	// rather than processed as lossy file-creates.
	queueProvider.setSyncNowCallback(() => {
		flushStagedCreates();
		processPendingFiles('queue_sync');
	});

	// Register Sync Now command
	reg('extension.syncNow', () => {
		if (pendingFiles.size > 0 || agentStagedCreates.size > 0) {
			queueProvider.syncNow();
		} else {
			vscode.window.showInformationMessage('No pending files to sync.');
		}
	});

	// Register Pause command
	reg('extension.pauseQueue', () => {
		const settings = vscode.workspace.getConfiguration('sn-scriptsync');
		const debounceSeconds = (settings.get('externalChanges.syncDelay') as number) ?? 0;
		const monitorFileChanges = (settings.get('externalChanges.monitorFileChanges') as boolean) ?? true;
		if (!monitorFileChanges || debounceSeconds <= 0) {
			vscode.window.showInformationMessage('Auto-sync is disabled. Enable monitoring and set syncDelay > 0 to use Pause/Resume.');
			return;
		}

		if (pendingFiles.size === 0) {
			vscode.window.showInformationMessage('No pending files to pause.');
			return;
		}
		
		queueProvider.togglePause();
		vscode.commands.executeCommand('setContext', 'sn-scriptsync.queuePaused', true);
		
		if (globalDebounceTimer) {
			clearTimeout(globalDebounceTimer);
			globalDebounceTimer = undefined;
		}
		vscode.window.showInformationMessage('Queue paused. Files will not sync until resumed.');
	});

	// Register Resume command
	reg('extension.resumeQueue', () => {
		const settings = vscode.workspace.getConfiguration('sn-scriptsync');
		const debounceSeconds = (settings.get('externalChanges.syncDelay') as number) ?? 0;
		const monitorFileChanges = (settings.get('externalChanges.monitorFileChanges') as boolean) ?? true;
		if (!monitorFileChanges || debounceSeconds <= 0) {
			vscode.window.showInformationMessage('Auto-sync is disabled. Use "Sync Now" to sync pending files.');
			return;
		}

		if (pendingFiles.size === 0) {
			vscode.window.showInformationMessage('No pending files to resume.');
			return;
		}
		
		queueProvider.togglePause();
		vscode.commands.executeCommand('setContext', 'sn-scriptsync.queuePaused', false);
		
		// Resume: restart the timer with remaining time
		const DEBOUNCE_DELAY = debounceSeconds * 1000;
		
		globalDebounceTimer = setTimeout(() => {
			processPendingFiles('queue_auto_sync');
		}, DEBOUNCE_DELAY);
		
		vscode.window.showInformationMessage('Queue resumed. Files will sync when timer expires.');
	});

	// Register Remove from Queue command
	reg('extension.removeFromQueue', (item: any) => {
		if (item && item.filePath) {
			if (syncTracker.isInFlight(item.filePath)) {
				vscode.window.showInformationMessage('This file is waiting for the instance to confirm its save.');
				return;
			}
			// Reject: drop from the queue + staged-create bookkeeping AND undo the
			// materialised file (delete a create we wrote; restore an update we
			// overwrote). Ordinary user-queued files are only de-queued.
			discardReviewFile(item.filePath);
			
			// If queue is now empty, clear the timer
			if (pendingFiles.size === 0 && globalDebounceTimer) {
				clearTimeout(globalDebounceTimer);
				globalDebounceTimer = undefined;
			}
		}
	});

	// Sync (approve) a single pending file
	reg('extension.syncQueuedFile', (item: any) => {
		if (item && item.filePath) {
			syncQueuedFile(item.filePath);
		}
	});

	// Open/activate a pending file in the editor
	reg('extension.openQueuedFile', async (item: any) => {
		try {
			const filePath: string | undefined = item?.filePath;
			if (!filePath) {
				return;
			}

			const uri = vscode.Uri.file(filePath);
			await vscode.window.showTextDocument(uri, { preview: false, preserveFocus: false });
		} catch (e) {
			console.error('Failed to open pending file:', e);
			debugLog(`Failed to open pending file: ${e}`);
			vscode.window.showErrorMessage('Failed to open pending file.');
		}
	});

	// Clear all pending files from the queue (with confirmation)
	reg('extension.clearQueue', async () => {
		const total = pendingFiles.size;
		if (total === 0) {
			vscode.window.showInformationMessage('No pending files to clear.');
			return;
		}

		const confirm = await vscode.window.showWarningMessage(
			`Clear all ${total} pending sync${total !== 1 ? 's' : ''}?`,
			{ modal: true },
			'Clear all'
		);

		if (confirm !== 'Clear all') {
			return;
		}

		// Reject everything: undo each staged file on disk (delete creates, restore
		// overwritten updates) before emptying the queue. Non-agent files are left
		// on disk untouched.
		for (const fp of Array.from(pendingFiles)) undoReviewFile(fp);
		pendingFiles.clear();
		heldSaves.clear();
		clearStagedCreates();
		// Answers for saves still in flight are ignored from here on.
		syncTracker.clear();
		saveConfirmTimers.forEach(timer => clearTimeout(timer));
		saveConfirmTimers.clear();
		deferredPushes.clear();
		queueProvider.clearQueue();

		// Reset paused context + timers
		vscode.commands.executeCommand('setContext', 'sn-scriptsync.queuePaused', false);
		if (globalDebounceTimer) {
			clearTimeout(globalDebounceTimer);
			globalDebounceTimer = undefined;
		}
	});
}

/**
 * Release the transports. Called ONLY by the lifecycle state machine.
 *
 * Must tolerate a partial start: a failed bind calls straight into here to
 * release whatever did come up.
 */
function stopServers(): Promise<void> {
	return bridgeLifecycle.stop();
}

async function stopBridgeTransports(): Promise<void> {
	// `wss.close()` only stops accepting NEW connections — it leaves existing
	// sockets (the connected helper tab) open, which keeps port 1978 bound and
	// makes the next startServers() fail with EADDRINUSE. Terminate the clients
	// first so the port is actually released and the server can start again.
	pendingRegistry.rejectAll('E_SERVER_NOT_RUNNING', 'ScriptSync server stopped.');
	helperConnection.stop();
	if (wss) {
		try {
			wss.clients.forEach((client) => { try { client.terminate(); } catch { /* ignore */ } });
			wss.close();
		} catch (e) {
			debugLog(`stopBridgeTransports: error closing WebSocket server: ${e}`);
		}
		wss = undefined;
	}
	stopAgentHttpServer(agentHttpState).catch(() => { /* ignore */ });
	agentHttpState = undefined;
	// Staged agent creates can't be replayed once the bridge is down — drop their
	// bookkeeping. The materialised files stay on disk (and in the queue) as plain
	// local edits the user can keep or discard.
	clearStagedCreates();
	reportedUnresolvedScopes.clear();
	connectedHelperInfo = null;
	helperInstanceGates.clear();
	helperInstanceGateRevisions.clear();
	if (scriptSyncStatusBarItem) scriptSyncStatusBarItem.tooltip = undefined;
	releaseOwnerLease();
}

// Where saves land when their scope sys_id can't be turned into a scope name:
// the app was uninstalled, the instance was cloned/rebuilt with new sys_ids, or
// sys_scope isn't readable with the current user's roles. Parking the file here
// beats the previous behaviour of dropping the save without a word.
const UNRESOLVED_SCOPE_FOLDER = 'unknown_scope';

// One warning per instance+scope, so a scope that stays unreadable doesn't nag
// on every keystroke-triggered save.
const reportedUnresolvedScopes: Set<string> = new Set();

function reportUnresolvedScope(instance: any, scopeId: string, table: string, sysId: string) {
	const instanceName = instance?.name || 'unknown instance';
	debugLog(`Scope ${scopeId} unresolved on ${instanceName} for ${table}/${sysId}; saved under ${UNRESOLVED_SCOPE_FOLDER}`);
	auditLog('scope_unresolved', { instance: instanceName, scope: scopeId, table, sys_id: sysId });

	const key = `${instanceName}:${scopeId}`;
	if (reportedUnresolvedScopes.has(key)) return;
	reportedUnresolvedScopes.add(key);
	vscode.window.showWarningMessage(
		`sn-scriptsync: could not resolve application scope ${scopeId} on ${instanceName}. ` +
		`The scope record no longer exists or sys_scope isn't readable with your roles. ` +
		`Files were saved under "${UNRESOLVED_SCOPE_FOLDER}".`
	);
}

function requestInstanceScope(instance, scopeId) {

	var filePath = getWorkspaceRoot() + nodePath.sep + instance.name + nodePath.sep;

	let requestJson = <any>{};
	requestJson.action = 'requestRecords';
	requestJson.actionGoal = 'writeInstanceScope'
	requestJson.instance = instance;
	requestJson.filePath = filePath + 'scopes.json';
	requestJson.tableName = 'sys_scope';
	requestJson.displayValueField = 'scope';
	requestJson.queryString = `sysparm_fields=sys_id,scope&sysparm_query=sys_id=${scopeId}&sysparm_no_count=true`;
	requestRecords(requestJson);

}


// A custom application built in the Global scope (#169) has scope name "global"
// but its own sys_id: its files carry sys_scope=<app sys_id>, exactly like a
// scoped app. The folder alone can't identify the app, so use the current
// record's sys_scope first and ask only when that lookup cannot resolve it.
async function pickGlobalApplication(instance: any): Promise<{ sysId: string; name: string } | undefined> {
	const found = await readAllPages(scopePageFetcher(instance), 'sys_scope', 'scope=global^sys_class_name=sys_app^ORDERBYname', 'sys_id,name');
	const apps = found.rows
		.map(row => ({ sysId: scalar(row.sys_id), name: scalar(row.name) }))
		.filter(app => /^[0-9a-f]{32}$/i.test(app.sysId));
	if (!apps.length) {
		vscode.window.showWarningMessage(
			`No custom applications in the Global scope were found on ${instance.name}. ` +
			`Load Scope loads one application; the Global scope as a whole is too large to load.`
		);
		return undefined;
	}
	const picked = await vscode.window.showQuickPick(
		apps.map(app => ({ label: app.name || app.sysId, description: app.sysId, app })),
		{ title: 'Load Scope: Global application', placeHolder: 'Select the Global application to load', matchOnDescription: true }
	);
	return picked?.app;
}

async function globalApplicationForArtifact(scriptObj: any): Promise<{ sysId: string; name: string } | undefined> {
	if (typeof scriptObj.tableName !== 'string' || !/^[a-zA-Z0-9_]+$/.test(scriptObj.tableName) ||
		typeof scriptObj.sys_id !== 'string' || !/^[0-9a-f]{32}$/i.test(scriptObj.sys_id)) return undefined;
	const recordId = scriptObj.sys_id.toLowerCase();
	const fetchPage = scopePageFetcher(scriptObj.instance);
	const queryOptions = {
		sysparm_limit: '1', sysparm_display_value: 'false',
		sysparm_exclude_reference_link: 'true', sysparm_no_count: 'true',
	};
	try {
		const records = await fetchPage(scriptObj.tableName, {
			...queryOptions, sysparm_query: `sys_id=${recordId}`, sysparm_fields: 'sys_id,sys_scope',
		});
		const record = records.rows.length === 1 ? records.rows[0] : undefined;
		if (scalar(record?.sys_id).toLowerCase() !== recordId) return undefined;
		const appId = scalar(record.sys_scope).toLowerCase();
		if (!/^[0-9a-f]{32}$/.test(appId)) return undefined;
		const apps = await fetchPage('sys_scope', {
			...queryOptions, sysparm_query: `sys_id=${appId}^scope=global^sys_class_name=sys_app`,
			sysparm_fields: 'sys_id,name,scope,sys_class_name',
		});
		const app = apps.rows.length === 1 ? apps.rows[0] : undefined;
		if (scalar(app?.sys_id).toLowerCase() !== appId || scalar(app?.scope) !== 'global' ||
			scalar(app?.sys_class_name) !== 'sys_app') return undefined;
		return { sysId: appId, name: scalar(app.name) || appId };
	} catch {
		// An unreadable record or application still permits an explicit choice.
		return undefined;
	}
}

function requestScopeArtifacts(includeEmpty = false, scriptObj = null, showWarning = true) {
	if (scopeLoadActive) { eu.showMessage("A scope load is already in progress.", 3000); return; }

	if (scriptObj === null){
		scriptObj = true;
		let editor = vscode.window?.activeTextEditor;
		if (editor)
			scriptObj = eu.fileNameToObject(editor.document);
	
		if (scriptObj === true) {
			if (showWarning)
				eu.showMessage("Please open a scope file to load matching scope tree",3000);
			return; //not a valid file
		} 
	}

	if (scriptObj === true) return; //not a valid file 

	scopeLoadActive = true;
	void (async () => {
		try {
			let scopeSysId = String(scriptObj.scope || '');
			let scopeLabel = scriptObj.scopeLabel || '';
			if (scriptObj.scopeName === 'global' && !/^[0-9a-f]{32}$/i.test(scopeSysId)) {
				const app = await globalApplicationForArtifact(scriptObj) || await pickGlobalApplication(scriptObj.instance);
				if (!app) return;
				scopeSysId = app.sysId;
				scopeLabel = app.name;
			}

			eu.showMessage("Loading scope artifacts started...", 2000);

			var basePath = getWorkspaceRoot() + nodePath.sep + scriptObj.instance.name + nodePath.sep;
			var scopePath = basePath + scriptObj.scopeName + nodePath.sep ;

			//first request fields
			let requestJson = <any>{};
			requestJson.action = 'requestRecords';
			requestJson.instance = scriptObj.instance;

			//test scope application files
			requestJson.actionGoal = 'writeInstanceMetaDataScope';
			requestJson.includeEmpty = includeEmpty;
			requestJson.filePath = scopePath + 'scope.json';
			requestJson.scopeName = scriptObj.scopeName;
			requestJson.scopeSysId = scopeSysId;
			requestJson.scopeLabel = scopeLabel;
			requestJson.tableName = 'sys_metadata';
			const query = 'sys_scope='+ scopeSysId +'^sys_class_name!=sys_metadata_delete^sys_update_name!=NULL^ORDERBYDESCsys_class_name^ORDERBYsys_id';
			const fetchPage = scopePageFetcher(scriptObj.instance);
			const discovery = await readAllPages(fetchPage, 'sys_metadata', query, 'sys_class_name,sys_name,sys_id,sys_updated_on');
			await writeInstanceMetaDataScope({ ...requestJson, results: discovery.rows, discoveryComplete: discovery.complete, discoveryWarnings: discovery.warnings });
		} catch (error: any) {
			vscode.window.showErrorMessage(`Scope load incomplete: ${error.message}`);
		} finally { scopeLoadActive = false; }
	})();

}

function requestInstanceMetaData(showWarning = false) {

	let scriptObj:any = true;
	let editor = vscode.window?.activeTextEditor;
	if (editor)
		scriptObj = eu.fileNameToObject(editor.document);

	if (scriptObj === true) {
		if (showWarning)
			eu.showMessage("Please open a scope file to load matching scope data",3000);
		return; //not a valid file
	} 

	var filePath = getWorkspaceRoot() + nodePath.sep + scriptObj.instance.name + nodePath.sep;

	//first request tablemnames
	let requestJson = <any>{};
	requestJson.action = 'requestRecords';
	requestJson.actionGoal = 'writeInstanceMetaData'
	requestJson.instance = scriptObj.instance;
	requestJson.filePath = filePath + 'tablenames.d.ts';
	requestJson.tableName = 'sys_db_object';
	requestJson.displayValueField = 'name';
	requestJson.queryString = 'sysparm_query=nameNOT LIKE00^sys_update_nameISNOTEMPTY^ORDERBYname&sysparm_fields=name&sysparm_no_count=true';
	requestRecords(requestJson);

	//second properies
	requestJson.filePath = filePath + 'properties.d.ts';
	requestJson.tableName = 'sys_properties';
	requestJson.queryString = 'sysparm_query=ORDERBYname&sysparm_fields=name&sysparm_no_count=true';
	requestRecords(requestJson);

}


function writeInstanceMetaData(messageJson) {

	let tableToType = {
		"sys_db_object" : "InstanceTableNames",
		"sys_properties" : "InstanceProperties"
	}

	let content = "declare type " + (tableToType[messageJson.tableName] || "unknown") + " = \n";
	for (let row of messageJson.results) {
		content += ` | "${row.name}" ` + '\n';
	}
	eu.writeFile(messageJson.filePath, content, false, function () { });
}




function scopePageFetcher(instance: any): FetchPage {
	return async (table, query) => {
		if (!helperConnection.connected) throw new Error('Open the SN Utils helper tab and retry.');
		const id = `scope_${randomUUID()}`;
		const responsePromise = pendingRegistry.register<any>({ id, command: 'load_scope', instanceFolder: path.join(getWorkspaceRoot(), instance.name), timeoutMs: 70_000 });
		requestRecords({ action: 'requestRecords', scopeRequestId: id, instance, tableName: table, queryString: new URLSearchParams(query).toString() });
		const response = await responsePromise;
		if (response.success === false || !Array.isArray(response.results)) throw new Error(response.error || `Invalid response from ${table}`);
		return { rows: response.results, pagination: response.pagination };
	};
}

function writeScopeFile(file: string, content: string): Promise<void> {
	return new Promise((resolve, reject) => eu.writeFile(file, content, false, error => error ? reject(error) : resolve()));
}

async function writeInstanceMetaDataScope(messageJson){

	let basePath = getWorkspaceRoot() + nodePath.sep + messageJson.instance.name + nodePath.sep;
	let scopes = eu.getFileAsJson(basePath + 'scopes.json');
	// The caller's sys_id wins: scopes.json keys on scope name, and every Global
	// application shares the name "global".
	let scope = messageJson.scopeSysId || scopes[messageJson.scopeName];

	// always read the correct file here to be sure we dont use it from diffrent instance or scope.
	metaDataRelations = eu.getFileAsJson(path.join(__filename, '..', '..', 'resources', 'metaDataRelations.json'));

	const uniqueScopeTables = [...new Set<string>(messageJson.results.map(item => String(item.sys_class_name)))].filter(name => /^[a-zA-Z0-9_]+$/.test(name));
	const fetchPage = scopePageFetcher(messageJson.instance);
	const schema = await discoverScopeFields(uniqueScopeTables, metaDataRelations.tableFields, fetchPage);
	const scopeCodeTables = uniqueScopeTables.filter(table => Object.keys(schema.definitions[table]?.codeFields || {}).length > 0);
	metaDataRelations.tableFields = schema.definitions;
	const loadReport = {
		complete: messageJson.discoveryComplete === true && !(messageJson.discoveryWarnings || []).length && schema.warnings.length === 0,
		metadataRecords: messageJson.results.length,
		filesWritten: 0, skippedEmpty: 0, skippedUnreadable: 0,
		skippedTables: uniqueScopeTables.filter(table => !scopeCodeTables.includes(table)).map(table => ({ table, reason: schema.warnings.some(w => w.startsWith(`${table}:`)) ? 'dictionary_unavailable' : 'no_scriptable_fields' })),
		warnings: [...(messageJson.discoveryWarnings || []), ...schema.warnings],
	};

	let tree = {};
	messageJson.results.forEach(rec => {
		if (scopeCodeTables.includes(String(rec.sys_class_name))) {
			let cat = metaDataRelations.tableFields[rec.sys_class_name]?.group || 'other'
			if (!tree[cat]) tree[cat] = { type : "tables", tables : {}};
			if (!tree[cat].tables[rec['sys_class_name']]) tree[cat].tables[rec['sys_class_name']] = { type : "records", records : {}};
			tree[cat].tables[rec['sys_class_name']].records[rec['sys_id']] =
				  { name : rec.sys_name, updated: rec.sys_updated_on , 
					codeFields : metaDataRelations.tableFields[rec['sys_class_name']]?.codeFields,
					referenceFields : {}
			}
		};


	})

	scopeTableResponseCount = 0; //initialize the response counter
	scopeLoadCounts = {};
	scopeJson = {
		scopeMeta : {
			name :  messageJson.scopeName,
			sysId : scope,
			...(messageJson.scopeLabel ? { label : messageJson.scopeLabel } : {})
		},
		scopeTree : tree,
		tableDefinitions: schema.definitions,
		loadReport,
	}


	let strObj = JSON.stringify({ ...scopeJson, loadReport: { ...loadReport, complete: false, status: 'loading' } }, null, 2);
	await writeScopeFile(messageJson.filePath, strObj);

	if (!scopeCodeTables.length) {
		await writeScopeFile(messageJson.filePath, JSON.stringify(scopeJson, null, 2));
		setScopeTree();
		eu.showMessage(`Scope load ${loadReport.complete ? 'finished' : 'incomplete'}: no scriptable tables found; ${loadReport.skippedTables.length} tables skipped. See scope.json for details.`, 6000);
		return;
	}
	for (const table of scopeCodeTables) {

		if (metaDataRelations.tableFields[table]?.codeFields){ 

			let requestJson = <any>{};
			requestJson.action = 'requestRecords';
			requestJson.actionGoal = 'writeTableFields';
			requestJson.scopeName = messageJson.scopeName;
			requestJson.instance = messageJson.instance;
			requestJson.includeEmpty = messageJson.includeEmpty;
			requestJson.basePath = basePath;
			requestJson.scopeFilePath = messageJson.filePath + '';
			requestJson.filePath = basePath + messageJson.scopeName + nodePath.sep + table + nodePath.sep;
			requestJson.tableName = table;
			requestJson.scopeTableRequestCount = scopeCodeTables.length;
			requestJson.displayValueField = 'sys_name';
			requestJson.fields = Object.keys({...metaDataRelations.tableFields[table].codeFields, ...metaDataRelations.tableFields[table].referenceFields});
			let rows: any[] = [];
			try {
				const result = await readAllPages(fetchPage, table, `sys_scope=${scope}^sys_class_name=${table}^ORDERBYsys_id`, `sys_name,sys_id,${requestJson.fields}`);
				loadReport.complete = loadReport.complete && result.complete && result.warnings.length === 0;
				loadReport.warnings.push(...result.warnings);
				rows = result.rows;
			} catch (error: any) {
				loadReport.complete = false;
				loadReport.warnings.push(`${table}: download failed: ${error.message}`);
			}
			await writeTableFields({ ...requestJson, results: rows });
		}

	}

}


async function writeTableFields(messageJson) {

	if (!metaDataRelations)
		metaDataRelations = eu.getFileAsJson(path.join(__filename, '..', '..', 'resources', 'metaDataRelations.json'));
	let scopeMappingFile = messageJson.filePath + '_map.json';
	let nameToSysId = eu.writeOrReadNameToSysIdMapping(scopeMappingFile);

	for (const record of messageJson.results) {


		
		record.sys_name = String(record.sys_name || record.sys_id);
		let cleanName = record.sys_name.replace(/[^a-z0-9\._\-+]+/gi, '').replace(/\./g, '-') || record.sys_id + '';
		// If this file was synced before, use whatever name is in the _map.json
		cleanName = Object.keys(nameToSysId).find(fileName => nameToSysId[fileName] === record.sys_id) ?? cleanName
		if (nameToSysId[cleanName] && nameToSysId[cleanName] != record.sys_id){
			cleanName = cleanName + ("-" + record.sys_id.slice(0,2) + record.sys_id.slice(-2)).toUpperCase(); //if mapping already exist add first and last 2 chars of the syid to the filename
		}
		let dispVal = record.sys_name.toLowerCase().replaceAll(" ","_"); //must be checked..
		
		//the configured tables will get a distinct folder containing the files.
		let isFolderRecordTable = Constants.FOLDERRECORDTABLES.includes(messageJson.tableName);
		let separtorCharacter = (isFolderRecordTable) ? nodePath.sep : ".";

		let codeFields = Object.keys(metaDataRelations.tableFields[messageJson.tableName]?.codeFields || {}); 

		if(messageJson.tableName == 'sp_widget'){
			let filePath = messageJson.filePath + cleanName + separtorCharacter;
			let testUrls = [];
			testUrls.push(messageJson.instance.url + "/$sp.do?id=sp-preview&sys_id=" + record.sys_id);
			testUrls.push(messageJson.instance.url + "/sp_config?id=" + dispVal);
			testUrls.push(messageJson.instance.url + "/sp?id=" + dispVal);
			testUrls.push(messageJson.instance.url + "/esc?id=" + dispVal);
			eu.writeFileIfNotExists(filePath + "_test_urls.txt", testUrls.join("\n"), false, function () { });
			metaDataRelations.tableFields.sp_widget.codeFields['_test_urls'] = {  "label": "Test URLs", "type": "string" };
			codeFields = Object.keys(metaDataRelations.tableFields[messageJson.tableName]?.codeFields || {}); 
		}
	

		for (const field of codeFields) {

			//if (record[field].length == 0) return;

			let fileExtension = ".js";
			let fieldType: string = "script";

			try {
				fieldType = metaDataRelations.tableFields[messageJson.tableName].codeFields[field].type + "";
			} catch  (e){};
		
			fileExtension = Constants.FIELDTYPES[fieldType]?.extension

			
			if (fieldType.includes("xml"))
				fileExtension = ".xml";
			else if (fieldType.includes("html"))
				fileExtension = ".html";
			else if (fieldType.includes("json"))
				fileExtension = ".json";
			else if (fieldType.includes("css") || fieldType == "properties" || field == "css")
				fileExtension = ".scss";
			else if (record.sys_name.includes(".") && ["ecc_agent_script_file"].includes(messageJson.tableName)) {
				let fileextens = record.sys_name.substring(record.sys_name.lastIndexOf(".") + 1, record.sys_name.length);
				fileExtension = "." + fileextens;
				record.sys_name = record.sys_name.substring(0, record.sys_name.lastIndexOf(".")) + "." + fieldType;
			}
			else if (fieldType.includes("string") || fieldType == "conditions")
				fileExtension = ".txt";
			
			

			let fileName = messageJson.filePath + cleanName + separtorCharacter + field + fileExtension;
			let fieldValue = '';
			try { fieldValue = record[field] + "" } catch (e) {
				fieldValue = 'undefined'; //dont save in this case. Protected files will be undifined as well.
			};
			if ((messageJson.includeEmpty || isFolderRecordTable || fieldValue != '') && fieldValue != 'undefined') { //check if can be skipped when empty
				nameToSysId[cleanName] = record.sys_id + '';
				try {
					await writeScopeFile(fileName, fieldValue);
					scopeJson.loadReport.filesWritten++;
				} catch (error: any) {
					scopeJson.loadReport.complete = false;
					scopeJson.loadReport.warnings.push(`${messageJson.tableName}/${cleanName}.${field}: write failed: ${error.message}`);
				}
			} else if (fieldValue === 'undefined') {
				if (field !== '_test_urls') { scopeJson.loadReport.skippedUnreadable++; scopeJson.loadReport.complete = false; }
			} else { scopeJson.loadReport.skippedEmpty++; }
		}

		let referenceFields = Object.keys(metaDataRelations.tableFields[messageJson.tableName]?.referenceFields || {}); 
		referenceFields.forEach(field => {
			let cat = metaDataRelations.tableFields[messageJson.tableName]?.group || 'other';
			const table = scopeJson.scopeTree[cat].tables[messageJson.tableName];
			const recordId = record.sys_id + '';
			if (table.records && table.records[recordId]) {
				const referenceFields = table.records[recordId].referenceFields ?? (table.records[recordId].referenceFields = {});
				referenceFields[field] = record[field];
			}
		});

		// let codeChildReferences = Object.keys(metaDataRelations.tableFields[messageJson.tableName]?.codeChildReferences || {}); 
		// codeChildReferences.forEach(field => {
		// 	let cat = metaDataRelations.tableFields[messageJson.tableName]?.group || 'other';
		// 	let x = scopeJson.scopeTree[cat].tables[messageJson.tableName].records
		// 	let y = scopeJson.scopeTree[cat].tables[messageJson.tableName].records[record.sys_id + '']
		// 	//scopeJson.scopeTree[cat].tables[messageJson.tableName].records[record.sys_id + ''].codeChildReferences[field] = record[field];
		// });

	}

	if (Object.keys(nameToSysId).length)
		await writeScopeFile(scopeMappingFile, JSON.stringify(nameToSysId));

	const received = messageJson.results.length;
	scopeLoadCounts[messageJson.tableName] = (scopeLoadCounts[messageJson.tableName] || 0) + received;

	scopeTableResponseCount++;
	if (messageJson.scopeTableRequestCount == scopeTableResponseCount){
		//after all response from tables returned value, save the file from memory to the scope.json file

		//loop over the object to remove stuff that is emty or has refrences to artifacts outside current scope.

		Object.keys(scopeJson.scopeTree).forEach(catName =>{
            scopeJson.scopeTree[catName].delete = true;
			let catTables = scopeJson.scopeTree[catName].tables;
			Object.keys(catTables).forEach(tableName => {
				if (tableName == 'sp_ng_template') {
					let p = 1;
				}
                catTables[tableName].delete = true;
				let tableRecords = catTables[tableName].records;
				Object.keys(tableRecords).forEach(record => {
                    tableRecords[record].delete = true;
                    let rec = tableRecords[record];
                    if (rec?.codeFields) {
                        tableRecords[record].delete = false;
                        catTables[tableName].delete = false;
                        scopeJson.scopeTree[catName].delete = false;
                    }
                    if (rec?.referenceFields) {
                        let refFields = rec.referenceFields;
                        let deleteRefFields = true;
                        Object.keys(refFields).forEach(refField => {
                            if (refFields[refField]) {
								
                                let refTable = metaDataRelations.tableFields[tableName]?.referenceFields[refField].table;
                                let refGroup = metaDataRelations.tableFields[tableName]?.group || 'other';
                                let refRecordsInScope = scopeJson.scopeTree[refGroup]?.tables[refTable]?.records || {};
                                let refSysIdsInScope = Object.keys(refRecordsInScope);

                                if (refSysIdsInScope.includes(refFields[refField])){
                                    tableRecords[record].delete = false; 
                                    catTables[tableName].delete = false;
                                    scopeJson.scopeTree[catName].delete = false;
                                    deleteRefFields = false;
                                }
                                else {
                                    delete refFields[refField];
                                }
                            }
                        });
                        if (deleteRefFields) delete rec.referenceFields;
                    };
                    if (tableRecords[record].delete ) delete tableRecords[record];
                    else delete tableRecords[record].delete;
				});
                if (catTables[tableName].delete) delete catTables[tableName];
                else delete catTables[tableName].delete;
			});
            if (scopeJson.scopeTree[catName].delete) delete scopeJson.scopeTree[catName];
            else delete scopeJson.scopeTree[catName].delete;
		})

		// end of the cleanup loop
		

		{
			let strObj = JSON.stringify(scopeJson,null,2);
			await writeScopeFile(messageJson.scopeFilePath, strObj);
			setScopeTree();
			const loadedTables = Object.keys(scopeLoadCounts).filter(t => scopeLoadCounts[t] > 0);
			const loadedRecords = loadedTables.reduce((sum, t) => sum + scopeLoadCounts[t], 0);
			const report = scopeJson.loadReport;
			eu.showMessage(`Scope load ${report.complete ? 'finished' : 'incomplete'}: ${loadedRecords} records from ${loadedTables.length} scriptable tables; ${report.filesWritten} files, ${report.skippedEmpty} empty fields, ${report.skippedUnreadable} unreadable fields, ${report.skippedTables.length} tables skipped. See scope.json for details.`, 8000);
		}


	}

}

function writeInstanceScope(messageJson) {

	let scopes = eu.getFileAsJson(messageJson.filePath);
	let obj = messageJson.results.reduce( //convert scopes array to object in format { scope: sys_id}
		(obj, item) => Object.assign(obj, { [item.scope]: item.sys_id }), {});

	let merged = {...scopes,...obj};

	let strObj = JSON.stringify(merged,null,2);

	eu.writeFile(messageJson.filePath, strObj, false, function () { });
}

function saveWidget(postedJson, retry = 0) {
	//lastsend = 0;
	let basePath = getWorkspaceRoot() + nodePath.sep + postedJson.instance.name + nodePath.sep;
	let scope:string;
	if (postedJson.widget.sys_scope.value == 'global') 
		scope = 'global';
	else {
		let scopes = eu.getFileAsJson(basePath + "scopes.json");
		scopes = Object.entries(scopes).reduce((acc, [key, value]) => (acc[value + ''] = key, acc), {}); //invert object to have sys_id as key;
		scope = scopes[postedJson.widget.sys_scope.value];
	}

	if (!scope) {
		//scopes.json doesn't know this sys_id: request the scopes via websocket, abort current try and try again in a few seconds.
		if (++retry <= 2) {
			requestInstanceScope(postedJson.instance, postedJson.widget.sys_scope.value);
			setTimeout(() =>{ saveWidget(postedJson, retry)}, 2500);
			return;
		}
		scope = UNRESOLVED_SCOPE_FOLDER;
		reportUnresolvedScope(postedJson.instance, postedJson.widget.sys_scope.value, postedJson.tableName, postedJson.sys_id);
	}

	let scopeMappingFile = basePath + scope + nodePath.sep + postedJson.tableName + nodePath.sep + '_map.json';
	let nameToSysId = eu.writeOrReadNameToSysIdMapping(scopeMappingFile);
	let cleanName = postedJson.name.replace(/[^a-z0-9\._\-+]+/gi, '').replace(/\./g, '-').replace(/\s\s+/g, '_');
	// If this file was synced before, use whatever name is in the _map.json
	cleanName = Object.keys(nameToSysId).find(fileName => nameToSysId[fileName] === postedJson.sys_id) ?? cleanName
	if (nameToSysId[cleanName] && nameToSysId[cleanName] != postedJson.sys_id){
		cleanName = cleanName + ("-" + postedJson.sys_id.slice(0,2) + postedJson.sys_id.slice(-2)).toUpperCase(); //if mapping already exist add first and last 2 chars of the syid to the filename
	}
	nameToSysId[cleanName] = postedJson.sys_id + '';
	eu.writeOrReadNameToSysIdMapping(scopeMappingFile, nameToSysId);

	let filePath = basePath + scope + nodePath.sep + postedJson.tableName + nodePath.sep + cleanName + nodePath.sep;

	var files = {};

	if (postedJson.widget.hasOwnProperty("option_schema")) { //sp_widget
		files = {
			"template.html": { "content": postedJson.widget.template.value, "openFile": true },
			"css.scss": { "content": postedJson.widget.css.value, "openFile": true },
			"client_script.js": { "content": postedJson.widget.client_script.value, "openFile": true },
			"script.js": { "content": postedJson.widget.script.value, "openFile": true },
			"link.js": { "content": postedJson.widget.link.value, "openFile": false },
			"option_schema.json": { "content": postedJson.widget.option_schema.value, "openFile": false },
			"demo_data.json": { "content": postedJson.widget.demo_data.value, "openFile": false },
			"_widget.json": { "content": JSON.stringify(postedJson, null, 4), "openFile": false },
		}
	}
	else { //sp_header_footer
		files = {
			"template.html": { "content": postedJson.widget.template.value, "openFile": true },
			"css.scss": { "content": postedJson.widget.css.value, "openFile": true },
			"client_script.js": { "content": postedJson.widget.client_script.value, "openFile": true },
			"script.js": { "content": postedJson.widget.script.value, "openFile": true },
			"link.js": { "content": postedJson.widget.link.value, "openFile": false },
			"_widget.json": { "content": JSON.stringify(postedJson, null, 4), "openFile": false },
		}
	}

	var contentLength = 0;
	for (var file in files) {
		if (file != "_widget.json")
			contentLength += files[file].content.length;

		eu.writeFile(filePath + file, files[file].content, files[file].openFile, function (err) {
			if (err) {
				vscode.window.showErrorMessage(`Error writing widget file: ${err}`);
			}
		});
	}

	let requestJson = <any>{};
	requestJson.action = 'requestRecords';
	requestJson.instance = postedJson.instance;
	requestJson.filePath = filePath;
	requestJson.tableName = 'sp_ng_template';
	requestJson.displayValueField = 'sys_name';
	let fields = [];
	fields.push({ "name": "template", "fileType": "html" });
	requestJson.fields = fields;
	requestJson.queryString = 'sysparm_query=sp_widget=' + postedJson.sys_id;

	requestRecords(requestJson);

	var testUrls = [];
	testUrls.push(postedJson.instance.url + "/$sp.do?id=sp-preview&sys_id=" + postedJson.sys_id);
	testUrls.push(postedJson.instance.url + "/sp_config?id=" + postedJson.widget.id.displayValue);
	testUrls.push(postedJson.instance.url + "/sp?id=" + postedJson.widget.id.displayValue);
	testUrls.push(postedJson.instance.url + "/esc?id=" + postedJson.widget.id.displayValue);
	eu.writeFileIfNotExists(filePath + "_test_urls.txt", testUrls.join("\n"), false, function () { });

	postedJson.widget = {};
	postedJson.result = {};
	postedJson.content = {};
	postedJson.fieldName = "template,css,client_script,script,link,option_schema,demo_data";
	postedJson.content.length = contentLength;
	broadcastToHelperTab(postedJson);
}


function saveRequestResponse(responseJson) {
	// Guard: response must have results array (see issue #19)
	if (!responseJson.hasOwnProperty("results")) {
		return;
	}
	let filePath = responseJson.filePath + responseJson.tableName + nodePath.sep;
	for (let result of responseJson.results) {
		for (let field of responseJson.fields) {
			eu.writeFile(filePath +
				field.name.replace(/\./g, '-') + '^' +
				result[responseJson.displayValueField].replace(/[^a-z0-9\._\-+]+/gi, '').replace(/\./, '') + '^' + //strip non alpahanumeric, then replace dot
				result.sys_id + '.' +
				field.fileType,
				result[field.name], false, function () { });
		}
	}
}

function linkAppToVSCode(postedJson) {

	let req = <any>{};
	req.action = 'requestAppMeta';
	req.actionGoal = 'saveCheck';
	req.scope = postedJson.appId;
	req.scopeLabel = postedJson.appName;
	req.scopeName = postedJson.appScope;
	req.instance = postedJson.instance;


	let scopesPath = getWorkspaceRoot() + nodePath.sep + postedJson.instance.name + nodePath.sep + "scopes.json";
	let scopes = eu.getFileAsJson(scopesPath);
	if (!(scopes[req.scopeName] && scopes[req.scopeName] == req.scope)){
		scopes[req.scopeName] = req.scope;
		let strObj = JSON.stringify(scopes,null,2);
		eu.writeFile(scopesPath, strObj, false, function () { });
	}

	requestScopeArtifacts(false, req); 

	// requestRecords(req);

	// wss.clients.forEach(function each(client) {
	// 	if (client.readyState === WebSocket.OPEN && !postedJson.send) {
	// 		client.send(JSON.stringify(postedJson));
	// 		postedJson.send = true;
	// 	}
	// });
}

function refreshedToken(postedJson) {
	postedJson.refreshedtoken = true;
	// An automatic refresh (helper tab reconnected to a known bridge) carries the
	// same shape as a typed /token; keep the acknowledgement honest about which it was.
	postedJson.response = postedJson.silentRefresh === true
		? "Session token refreshed automatically in VS Code. Instance: " + postedJson.instance.name
		: "Refreshed token in VS Code via /token slashcommand. Instance: " + postedJson.instance.name;
	broadcastToHelperTab(postedJson);
}



function requestRecords(requestJson) {
	if (!serverRunning) return;

	try {
		if (!helperConnection.connected) {
			vscode.window.showErrorMessage("No WebSocket connection. Please open SN Utils helper tab in a browser via slashcommand /token");
		}
		broadcastToHelperTab(requestJson);
	}
	catch (err) {
		vscode.window.showErrorMessage("Error requesting data: " + JSON.stringify(err, null, 4));
	}
}

function broadcastToHelperTab(messageObj: any) {
	if (typeof messageObj === 'object') {
		messageObj.appName = vscode.env.appName || 'VS Code';
	}
	const message = JSON.stringify(messageObj);
	helperConnection.send(message);
}

// Saving a NOW SDK source never syncs it field by field. Say so once per
// project per session, so a skipped save is never silent.
const nowSdkSkipNoticeShown = new Set<string>();
function notifyNowSdkSourceSkipped(sdkRoot: string) {
	if (nowSdkSkipNoticeShown.has(sdkRoot)) return;
	nowSdkSkipNoticeShown.add(sdkRoot);
	vscode.window.showInformationMessage(
		`This file belongs to the NOW SDK project in ${path.basename(sdkRoot)}, so saving it does not sync it to the instance. Deploy the project to update the instance.`,
		'Deploy'
	).then(choice => {
		if (choice === 'Deploy') vscode.commands.executeCommand('extension.nowSdkDeploy', vscode.Uri.file(path.join(sdkRoot, NOW_CONFIG_FILE)));
	});
}

function saveFieldsToServiceNow(documentOrPath: TextDocument | string, fromVsCode:boolean, syncIntent?: SyncIntent): boolean {
	const runId = buildRunId();

	if (!serverRunning) return true;

	// Get file name to check for internal files
	const filePath = typeof documentOrPath === 'string' ? documentOrPath : documentOrPath.fileName;
	const fileName = path.basename(filePath);
	auditLog('sync_candidate_received', { filePath, fileName, fromVsCode }, runId);
	
	// Skip Agent API folders (communication files, not for sync)
	// But still handle agent request files (Kiro/VS Code forks may create files via onDidSaveTextDocument, not onDidCreate)
	if (filePath.includes(`${path.sep}agent${path.sep}`)) {
		// The file-based Agent API transport handles /agent/requests/*.json.
		auditLog('sync_candidate_ignored', { reason: 'agent_folder', filePath }, runId);
		return true;
	}
	
	// Skip system/hidden files
	const ignoredFiles = ['.DS_Store', 'Thumbs.db', '.env'];
	if (fileName.startsWith('.') || fileName.startsWith('_') || ignoredFiles.includes(fileName)) {
		auditLog('sync_candidate_ignored', { reason: 'hidden_or_system_file', filePath }, runId);
		return true;
	}

	const sdkRoot = findNowSdkSourceProjectRoot(filePath, getWorkspaceRoot() || undefined);
	if (sdkRoot) {
		auditLog('sync_candidate_ignored', { reason: 'now_sdk_source', filePath, sdkRoot }, runId);
		if (fromVsCode) notifyNowSdkSourceSkipped(sdkRoot);
		return true;
	}

	let scriptObj = eu.fileNameToObject(documentOrPath);
	if (scriptObj === true) {
		auditLog('sync_candidate_ignored', { reason: 'parse_failed', filePath }, runId);
		return true;
	}
	const instanceRoot = getInstanceRootForPath(filePath);
	if (!instanceRoot || !isValidInstanceRoot(instanceRoot)) {
		auditLog('sync_candidate_ignored', { reason: 'invalid_instance_root', filePath, instanceRoot }, runId);
		return true;
	}
	if (!isValidInstanceSettingsObject(scriptObj.instance, path.basename(instanceRoot))) {
		auditLog('sync_candidate_ignored', { reason: 'invalid_instance_settings', filePath }, runId);
		return true;
	}

	if (scriptObj.fieldName == '_test_urls') return true; //helper file, dont save to instance
	if (!serverRunning) return true; 

	// Handle new artifacts that have no sys_id yet - create them in ServiceNow
	if (!scriptObj.sys_id) {
		if (scriptObj.tableName && scriptObj.fieldName) {
			if (!isCreateArtifactsEnabled(scriptObj.instance?.url)) {
				auditLog('create_guard_blocked', {
					filePath,
					tableName: scriptObj.tableName,
					fieldName: scriptObj.fieldName,
					reason: 'create_setting_disabled'
				}, runId);
				vscode.window.showWarningMessage('Artifact creation is disabled for this instance in the SN Utils helper tab.');
				return false;
			}

			const canCreate = canCreateArtifactFromFile(filePath, scriptObj);
			if (!canCreate.ok) {
				auditLog('create_guard_blocked', {
					filePath,
					tableName: scriptObj.tableName,
					fieldName: scriptObj.fieldName,
					reason: canCreate.reason
				}, runId);
				return false;
			}
			auditLog('create_guard_passed', {
				filePath,
				tableName: scriptObj.tableName,
				fieldName: scriptObj.fieldName
			}, runId);
			createNewArtifact(scriptObj);
			return true;
		}
	}

	if (!scriptObj?.sys_id ) {
		return true; // server is off or this was not a recognized file (probably metadata)
	}

	if (fromVsCode) lastSave = Math.floor(+new Date() / 1000);

	let success: boolean = true;
	try {
		
		scriptObj.saveSource = (fromVsCode) ? "VS Code" : "FileWatcher";
		if (syncIntent) scriptObj.syncIntent = syncIntent;
		if(scriptObj.tableName == 'background') return true; // do not save bg scripts to SN.

		if (scriptObj.fieldName.startsWith('variable-')) {
			scriptObj.fieldName = scriptObj.fieldName.substring(9);
			scriptObj.action = "updateVar";
		}

		if (!helperConnection.connected) {
			vscode.window.showErrorMessage("No WebSocket connection. Please open SN Utils helper tab in a browser via slashcommand /token");
			auditLog('sync_dispatch_blocked', { reason: 'no_websocket_client', filePath, tableName: scriptObj.tableName, sys_id: scriptObj.sys_id }, runId);
			success = false;
		} else if (syncIntent) {
			// Editor saves wait in Pending Saves for the helper tab's answer.
			trackSave(scriptObj, [{ filePath, content: String(scriptObj.content ?? '') }], runId);
		}
		auditLog('sync_dispatch_sent', {
			filePath,
			tableName: scriptObj.tableName,
			fieldName: scriptObj.fieldName,
			sys_id: scriptObj.sys_id,
			saveSource: scriptObj.saveSource,
			syncIntent: scriptObj.syncIntent
		}, runId);
		broadcastToHelperTab(scriptObj);

	}
	catch (err) {
		vscode.window.showErrorMessage("Error while saving file: " + JSON.stringify(err, null, 4));
		auditLog('sync_dispatch_error', { filePath, error: `${err}` }, runId);
		success = false;
	}

	return success;
}


// #143: pending scope-resolution round-trips, keyed by a unique token. We stash
// the original save payload here while the instance answers with the record's
// real sys_scope, then re-enter saveFieldAsFile with the resolved scope.
const pendingScopeResolves: Map<string, any> = new Map();

// Ask the instance for the record's sys_scope, then re-run the save. Used when a
// form-save payload arrives without a usable scope so we don't dump scoped
// records (e.g. Scheduled Jobs) into the "no_scope" folder.
function resolveScopeThenSave(postedJson: any) {
	const resolveKey = `${postedJson.table}:${postedJson.sys_id}:${postedJson.field}:${Date.now()}`;
	pendingScopeResolves.set(resolveKey, postedJson);

	// Safety net: if the helper tab never answers (offline/error/closed), don't
	// silently drop the save — fall back to no_scope after a short wait.
	setTimeout(() => {
		if (pendingScopeResolves.has(resolveKey)) {
			pendingScopeResolves.delete(resolveKey);
			postedJson.scopeResolveAttempted = true;
			saveFieldAsFile(postedJson);
		}
	}, 8000);

	const req: any = {
		action: 'requestRecord',
		actionGoal: 'resolveScopeForSave',
		instance: postedJson.instance,
		tableName: postedJson.table,
		name: postedJson.name,
		resolveKey,
		// requestRecord (scriptsync.js) appends this query string to the URL.
		sys_id: postedJson.sys_id + '?sysparm_fields=sys_scope,sys_scope.scope&sysparm_exclude_reference_link=true',
	};
	debugLog(`Scope resolve requested for ${postedJson.table}/${postedJson.sys_id} (#143)`);
	broadcastToHelperTab(req);
}

function handleResolveScopeForSave(responseJson: any) {
	const key = responseJson?.resolveKey;
	if (!key || !pendingScopeResolves.has(key)) return;

	const payload = pendingScopeResolves.get(key);
	pendingScopeResolves.delete(key);
	payload.scopeResolveAttempted = true; // guard against re-querying in the retry

	const result = responseJson?.result || {};
	const scopeName = result['sys_scope.scope'];
	const scopeSysId = result['sys_scope'];

	if (scopeName === 'global' || scopeSysId === 'global') {
		payload.resolvedScopeName = 'global';
	} else if (scopeName) {
		// Use the resolved scope name directly as the folder, and best-effort
		// persist name->sys_id in scopes.json for other features (scope tree etc).
		payload.resolvedScopeName = scopeName;
		try {
			const scopesPath = getWorkspaceRoot() + nodePath.sep + payload.instance.name + nodePath.sep + 'scopes.json';
			const scopes = eu.getFileAsJson(scopesPath);
			if (scopeSysId && scopes[scopeName] !== scopeSysId) {
				scopes[scopeName] = scopeSysId;
				eu.writeFile(scopesPath, JSON.stringify(scopes, null, 2), false, function () { });
			}
		} catch { /* best effort */ }
	}
	// else: genuinely scopeless -> resolvedScopeName stays undefined and the
	// scopeResolveAttempted guard routes it to no_scope.

	debugLog(`Scope resolved for ${payload.table}/${payload.sys_id} (#143): ${payload.resolvedScopeName || 'no_scope'}`);
	saveFieldAsFile(payload);
}

// A record renamed on the instance keeps its old local filename (the _map.json
// entry is keyed by sys_id and wins). Instead of silently renaming files on
// disk, tell the user and let them opt in to a local rename. Shown once per
// session per record/name combination so repeated pushes don't nag.
const offeredRenameNotices: Set<string> = new Set();

function offerRecordRenameNotice(fullPath: string, scopeMappingFile: string, oldName: string, newName: string, sysId: string, tableName: string) {
	const noticeKey = scopeMappingFile + '|' + sysId + '|' + newName;
	if (offeredRenameNotices.has(noticeKey)) return;
	offeredRenameNotices.add(noticeKey);
	vscode.window.showInformationMessage(
		`ScriptSync: this record was renamed on the instance ('${oldName}' is now '${newName}'). Local files keep the old name.`,
		'Rename local files'
	).then(choice => {
		if (choice !== 'Rename local files') return;
		renameSyncedRecordFiles(fullPath, scopeMappingFile, oldName, newName, sysId, tableName);
	});
}

function renameSyncedRecordFiles(fullPath: string, scopeMappingFile: string, oldName: string, newName: string, sysId: string, tableName: string) {
	// Both names must be safe single path segments before they build any path.
	try {
		sanitizePathComponent(oldName);
		sanitizePathComponent(newName);
	} catch (e) {
		vscode.window.showWarningMessage('ScriptSync: rename skipped, unsafe file name: ' + (e as Error).message);
		return;
	}

	let nameToSysId = eu.writeOrReadNameToSysIdMapping(scopeMappingFile);
	if (nameToSysId[oldName] != sysId) {
		vscode.window.showWarningMessage(`ScriptSync: the mapping for '${oldName}' changed since this notice, rename skipped. Push the record again.`);
		return;
	}
	// Same collision rule as saveFieldAsFile: if the new name is already taken
	// by another record, suffix with the first and last 2 chars of the sys_id.
	let targetName = newName;
	if (nameToSysId[targetName] && nameToSysId[targetName] != sysId)
		targetName = targetName + ("-" + sysId.slice(0, 2) + sysId.slice(-2)).toUpperCase();

	const isFolderRecordTable = Constants.FOLDERRECORDTABLES.includes(tableName);
	const oldPrefix = fullPath + oldName;
	const belongsToRecord = (filePath: string) =>
		isFolderRecordTable
			? filePath.startsWith(oldPrefix + nodePath.sep)
			: nodePath.dirname(filePath) + nodePath.sep === fullPath && nodePath.basename(filePath).startsWith(oldName + '.');

	// Don't move a file out from under unsaved edits: VS Code would mark the
	// open document as deleted and the edits could be lost.
	const dirtyDoc = vscode.workspace.textDocuments.find(doc => doc.isDirty && belongsToRecord(doc.fileName));
	if (dirtyDoc) {
		vscode.window.showWarningMessage(`ScriptSync: '${nodePath.basename(dirtyDoc.fileName)}' has unsaved changes. Save or close it, then push the record again to rename.`);
		return;
	}

	try {
		if (isFolderRecordTable) {
			fs.renameSync(oldPrefix, fullPath + targetName);
		} else {
			fs.readdirSync(fullPath)
				.filter(f => f.startsWith(oldName + '.'))
				.forEach(f => fs.renameSync(fullPath + f, fullPath + targetName + f.slice(oldName.length)));
		}
	} catch (e) {
		vscode.window.showWarningMessage('ScriptSync: rename failed: ' + (e as Error).message);
		return;
	}

	delete nameToSysId[oldName];
	nameToSysId[targetName] = sysId;
	eu.writeOrReadNameToSysIdMapping(scopeMappingFile, nameToSysId, true);
	vscode.window.showInformationMessage(`ScriptSync: renamed local files '${oldName}' to '${targetName}'.`);
}

function saveFieldAsFile(postedJson, retry = 0) {

	// Instance-supplied name/table must be safe single path segments before they
	// build any file path. The write choke-point (ExtensionUtils.writeFile) also
	// enforces containment, but reject early with a clear message. Return rather
	// than throw so retries scheduled via setTimeout cannot surface unhandled.
	try {
		sanitizePathComponent(postedJson?.instance?.name);
		if (postedJson?.table) sanitizePathComponent(postedJson.table);
	} catch (e) {
		console.warn('[sn-scriptsync] refused save — unsafe path component:', (e as Error).message);
		return;
	}

	let basePath = getWorkspaceRoot() + nodePath.sep + postedJson.instance.name + nodePath.sep;
	
	let scope:string;
	if (postedJson.resolvedScopeName) // #143: scope resolved via an instance query below
		scope = postedJson.resolvedScopeName;
	else if (postedJson.scope == 'global') 
		scope = 'global';
	else if (postedJson.scope == '' || !postedJson.hasOwnProperty('scope')) {
		// #143: the form-save payload carried no scope (e.g. sys_scope isn't a
		// field on the Scheduled Job form). Before dropping the record into the
		// catch-all "no_scope" folder, ask the instance for its real sys_scope
		// and retry once with the resolved value.
		if (!postedJson.scopeResolveAttempted && postedJson.sys_id && helperConnection.connected) {
			resolveScopeThenSave(postedJson);
			return;
		}
		scope = 'no_scope'; //sync a none metadata file
	}
	else {
		let scopes = eu.getFileAsJson(basePath + "scopes.json");
		scopes = Object.entries(scopes).reduce((acc, [key, value]) => (acc[value + ''] = key, acc), {}); //invert object to have sys_id as key;
		scope = scopes[postedJson.scope];
	}

	if (!scope) {
		//scopes.json doesn't know this sys_id: request the scopes via websocket, abort current try and try again in a few seconds.
		if (!postedJson.scopeResolveAttempted && ++retry <= 2) {
			requestInstanceScope(postedJson.instance, postedJson.scope);
			setTimeout(() =>{ saveFieldAsFile(postedJson, retry)}, 2500);
			return;
		}
		// sys_scope returned nothing for that sys_id. Second chance: ask the
		// record itself for sys_scope.scope, which still answers when the scope
		// list is unreadable but the record is.
		if (!postedJson.scopeResolveAttempted && postedJson.sys_id && helperConnection.connected) {
			resolveScopeThenSave(postedJson);
			return;
		}
		scope = UNRESOLVED_SCOPE_FOLDER;
		reportUnresolvedScope(postedJson.instance, postedJson.scope, postedJson.table, postedJson.sys_id);
	}

	//the configured tables will get a distinct folder containing the files.
	let isFolderRecordTable = Constants.FOLDERRECORDTABLES.includes(postedJson.table);
	let separtorCharacter = (isFolderRecordTable) ? nodePath.sep : ".";
	let fullPath = basePath + scope + nodePath.sep + postedJson.table + nodePath.sep;

	let scopeMappingFile = fullPath + '_map.json';
	let nameToSysId = eu.writeOrReadNameToSysIdMapping(scopeMappingFile);
	let incomingCleanName = postedJson.name.replace(/[^a-z0-9\._\-+]+/gi, '').replace(/\./g, '-') || postedJson.sys_id + '';
	let cleanName = incomingCleanName;
	const runId = buildRunId();
	// If this file was synced before, use whatever name is in the _map.json.
	// The local filename stays stable even when the record is renamed on the
	// instance; a rename is detected below and offered as an explicit action.
	let mappedName = Object.keys(nameToSysId).find(fileName => nameToSysId[fileName] === postedJson.sys_id);
	cleanName = mappedName ?? cleanName;
	if (nameToSysId[cleanName] && nameToSysId[cleanName] != postedJson.sys_id){
		cleanName = cleanName + ("-" + postedJson.sys_id.slice(0,2) + postedJson.sys_id.slice(-2)).toUpperCase(); //if mapping already exist add first and last 2 chars of the syid to the filename
	}
	if (mappedName && mappedName !== incomingCleanName && !postedJson.stagingOnly)
		offerRecordRenameNotice(fullPath, scopeMappingFile, mappedName, incomingCleanName, postedJson.sys_id + '', postedJson.table);
	auditLog('map_resolution', {
		tableName: postedJson.table,
		sys_id: postedJson.sys_id,
		mapPath: scopeMappingFile,
		resolvedName: cleanName
	}, runId);


	nameToSysId[cleanName] = postedJson.sys_id;
	eu.writeOrReadNameToSysIdMapping(scopeMappingFile, nameToSysId);

	let req = <any>{};
	req.action = 'requestRecord';
	req.actionGoal = 'saveCheck';
	req.name = cleanName;
	req.instance = postedJson.instance;
	req.tableName = postedJson.table;
	req.fieldName = (postedJson.field.split(".").length == 3 ) ? "variable-" + postedJson.field.split(".")[2] : postedJson.field; //check if is a variable like 'inputs.var__m_atf_input_variable_41de4a935332120028bc29cac2dc349a.script'
	req.sys_id = postedJson.sys_id + "?sysparm_fields=name,sys_updated_on,sys_updated_by,sys_scope.scope," + postedJson.field;
	//requestRecords(req); // mmaybe implemt later to check changes with server version

	var fileExtension = ".js";
	var fieldType: string = postedJson.fieldType;

	fileExtension = Constants.FIELDTYPES[fieldType]?.extension;

	if (fieldType.includes("xml"))
		fileExtension = ".xml";
	else if (fieldType.includes("html"))
		fileExtension = ".html";
	else if (fieldType.includes("json"))
		fileExtension = ".json";
	else if (fieldType.includes("css") || fieldType == "properties" || req.fieldName == "css")
		fileExtension = ".scss";
	else if (req.name.lastIndexOf("-") > -1 && ["ecc_agent_script_file"].includes(req.tableName)) {
		var fileextens = req.name.substring(req.name.lastIndexOf("-") + 1, req.name.length);
		if (fileextens.length < 5) {
			fileExtension = "." + fileextens;
			req.name = req.name.substring(0, req.name.lastIndexOf("-"));
		}
	}
	else if (fieldType.includes("string") || fieldType == "conditions")
		fileExtension = ".txt";
	else if (req.fieldName == "PowerShell")
		fileExtension = ".ps1";

	let fileName = fullPath + cleanName + separtorCharacter + req.fieldName + fileExtension;

	// Snapshot the existing file before a staging write overwrites it, so a reject
	// can restore it (or delete it if it didn't exist yet).
	if (postedJson.stagingOnly) captureReviewBaseline(fileName);

	eu.writeFile(fileName, postedJson.content, !postedJson.stagingOnly, function (err) {
		if (err) {
			// Staging writes surface their own errors; don't ping the helper tab.
			if (postedJson.stagingOnly) return;
			const detail = err?.message || String(err);
			debugLog(`Could not save browser field to ${fileName}: ${detail}`);
			vscode.window.showErrorMessage(`SN ScriptSync: could not save ${nodePath.basename(fileName)}: ${detail}`);
			broadcastToHelperTab({
				error: { detail: `Could not save the field in VS Code: ${detail}` },
				response: { result: {} },
				send: false,
			});
		}
		else {
			// stagingOnly: file is materialised locally for review only — do NOT
			// notify the helper tab (nothing should touch the instance yet).
			if (postedJson.stagingOnly) return;
			postedJson.result = '';
			postedJson.contentLength = postedJson.content.length;
			postedJson.send = false;

			broadcastToHelperTab(postedJson);
		}
	});


	eu.writeOrReadNameToSysIdMapping(scopeMappingFile, nameToSysId);

	return fileName;

}

vscode.commands.registerCommand('infoTreeCommand', (arg) => {
	if (arg.action == "openUrl")
		vscode.env.openExternal(vscode.Uri.parse(arg.url));
	else if (arg.action == "refreshTree"){
		setScopeTree(true);
	}
	else if (arg.action == "loadScope"){
		requestScopeArtifacts();
	}
	else if (arg.action == "openInInstance"){
		openInInstance();
	}
	else if (arg.action == "selectionToBG"){
		selectionToBG(arg.global);
	}
	else if (arg.action == "showWelcome"){
		vscode.commands.executeCommand('extension.snScriptSyncWelcome');
	}
});


vscode.commands.registerCommand('openFile', (meta) => {

	//the configured tables will get a distinct folder containing the files.
	let isFolderRecordTable = Constants.FOLDERRECORDTABLES.includes(meta.tableName);
	let separtorCharacter = (isFolderRecordTable) ? nodePath.sep : ".";
	let cleanName = meta.name.replace(/[^a-z0-9\._\-+]+/gi, '').replace(/\./g, '-').replace(/\s\s+/g, '_');

	let fileName = getWorkspaceRoot() + nodePath.sep + meta.instance.name + nodePath.sep + meta.scope.name + nodePath.sep +
		meta.tableName + nodePath.sep + cleanName + separtorCharacter + meta.fieldName + meta.extension;

	if (fs.existsSync(fileName)) {
		vscode.workspace.openTextDocument(fileName).then(doc => {
			vscode.window.showTextDocument(doc, { "preview": false });
		});
	}
	else {
		let req = <any>{};
		req.instance = meta.instance;
		req.action = 'requestRecord';
		req.actionGoal = 'getCurrent';
		req.tableName = meta.tableName;
		req.fieldName = meta.fieldName;
		req.fileName = fileName;
		req.name = meta.name;
		req.sys_id = meta.sysId + "?sysparm_fields=name,sys_updated_on,sys_updated_by,sys_scope.scope," + req.fieldName;
		requestRecords(req);
	}

	//let opened = false;

	// //if its open activate the window
	// let tds = vscode.workspace.textDocuments;
	// for (let td in tds) {
	// 	if (tds[td].fileName == fileName) {
	// 		vscode.window.showTextDocument(tds[td]);
	// 		opened = true;
	// 	}
	// }

	// if (!opened) { //if not get the current version from the server.
	// 	let req = <any>{};
	// 	req.instance = meta.instance;
	// 	req.action = 'requestRecord';
	// 	req.actionGoal = 'getCurrent';
	// 	req.tableName = meta.tableName;
	// 	req.fieldName = meta.fieldName;
	// 	req.fileName = fileName;
	// 	req.name = meta.name;
	// 	req.sys_id = meta.sys_id + "?sysparm_fields=name,sys_updated_on,sys_updated_by,sys_scope.scope," + req.fieldName;
	// 	requestRecords(req);
	// }

});



function updateScriptSyncStatusBarItem(message: string): void {
	scriptSyncStatusBarItem.text = `$(megaphone) sn-scriptsync: ${message}`;
	scriptSyncStatusBarItem.show();
}

function sendToServiceNow(scriptObj: any) {
	if (!serverRunning) return;
	const runId = buildRunId();
	
	scriptObj.saveSource = "FileWatcher";
	auditLog('sync_dispatch_prepare', {
		tableName: scriptObj.tableName,
		fieldName: scriptObj.fieldName,
		sys_id: scriptObj.sys_id,
		saveSource: scriptObj.saveSource
	}, runId);
	
	if (!helperConnection.connected) {
		vscode.window.showErrorMessage("No WebSocket connection. Please open SN Utils helper tab in a browser via slashcommand /token");
		auditLog('sync_dispatch_blocked', { reason: 'no_websocket_client', tableName: scriptObj.tableName, sys_id: scriptObj.sys_id }, runId);
		return;
	}
	
	broadcastToHelperTab(scriptObj);
	auditLog('sync_dispatch_sent', { tableName: scriptObj.tableName, sys_id: scriptObj.sys_id }, runId);
}

function requestTableStructure(tableName: string, instance: any) {
	const requestJson = {
		action: 'requestTableStructure',
		tableName: tableName,
		instance: instance
	};
	if (helperConnection.connected) {
		broadcastToHelperTab(requestJson);
	}
}

function handleTableStructureResponse(responseJson: any) {
	if (responseJson?.agentRequestId && resolvePending(responseJson.agentRequestId, responseJson)) {
		return;
	}
	if (!responseJson.result) return;

	// Original logic for artifact creation flow
	const instanceName = responseJson.instance.name;
	const tableName = responseJson.tableName;
	const content = JSON.stringify(responseJson.result, null, 4);
	
	const basePath = getWorkspaceRoot() + nodePath.sep + instanceName + nodePath.sep;
	
	// Quick heuristic: Check if we can find the folder. 
	// Since we don't have the scope here readily available without passing it through, 
	// we will try to find the folder.
	
	// Use fs.readdir to list scopes
	try {
		const scopes = fs.readdirSync(basePath).filter(f => fs.statSync(path.join(basePath, f)).isDirectory());
		scopes.forEach(scope => {
			const tablePath = path.join(basePath, scope, tableName);
			if (fs.existsSync(tablePath)) {
				const structurePath = path.join(tablePath, 'structure.json');
				if (!fs.existsSync(structurePath)) {
					eu.writeFile(structurePath, content, false, () => {});
				}
			}
		});
	} catch (e) {
		console.error("Error saving structure.json", e);
	}
}

async function createNewArtifact(scriptObj: any) {
	// Only support script includes for now
	const runId = buildRunId();
	auditLog('create_prepare', {
		tableName: scriptObj?.tableName,
		fieldName: scriptObj?.fieldName,
		name: scriptObj?.name,
		scope: scriptObj?.scope
	}, runId);

	if (!isCreateArtifactsEnabled(scriptObj?.instance?.url)) {
		vscode.window.showWarningMessage('Artifact creation is disabled for this instance in the SN Utils helper tab.');
		auditLog('create_blocked', { reason: 'create_setting_disabled', tableName: scriptObj?.tableName, name: scriptObj?.name }, runId);
		return;
	}

	if (!helperConnection.connected) {
		vscode.window.showErrorMessage("No WebSocket connection. Cannot create new artifact.");
		auditLog('create_blocked', { reason: 'no_websocket_client', tableName: scriptObj?.tableName, name: scriptObj?.name }, runId);
		return;
	}

	// Generate a unique key for this creation request
	const creationKey = `${scriptObj.tableName}:${scriptObj.name}:${scriptObj.scope}`;
	
	// Store the scriptObj for later use after name check
	pendingCreations.set(creationKey, scriptObj);

	// First, check if name already exists on the server
	const checkRequest = {
		action: 'checkNameExists',
		tableName: scriptObj.tableName,
		name: scriptObj.name,
		scope: scriptObj.scope,
		instance: scriptObj.instance,
		creationKey: creationKey
	};

	vscode.window.showInformationMessage(`Checking if "${scriptObj.name}" already exists...`);
	auditLog('create_name_check_sent', { creationKey, tableName: scriptObj.tableName, name: scriptObj.name }, runId);
	
	broadcastToHelperTab(checkRequest);
}

function handleCheckNameExistsResponse(responseJson: any) {
	if (responseJson?.agentRequestId && resolvePending(responseJson.agentRequestId, responseJson)) {
		return;
	}

	// Original logic for artifact creation flow
	const creationKey = responseJson.originalRequest?.creationKey;
	
	if (!creationKey || !pendingCreations.has(creationKey)) {
		console.error("No pending creation found for key:", creationKey);
		auditLog('create_name_check_orphaned', { creationKey: creationKey || 'missing' });
		return;
	}

	const scriptObj = pendingCreations.get(creationKey);
	pendingCreations.delete(creationKey);

	if (!responseJson.success) {
		vscode.window.showErrorMessage(`Error checking name: ${responseJson.error}`);
		auditLog('create_name_check_error', { creationKey, error: responseJson.error });
		return;
	}

	if (responseJson.exists) {
		auditLog('create_name_check_exists', { creationKey, existingSysId: responseJson.existingRecord?.sys_id || null });
		vscode.window.showErrorMessage(
			`Artifact "${scriptObj.name}" already exists in ServiceNow (sys_id: ${responseJson.existingRecord?.sys_id}). Use a different name.`
		);
		return;
	}

	// Name is available, proceed with creation
	auditLog('create_name_check_passed', { creationKey });
	proceedWithArtifactCreation(scriptObj);
}

function proceedWithArtifactCreation(scriptObj: any) {
	if (!isCreateArtifactsEnabled(scriptObj?.instance?.url)) {
		vscode.window.showWarningMessage('Artifact creation is disabled for this instance in the SN Utils helper tab.');
		auditLog('create_blocked', { reason: 'create_setting_disabled', tableName: scriptObj?.tableName, name: scriptObj?.name });
		return;
	}

	const basePath = getWorkspaceRoot() + nodePath.sep + scriptObj.instance.name + nodePath.sep;
	const tablePath = path.join(basePath, scriptObj.scopeName, scriptObj.tableName);

    // 1:1 Mapping: Pass the fields exactly as they should appear on the record.
    const recordPayload: any = {
        name: scriptObj.name,
        sys_scope: scriptObj.scope,
        [scriptObj.fieldName]: scriptObj.content // Dynamic field name (e.g. 'script')
    };

	// Best effort: Try to set sensible defaults for mandatory fields from structure.json
	const structurePath = path.join(tablePath, 'structure.json');
	
	if (fs.existsSync(structurePath)) {
		try {
			const structure = JSON.parse(fs.readFileSync(structurePath, 'utf8'));
			const columns = structure.columns || {};
			
			// Fields that are auto-generated by ServiceNow - skip these
			const autoGeneratedFields = ['sys_id', 'sys_created_on', 'sys_created_by', 'sys_updated_on', 'sys_updated_by', 'sys_mod_count'];
			
			// Best effort: Set default values for mandatory fields that aren't provided
			for (const [fieldName, fieldMeta] of Object.entries(columns) as [string, any][]) {
				// Skip if already provided, auto-generated, or not mandatory
				if (recordPayload[fieldName] !== undefined && recordPayload[fieldName] !== '') continue;
				if (autoGeneratedFields.includes(fieldName)) continue;
				
				// Try to set a default value if one exists
				if (fieldMeta.default_value) {
					recordPayload[fieldName] = fieldMeta.default_value;
				}
				// For boolean fields, default to true for common ones like 'active'
				else if (fieldMeta.type === 'boolean' && fieldName === 'active') {
					recordPayload[fieldName] = 'true';
				}
			}
		} catch (e) {
			console.error("Error reading structure.json for best effort defaults", e);
			// Continue anyway
		}
	} else {
		// Request structure for future use (non-blocking)
		requestTableStructure(scriptObj.tableName, scriptObj.instance);
	}

	const requestJson = {
		action: 'createRecord',
        tableName: scriptObj.tableName,
		instance: scriptObj.instance,
		scope: scriptObj.scope, // For sysparm_transaction_scope in URL
		payload: recordPayload 
	};

	broadcastToHelperTab(requestJson);
	auditLog('create_dispatch_sent', { tableName: scriptObj.tableName, name: scriptObj.name, scope: scriptObj.scope });
	vscode.window.showInformationMessage(`Creating new ${scriptObj.tableName}: ${scriptObj.name}`);
}

async function createArtifact(artifact: any) {
	if (!isCreateArtifactsEnabled()) {
		vscode.window.showWarningMessage('Artifact creation is disabled for this instance in the SN Utils helper tab.');
		auditLog('create_blocked', { reason: 'create_setting_disabled', source: 'command_palette' });
		return;
	}

	if (!serverRunning) {
		vscode.window.showInformationMessage("sn-scriptsync server must be running");
		return;
	}

	if (!helperConnection.connected) {
		vscode.window.showErrorMessage("No WebSocket connection. Please open SN Utils helper tab in a browser via slashcommand /token");
		return;
	}

	const requestJson = {
		action: 'createRecord',
		payload: artifact
	};

	broadcastToHelperTab(requestJson);

	vscode.window.showInformationMessage(`Requesting to create artifact: ${JSON.stringify(artifact?.name || artifact?.sys_id || 'unknown')}`);
}

async function selectionToBG(global = true) {

	if (!serverRunning) {
		vscode.window.showInformationMessage("sn-scriptsync server must be running")
		return;
	}

	var date = new Date();
	let my_id = ( date.getFullYear().toString() + pad2(date.getMonth() + 1) + pad2( date.getDate()) + '-' +  pad2( date.getHours() ) + pad2( date.getMinutes() ) + pad2( date.getSeconds() ) );


	let editor = vscode.window.activeTextEditor;
	if (!editor) {
		vscode.window.showInformationMessage("Please open a script file first.")
		return;
	}
	let scriptObj = eu.fileNameToObject(editor.document);

	if (global){
		scriptObj.scope = 'global';
		scriptObj.scopeName = 'global';
	}

	scriptObj.content = `gs.info("// sn-scriptsync BG Script - scope: ${scriptObj?.scopeName}");\n\n`
						 + String.raw`${editor.document.getText(editor.selection)}`;
	scriptObj.field = 'bg';
	scriptObj.table = 'background'
	scriptObj.sys_id = my_id;
	scriptObj.fieldType = 'script';
	scriptObj.name = 'script'; 

	saveFieldAsFile(scriptObj)

	function pad2(n) { return n < 10 ? '0' + n : n } //helper for date id


};

async function bgScriptExecute(showWarning = true) {
	if (!serverRunning) {
		vscode.window.showInformationMessage("sn-scriptsync server must be running")
		return;
	}
	let scriptObj:any = true;
	let editor = vscode.window?.activeTextEditor;
	if (editor)
		scriptObj = eu.fileNameToObject(editor.document);

	if (scriptObj === true) {
		if (showWarning)
			eu.showMessage("Please open a scope file first.",3000);
		return; //not a valid file
	} 
	if(!editor.document.fileName.includes(path.sep + 'background' + path.sep)){
		vscode.window.showInformationMessage("Only files in /background directory can be executed")
		return;
	}
	if (!helperConnection.connected) {
		vscode.window.showInformationMessage("No WebSocket connection. Please open SN Utils helper tab in a browser via slashcommand /token");
		return;
	}

	scriptObj.instance.scope = scriptObj.scope; //expected like this in SN Utils scriptsync.js
	editor.document.save();
	scriptObj.executeScript = true;

	scriptObj.action = 'executeBackgroundScript';
    writeBGScriptStartToWebViewPanel(scriptObj);

	broadcastToHelperTab(scriptObj);

};

async function openInInstance(showWarning = true) {
	if (!serverRunning) {
		vscode.window.showInformationMessage("sn-scriptsync server must be running")
		return;
	}
	let scriptObj:any = true;
	let editor = vscode.window?.activeTextEditor;
	if (editor)
		scriptObj = eu.fileNameToObject(editor.document);

	if (scriptObj === true) {
		if (showWarning)
			eu.showMessage("Please open a scope file to open matching record.",3000);
		return; //not a valid file
	} 
	let url = scriptObj.instance.url + "/";

	if (scriptObj.tableName == 'sp_widget'){
		url += 'sp_config?id=widget_editor&sys_id=' + scriptObj.sys_id;
	}
	else {
		url += scriptObj.tableName + '.do?sys_id=' + scriptObj.sys_id;
	}
	vscode.env.openExternal(vscode.Uri.parse(url));
};

async function refreshFromInstance(showWarning = true) {
	if (!serverRunning) {
		vscode.window.showInformationMessage("sn-scriptsync server must be running")
		return;
	}
	let scriptObj:any = true;
	let editor = vscode.window?.activeTextEditor;
	if (editor)
		scriptObj = eu.fileNameToObject(editor.document);

	if (scriptObj === true) {
		if (showWarning)
			eu.showMessage("Please open a scope file...",3000);
		return; //not a valid file
	} 

	scriptObj.action = 'requestRecord';
	scriptObj.actionGoal = 'getCurrent';
	scriptObj.sys_id = scriptObj.sys_id + "?sysparm_fields=name,sys_updated_on,sys_updated_by,sys_scope.scope," + scriptObj.fieldName;
	requestRecords(scriptObj);

};

async function takeScreenshot(url?: string) {
	if (!serverRunning) {
		vscode.window.showErrorMessage("sn-scriptsync server must be running");
		return;
	}
	
	if (!helperConnection.connected) {
		vscode.window.showErrorMessage("No WebSocket connection. Please open SN Utils helper tab in a browser via slashcommand /token");
		return;
	}

	// If no URL provided, prompt user for one
	if (!url) {
		url = await vscode.window.showInputBox({
			prompt: 'Enter the URL to capture',
			placeHolder: 'https://instance.service-now.com/...',
			validateInput: (value) => {
				if (!value) {
					return 'URL is required';
				}
				if (!value.startsWith('http://') && !value.startsWith('https://')) {
					return 'URL must start with http:// or https://';
				}
				return null;
			}
		});

		if (!url) {
			return; // User cancelled
		}
	}

	// Generate a timestamp for the filename
	const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
	const fileName = `screenshot_${timestamp}.png`;

	// Get workspace path for saving
	const workspacePath = getWorkspaceRoot();
	if (!workspacePath) {
		vscode.window.showErrorMessage("No workspace folder open. Please open a folder first.");
		return;
	}

	// Create screenshots folder if it doesn't exist
	const screenshotsFolder = path.join(workspacePath, 'screenshots');
	if (!fs.existsSync(screenshotsFolder)) {
		fs.mkdirSync(screenshotsFolder, { recursive: true });
	}

	const screenshotRequest = {
		action: 'takeScreenshot',
		url: url,
		fileName: fileName,
		savePath: path.join(screenshotsFolder, fileName)
	};

	vscode.window.showInformationMessage(`Taking screenshot of ${url}...`);

	broadcastToHelperTab(screenshotRequest);
}

// Historical content lives in a read-only virtual document, outside the sync tree.
const updateSetBaselines = new Map<string, string>();
const updateSetBaselineLinks = new Map<string, string>();
const recordHistoryPanels = new Map<string, vscode.WebviewPanel>();
async function requireHistoryAccess(choose: boolean, allFields: boolean): Promise<boolean> {
	const access = updateSetComparisonAccess(choose, allFields, connectedHelperInfo);
	if (access === 'unresolved') throw new Error('The helper has not confirmed your SN Utils license yet. Wait for the license check or reload the helper tab, then retry.');
	if (access === 'proRequired') {
		const action = await vscode.window.showInformationMessage(
			'Choosing a saved baseline and comparing all record fields require SN Utils Pro or an active Trial. Automatic comparison with the best available baseline is free.',
			'Start free trial'
		);
		if (action === 'Start free trial') await vscode.env.openExternal(vscode.Uri.parse('https://snutils.com/trial?utm_source=scriptsync&utm_medium=referral&utm_campaign=update_set_compare'));
		return false;
	}
	return true;
}
async function compareRecordHistory(resource: vscode.Uri | undefined, choose: boolean, allFields = false, inspectOnly = false, selectedKey?: string) {
	try {
		if (!serverRunning || !helperConnection.connected) throw new Error('Start ScriptSync and open the SN Utils helper tab, then retry.');
		if (!await requireHistoryAccess(choose, allFields)) return;
		const document = resource ? await vscode.workspace.openTextDocument(resource) : vscode.window.activeTextEditor?.document;
		if (!document) throw new Error('Open a synced field file first.');
		const record = eu.fileNameToObject(document);
		if (record === true) throw new Error('Choose a synced record field file.');
		const fetch = scopePageFetcher(record.instance);
		const value = (v: any): string => String(v?.value ?? v ?? '');
		// Some metadata types use a natural key rather than table + sys_id.
		const current = await fetch(record.tableName, {
			sysparm_query: `sys_id=${record.sys_id}`, sysparm_fields: 'sys_update_name', sysparm_limit: '1', sysparm_display_value: 'false'
		});
		const updateName = value(current.rows[0]?.sys_update_name) || `${record.tableName}_${record.sys_id}`;
		const origin = record.instance.url.replace(/\/$/, '');
		const historyUrl = `${origin}/sys_update_version_list.do?sysparm_query=${encodeURIComponent('name=' + updateName)}`;
		const updatesUrl = `${origin}/sys_update_xml_list.do?sysparm_query=${encodeURIComponent('name=' + updateName)}`;
		const display = (v: any) => String(v?.display_value ?? v?.value ?? v ?? '');
		const history: HistoryBaseline[] = [];
		const failures: string[] = [];
		await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Reading record history…' }, async () => {
			// Read both sources independently: unavailable version history must not hide customer updates.
			for (const table of ['sys_update_xml', 'sys_update_version'] as const) {
				try {
					const result = await fetch(table, {
						sysparm_query: `name=${updateName}^ORDERBYDESCsys_updated_on^ORDERBYDESCsys_id`,
						sysparm_fields: table === 'sys_update_xml'
							? 'sys_id,update_set,update_set.name,update_set.state,remote_update_set,remote_update_set.name,remote_update_set.state,sys_updated_on,sys_updated_by'
							: 'sys_id,source,source_table,state,sys_created_on,sys_updated_on,sys_updated_by',
						sysparm_limit: '100', sysparm_display_value: 'all'
					});
					for (const row of result.rows) {
						const id = value(row.sys_id);
						if (!/^[a-f0-9]{32}$/i.test(id)) continue;
						const local = value(row.update_set), remote = value(row.remote_update_set);
						const state = display(local ? row['update_set.state'] : remote ? row['remote_update_set.state'] : row.state);
						const label = table === 'sys_update_version' ? `Saved version: ${display(row.source) || 'Record history'}`
							: `${local ? 'Local set' : remote ? 'Remote-linked set' : 'Customer update'}: ${display(local ? row['update_set.name'] : row['remote_update_set.name']) || 'Unlinked'}`;
						const setTable = local ? 'sys_update_set' : remote ? 'sys_remote_update_set' : table;
						const setId = local || remote || id;
						history.push({ table, id, label, state, date: historyDate(table, value(row.sys_created_on), value(row.sys_updated_on)), author: display(row.sys_updated_by),
							link: /^[a-f0-9]{32}$/i.test(setId) ? `${origin}/${setTable}.do?sys_id=${setId}` : historyUrl, payload: '',
							completed: !!local && value(row['update_set.state']) === 'complete', current: table === 'sys_update_version' && value(row.state) === 'current' });
					}
				} catch (error) { failures.push(historyReadError(table, error)); }
			}
		});
		sortHistory(history);
		const readPayload = historyPayloadReader(async entry => {
			try {
				const result = await fetch(entry.table, { sysparm_query: `sys_id=${entry.id}`, sysparm_fields: 'payload', sysparm_limit: '1', sysparm_display_value: 'false' });
				if (!result.rows.length || !value(result.rows[0]?.payload)) throw new Error('This saved snapshot is no longer readable. Refresh history or choose another entry.');
				return value(result.rows[0].payload);
			} catch (error) {
				const message = historyReadError(entry.table, error);
				if (!failures.includes(message)) failures.push(message);
				throw new Error(message);
			}
		});
		const recommend = async () => {
			const groups = [history.filter(entry => entry.completed), history.filter(entry => entry.table === 'sys_update_version'), history];
			for (const entries of groups) {
				const baseline = await findHistoryBaseline(entries, record.tableName, record.sys_id, record.fieldName, document.getText(), readPayload);
				if (baseline) return baseline;
			}
			return undefined;
		};
		const showHistory = async () => {
			const panelKey = document.uri.toString();
			recordHistoryPanels.get(panelKey)?.dispose();
			const panel = vscode.window.createWebviewPanel('snRecordHistory', `History: ${path.basename(document.fileName)}`, vscode.ViewColumn.Active, { enableScripts: true, localResourceRoots: [] });
			recordHistoryPanels.set(panelKey, panel);
			let disposed = false;
			let listener: vscode.Disposable | undefined;
			panel.onDidDispose(() => { disposed = true; listener?.dispose(); if (recordHistoryPanels.get(panelKey) === panel) recordHistoryPanels.delete(panelKey); });
			const recommendation = await recommend();
			if (disposed) return;
			panel.webview.html = recordHistoryHtml(`${record.instance.name} · ${record.tableName} · ${record.name} · ${record.fieldName}`, history, recommendation, failures, randomUUID().replace(/-/g, ''));
			let busy = false;
			listener = panel.webview.onDidReceiveMessage(async message => {
				if (busy || !message || typeof message.action !== 'string') return;
				const entry = history.find(item => `${item.table}:${item.id}` === message.key);
				busy = true;
				try {
					switch (message.action) {
						case 'recommended': await compareLoaded(false); break;
						case 'selected': case 'all':
							if (entry) await compareLoaded(true, message.action === 'all', `${entry.table}:${entry.id}`);
							break;
						case 'source': if (entry) await vscode.env.openExternal(vscode.Uri.parse(entry.link)); break;
						case 'versions': await vscode.env.openExternal(vscode.Uri.parse(historyUrl)); break;
						case 'updates': await vscode.env.openExternal(vscode.Uri.parse(updatesUrl)); break;
						case 'refresh': await compareRecordHistory(document.uri, false, false, true); break;
					}
				} catch (error) { vscode.window.showErrorMessage(`Record history: ${(error as Error).message}`); }
				finally { busy = false; await historyActionFeedback(() => disposed, () => panel.webview.postMessage({ action: 'ready' })); }
			});
		};
		const compareLoaded = async (choose: boolean, allFields = false, selectedKey?: string) => {
			if (!await requireHistoryAccess(choose, allFields)) return;
			let selected: HistoryBaseline | undefined;
			if (choose && selectedKey) {
				selected = history.find(entry => `${entry.table}:${entry.id}` === selectedKey);
				if (!selected) throw new Error('The selected snapshot is no longer available. Refresh record history and retry.');
			} else if (choose) {
				const pick = await vscode.window.showQuickPick(history.map(entry => ({ label: entry.label, description: `${entry.date} UTC · ${entry.state || 'State unavailable'}`, detail: `${entry.table} · ${entry.author}`, entry })),
					{ title: 'Choose a saved baseline', placeHolder: 'All set states and saved versions; latest 100 per source' });
				if (!pick) { if (!history.length) await showHistory(); return; }
				selected = pick.entry;
			} else {
				selected = await recommend();
			}
			if (!selected) {
				const action = await vscode.window.showInformationMessage('No different saved baseline is available for this field.',
					{ modal: true, detail: `${history.length} history entries found. Available snapshots may match your current contents or lack this field.${failures.length ? ' Some history could not be read: ' + failures.join('; ') : ''}` }, 'View available history');
				if (action) await showHistory();
				return;
			}
			await readPayload(selected);
			const setUrl = selected.link;
			const baselineLabel = `${selected.label} · ${selected.state || 'State unavailable'}`;
			const files = allFields ? recordFieldFiles(document.fileName, record) : [document.fileName];
			const skipped: string[] = [];
			let opened = 0;
			for (const file of files) {
				const target = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
				const fieldRecord = eu.fileNameToObject(target);
				if (fieldRecord === true || fieldRecord.sys_id !== record.sys_id || fieldRecord.tableName !== record.tableName) continue;
				let content: string;
				try { content = updateSetField(selected.payload, record.tableName, record.sys_id, fieldRecord.fieldName); }
				catch (error) {
					if (!allFields) throw error;
					skipped.push(`${fieldRecord.fieldName}: ${(error as Error).message}`);
					continue;
				}
				const baseline = vscode.Uri.from({ scheme: 'sn-update-set', path: '/' + randomUUID() + '/' + path.basename(file) });
				updateSetBaselines.set(baseline.toString(), content);
				updateSetBaselineLinks.set(baseline.toString(), setUrl);
				try {
					await vscode.commands.executeCommand('vscode.diff', baseline, target.uri,
						`${path.basename(file)}: ${baselineLabel} (${selected.date} UTC) ↔ Working file`, { preview: !allFields });
					opened++;
				} catch (error) { updateSetBaselines.delete(baseline.toString()); updateSetBaselineLinks.delete(baseline.toString()); throw error; }
			}
			const summary = allFields ? `Opened ${opened} field comparisons.${skipped.length ? ' Skipped: ' + skipped.join('; ') : ''}` : `Baseline: ${baselineLabel}.`;
			void Promise.resolve(vscode.window.showInformationMessage(summary, 'Open baseline source', 'View available history')).then(async action => {
				if (action === 'View available history') { await showHistory(); return; }
				if (action) await vscode.env.openExternal(vscode.Uri.parse(setUrl));
			}).catch(error => vscode.window.showErrorMessage(`Record history: ${(error as Error).message}`));
		};
		if (inspectOnly) await showHistory();
		else await compareLoaded(choose, allFields, selectedKey);
	} catch (error) {
		vscode.window.showErrorMessage(`ScriptSync compare: ${(error as Error).message}`);
	}
}
