/*
 * Assembles the AI agent instruction set from the section and command fragments
 * in agentrules/{sections,commands}/.
 *
 * Output (issue #148 — token-efficient, discovery-based layout):
 *   - agentrules/agentinstructions.md      slim always-loaded CORE: overview,
 *       workflow, critical AI guidelines, Agent API quickstart, an everyday
 *       command cheat-sheet, a grouped command index, and a routing table that
 *       points the agent at the on-demand skills below.
 *   - agentrules/agentreference.md         tiny managed REFERENCE block that
 *       imports agentinstructions.md. This (not the full core) is what the
 *       extension drops into tool-standard files (CLAUDE.md, AGENTS.md,
 *       .cursorrules, ...) so they stay small and are never overwritten.
 *   - agentrules/skills/<name>/SKILL.md    on-demand skills the agent only opens
 *       when a task needs the depth (full command catalog, form automation, etc.).
 *   - agentrules/skills/_skills.json        manifest of generated skill files so
 *       the extension can deterministically reconcile/delete orphans on update.
 *
 * The CORE carries a SN-SCRIPTSYNC managed-block marker; each SKILL.md carries a
 * SN-SCRIPTSYNC:SKILL marker. Both are stamped with INSTRUCTIONS_VERSION so the
 * extension can refresh user copies (and clean up removed skills) when it bumps.
 *
 * Run via `npm run build:agent-docs` (called automatically by `npm run compile`).
 */

import { buildCommandCatalog } from './build-command-catalog';
import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.resolve(__dirname, '..');
const AGENT_DIR = path.join(ROOT, 'agentrules');
const SECTIONS_DIR = path.join(AGENT_DIR, 'sections');
const COMMANDS_DIR = path.join(AGENT_DIR, 'commands');
const SKILLS_DIR = path.join(AGENT_DIR, 'skills');
const CORE_OUTPUT = path.join(AGENT_DIR, 'agentinstructions.md');
const REFERENCE_OUTPUT = path.join(AGENT_DIR, 'agentreference.md');
const MANIFEST_OUTPUT = path.join(SKILLS_DIR, '_skills.json');

// Revision of the generated instruction docs. This is INTENTIONALLY decoupled
// from the HTTP protocol version (src/agent/portFile.ts -> AGENT_API_VERSION):
// the managed block in users' instruction files (and the mirrored skills) is
// refreshed whenever this number increases, so bump it on ANY content change
// (wording, fixes, new sections, new skills). The marker is emitted as
// `instructionsSchemaVersion=N`. Older builds emitted `apiVersion=N`; the
// extension's refresh regex accepts both, so existing workspaces keep matching.
//   v2 -> v3: #141 typo fixes, import-vs-rename guidance, endpoint-discovery
//             algorithm, dual-transport migration notes.
//   v3 -> v4: new commands (get_record, delete_record, create_application,
//             add_column, get_served_url, navigate_and_screenshot,
//             rest_request); await:true write confirmation on update/create.
//   v4 -> v5: run_background_script + delete_application (background-script
//             cascade), screenshot exactUrl strict targeting + structured
//             E_SCREENSHOT_PERMISSION with one auto-retry.
//   v5 -> v6: live form / page control via the g_form bridge (navigate,
//             set_field, get_form_state, run_ui_action, click_element).
//   v6 -> v7: #148 — split the monolithic instructions into a slim core + an
//             on-demand agentrules/skills/ set (token efficiency).
//   v7 -> v8: stop clobbering tool-standard files (CLAUDE.md, AGENTS.md,
//             .cursorrules, ...). Those now receive only a tiny managed
//             REFERENCE block that imports agentinstructions.md, appended to
//             the user's own content — never a whole-file replace. agentre-
//             ference.md is the source for that block; agentinstructions.md
//             stays the single full source of truth.
//   v8 -> v9: added code_search (SN Utils GraphQL field-index code search, Pro).
//   v9 -> v10: code_search — documented full response shape (words, richer
//              stats, per-match matchingWords + lineMatches) and surfaced it in
//              the everyday cheat-sheet for inline discoverability.
//   v10 -> v11: browser debugger (CDP, Pro) — new snu-browser-debug skill +
//               commands (start/stop_network_capture, start/stop_console_capture,
//               capture_full_page, set/clear_dialog_handler, debugger_detach);
//               agent-api skill — how to resolve E_INSTANCE_REQUIRED with
//               multiple instances via _settings.json mtime (freshness as a
//               default pick, not an exclusivity test; one helper tab relays
//               for many instances), plus get_instance_info per-instance
//               recentlyActive / lastActiveAgeMs freshness fields, plus a new
//               one-shot list_instances command (local roster + freshest-first
//               ranking + suggested defaultInstance, no browser round-trip);
//               steer agents to fall back to capture_full_page (CDP, no per-tab
//               grant) on E_SCREENSHOT_PERMISSION when Pro/CDP is available.
//   v11 -> v12: #150 — `sn-scriptsync.agentInstructions.autoUpdate` opt-out:
//               when off, the extension stops injecting/refreshing the managed
//               reference block inside the user's own tool files (CLAUDE.md,
//               AGENTS.md, .cursorrules, ...) but still keeps agentinstructions.md
//               and agentrules/skills/ current for on-demand reference; header
//               documents how to keep the docs/skills up to date. Added
//               get_capabilities (helper-tab probe for license tier + CDP/browser-
//               debugger availability) so agents can preflight the snu-browser-debug
//               skill instead of probing with a CDP command. The browser-debugger
//               (CDP) commands are now OFF by default behind an opt-in
//               (`sn-scriptsync.browserDebugger.enabled`) — they return E_DISABLED
//               until enabled, and get_capabilities reports cdp.available:false
//               (reason E_DISABLED) when off.
//   v12 -> v13: get_capabilities now returns a `gates` block (createArtifacts,
//               restRequest, deleteRecords, backgroundScripts, browserDebugger,
//               fileFallback) so agents can preflight E_DISABLED from the API
//               alone. New typed create_table command (sys_db_object insert,
//               scope-prefixed name, base sys_ fields auto-created). add_column
//               gained optional attributes (display, mandatory, default,
//               read_only, reference_qual, choice, choices[]) so a column is
//               usable in one call. Docs: table-creation recipe, large/multi-
//               field payload encoding tip, and the activate_tab ->
//               capture_full_page(selector) widget-preview verify recipe.
//   v13 -> v14: review-before-sync for Agent API writes
//               (`sn-scriptsync.agentApi.reviewWrites`, default off). When on,
//               update_record / update_record_batch / create_artifact are NOT
//               pushed — they return `{ staged: true, reviewId, message }` and
//               wait in the VS Code Pending Saves queue for the user to approve
//               with Sync Now (or discard); `await` is ignored while staged.
//   v14 -> v15: new snu-aix-experience skill — build/edit ServiceNow AI
//               Experience (AIX) apps on the sys_aix_* tables: experiences,
//               pages, containers, custom Lit widgets + server data scripts,
//               left-nav menus, and record click-through. Covers routing/cache
//               rules, why creation needs a background script (REST = E_ACL),
//               the widget compile-metadata pattern, and the OOTB-widget /
//               app-shell gotchas.
//   v16 -> v17: clarify the browser-debugger prerequisites — the CDP adapter
//               ships only in the SN Utils Debug edition browser build
//               (E_CDP_UNAVAILABLE on the regular build) and *using* it needs an
//               active Pro subscription (E_PRO_REQUIRED); link the Debug edition.
//   v17 -> v18: screenshots route themselves — the browser captures via
//               activeTab when granted, silently via the Chrome debugger when
//               the build/license/setting allow it (capturedVia: "debugger"),
//               and only then asks for the icon click (retry window now ~10s);
//               check_connection reports the connected SN Utils build
//               (helper.debuggerAvailable, tier, proFeatures +
//               browserDebuggerEnabled); capture_full_page (and CDP responses
//               generally) return url/tabTitle so agents can verify they
//               captured the right tab without rendering the image; new
//               E_PAUSED error — the helper tab's pause switch blocks agent
//               commands until the user resumes; Agent API v7 — fixed port
//               1977 (ephemeral fallback), global port file
//               ~/.sn-scriptsync/agent-port.json, and self-describing docs
//               endpoints (GET /api/instructions, /api/skills[/<name>]).
//   v19 -> v20: added pull_records (and pull_artifacts alias) for bulk and single
//               artifact pulling to canonical local workspace files.
//   v21 -> v22: distinguish helper-observed instances from remembered folders
//               during auth resolution; document E_COMMAND_FAILED for an
//               approved review whose execution subsequently fails.
//   v22 -> v23: updates to existing records are gated. New `updateRecords`
//               permission covering update_record / update_record_batch /
//               run_ui_action; upload_attachment joins the createArtifacts
//               gate. Where nothing sets it, updateRecords follows
//               createArtifacts, so an older helper that publishes only the
//               five original gates still governs updates through the create
//               grant instead of refusing them.
//   v23 -> v24: added pull_scope: every scriptable artifact of one application
//               scope to canonical local files, paged past the Table API
//               limits (the Agent API counterpart of the Load Scope button).
//   v25 -> v26: create_records / update_records: up to 200 records on one
//               table per call, one review for the batch, an outcome per row
//               (succeeded, failed, not_attempted, unknown), no rollback;
//               get_batch_result collects a batch after a lost answer.
//   v26 -> v27: analyze_artifact_type: read-only type profiles (table,
//               catalog_item) to consult before building a composite artifact.
//   v27 -> v28: SKILL.md frontmatter descriptions are YAML double-quoted so
//               strict frontmatter parsers (Antigravity) accept the ": " in
//               them.
//   v28 -> v29: browser-debug skill: "Verify a change end to end" loop
//               (Pro / Trial): sync, capture, reproduce, read the form, stop,
//               screenshot, report evidence; free fallback stated explicitly.
//   v29 -> v30: download_attachment / delete_attachment; run_background_script
//               returns stdout, warnings, errors, logLines, executionId and
//               status next to the raw output, and is only retried after a
//               token refresh when the reply proves it never ran; guideline to
//               keep binary files and large results out of model context;
//               query_records checks field paths first (E_INVALID_QUERY,
//               E_QUERY_UNVERIFIABLE, validate:false).
//   v30 -> v31: explicit save and content-verification workflow; queue/review
//               boundaries and standalone update_record read-back failures;
//               reuse verified save results instead of duplicate agent reads.
//   v31 -> v32: query-based deletion in both hosts, read-only delete previews,
//               and Batch API permission and review requirements.
//   v32 -> v33: random-fill completion summaries and Workspace support.
//   v33 -> v34: slash-command delivery/completion statuses and built-in results.
//   v34 -> v35: Workspace /rnd entitlement, active-form behavior and Pro errors.
//   v35 -> v36: code_search exact table filters, array input and helper compatibility.
//   v36 -> v37: update_record reports only missing params and distinguishes
//               standalone persistence verification failures with E_VERIFY_FAILED.
//   v37 -> v38: smaller results (code_search compact, query_records coverage and
//               referenceLinks), normalized get_table_metadata columns, pull_scope
//               outcomes and E_DISCOVERY_FAILED, flow inline script limitation.
//   v38 -> v39: snu-aix-experience tells source-built Lux apps (edit the project,
//               deploy with sdk_deploy, never write their sys_aix_* records) apart
//               from record-composed ones, and adds the page self-description,
//               source recovery and the Lux shell.
//   v39 -> v40: one-call live discovery and a registry-generated command index.
//   v40 -> v41: browser debugger performance troubleshooting: get_page_metrics,
//               get_load_timing, start/stop_lifecycle_capture; network capture
//               gains timing per request, frame and source attribution, a
//               summary, the metadataOnly mode and the headers allowlist.
const INSTRUCTIONS_VERSION = 41;

// Marker that identifies a file as an extension-managed skill. The extension
// only ever deletes files that carry this marker, so user-authored files in the
// skills tree are never touched by the reconcile/cleanup step.
const SKILL_MARKER = `<!-- SN-SCRIPTSYNC:SKILL instructionsSchemaVersion=${INSTRUCTIONS_VERSION} -->`;

// --- Command catalog ---------------------------------------------------------
// Grouped for the auto-generated command index in the core. The flattened list
// is also the canonical command order inside the skills that own them.
const COMMAND_GROUPS: Array<{ label: string; cmds: string[] }> = [
	{ label: 'Connection & state', cmds: ['get_discovery', 'check_connection', 'get_capabilities', 'get_review_result', 'get_batch_result', 'list_instances', 'get_instance_info', 'get_sync_status', 'sync_now', 'get_last_error', 'clear_last_error'] },
	{ label: 'Records — write', cmds: ['update_record', 'update_record_batch', 'update_records', 'create_record', 'create_records', 'create_artifact', 'delete_record'] },
	{ label: 'Scoped-app ergonomics', cmds: ['create_application', 'create_table', 'add_column', 'delete_application', 'sdk_deploy', 'sdk_pull'] },
	{ label: 'Records — read', cmds: ['get_record', 'get_table_metadata', 'check_name_exists_remote', 'pull_records', 'pull_scope', 'analyze_artifact_type'] },
	{ label: 'Queries', cmds: ['query_records', 'get_parent_options', 'code_search'] },
	{ label: 'Escape hatches', cmds: ['rest_request', 'run_background_script'] },
	{ label: 'File-system helpers', cmds: ['list_tables', 'list_artifacts', 'check_name_exists', 'get_file_structure', 'validate_path'] },
	{ label: 'Browser helpers', cmds: ['open_in_browser', 'get_served_url', 'refresh_preview', 'take_screenshot', 'navigate_and_screenshot', 'run_slash_command', 'activate_tab', 'switch_context', 'upload_attachment', 'download_attachment', 'delete_attachment'] },
	{ label: 'Live form / page (g_form bridge)', cmds: ['navigate', 'set_field', 'get_form_state', 'run_ui_action', 'click_element'] },
	{ label: 'Browser debugger (CDP · Pro)', cmds: ['start_network_capture', 'stop_network_capture', 'start_console_capture', 'stop_console_capture', 'capture_full_page', 'set_dialog_handler', 'clear_dialog_handler', 'debugger_detach', 'get_page_metrics', 'get_load_timing', 'start_lifecycle_capture', 'stop_lifecycle_capture'] },
];

const COMMAND_ORDER = COMMAND_GROUPS.flatMap((g) => g.cmds);

// Commands handled by the g_form bridge live in the form-automation skill;
// debugger/CDP commands live in the browser-debug skill; all others live in the
// agent-api skill.
const FORM_COMMANDS = new Set(['navigate', 'set_field', 'get_form_state', 'run_ui_action', 'click_element']);
const CDP_COMMANDS = new Set(['start_network_capture', 'stop_network_capture', 'start_console_capture', 'stop_console_capture', 'capture_full_page', 'set_dialog_handler', 'clear_dialog_handler', 'debugger_detach', 'get_page_metrics', 'get_load_timing', 'start_lifecycle_capture', 'stop_lifecycle_capture']);

// The everyday cheat-sheet that stays inline in the core so common tasks are
// zero-hop. Keep this short — it is a teaser, not the catalog.
const EVERYDAY: Array<{ cmd: string; blurb: string }> = [
	{ cmd: 'query_records', blurb: 'Encoded-query any table. Always pass `fields` and `limit`; `more: true` means rows were left out.' },
	{ cmd: 'pull_records', blurb: 'Pull records from ServiceNow and write code fields to local files with _map.json sync.' },
	{ cmd: 'pull_scope', blurb: 'Pull every scriptable artifact of one application scope to local files in one call (paged, refreshable).' },
	{ cmd: 'get_record', blurb: 'Fetch one record by table + sys_id (e.g. confirm a write).' },
	{ cmd: 'update_record', blurb: 'Write one field with `field` + `content`, `await:true`; skip extra reads when the save is already verified.' },
	{ cmd: 'update_record_batch', blurb: 'Write several fields on one record with a `fields` object; read back only if not already verified.' },
	{ cmd: 'create_record', blurb: 'Create a plain data row (incident, task, user) — never drive the form UI to do this.' },
	{ cmd: 'create_artifact', blurb: 'Create a scriptable artifact incl. config fields via payload (not loose files).' },
	{ cmd: 'navigate_and_screenshot', blurb: 'Open a page and capture it in one call to verify state.' },
	{ cmd: 'code_search', blurb: 'Find existing code across script tables — `term` required (Pro). Pass `compact: true` first, then read the hits you need.' },
];

// --- Skill definitions -------------------------------------------------------
// Each skill is the source of truth for a domain. `sections`/`commands` are the
// fragment basenames (without .md) it owns, in emit order.
interface SkillDef {
	name: string;
	title: string;
	description: string;
	intro: string;
	sections: string[];
	commands: string[];
}

const SKILLS: SkillDef[] = [
	{
		name: 'snu-agent-api',
		title: 'SN ScriptSync — Agent API',
		description:
			'SN ScriptSync HTTP/file Agent API: endpoint discovery, auth, the full error-code table, and the complete command catalog (query_records, get_record, update_record, create_records / update_records for many rows, create_artifact, create_application, analyze_artifact_type, rest_request, screenshots, etc.). Read this before calling any Agent API command.',
		intro: 'Full reference for the SN ScriptSync Agent API and every command except the live-form g_form bridge (see the snu-form-automation skill) and the browser debugger (see the snu-browser-debug skill).',
		sections: ['70-agent-api'],
		commands: COMMAND_ORDER.filter((c) => !FORM_COMMANDS.has(c) && !CDP_COMMANDS.has(c)),
	},
	{
		name: 'snu-form-automation',
		title: 'SN ScriptSync — Live Form Automation',
		description:
			'Drive live ServiceNow forms via the g_form bridge (navigate, set_field, get_form_state, run_ui_action, click_element): insert vs update verbs, optimistic-write verification, auto-handled native dialogs, and auto-filling mandatory reference fields. Read this when automating or visually verifying a form/UI page/widget.',
		intro: 'How to control and verify live ServiceNow forms through the authenticated browser session.',
		sections: ['65-form-automation'],
		commands: ['navigate', 'set_field', 'get_form_state', 'run_ui_action', 'click_element'],
	},
	{
		name: 'snu-browser-debug',
		title: 'SN ScriptSync — Browser Debugger (CDP)',
		description:
			'Drive the connected ServiceNow tab through the Chrome DevTools Protocol (Pro): capture network requests + response bodies, capture console output and uncaught exceptions, take full-page/element screenshots beyond the viewport, and auto-handle (and record) native confirm/alert/prompt/beforeunload dialogs. Read this when you need network bodies, console errors, a whole-page screenshot, or dialog text — capabilities the normal content-script bridge cannot provide. Also read this to find out why a page is slow: request timing per phase, load milestones per frame, long tasks, ServiceNow load marks, memory and DOM size, without capturing response bodies or session data. Also holds the "Verify a change end to end" loop to run after any write that changes browser behaviour (Pro / Trial). Note the unavoidable Chrome debugger banner and the Pro requirement.',
		intro: 'Escalation layer that uses the Chrome debugger for what content scripts cannot do: network/console capture, full-page screenshots, native dialog handling, and performance measurements.',
		sections: ['66-browser-debug'],
		commands: ['start_network_capture', 'stop_network_capture', 'start_console_capture', 'stop_console_capture', 'capture_full_page', 'set_dialog_handler', 'clear_dialog_handler', 'debugger_detach', 'get_page_metrics', 'get_load_timing', 'start_lifecycle_capture', 'stop_lifecycle_capture'],
	},
	{
		name: 'snu-artifacts',
		title: 'SN ScriptSync — Artifacts & File Structure',
		description:
			'How sn-scriptsync maps ServiceNow artifacts to files: the instance/scope/table layout, naming conventions per artifact type, creating new artifacts, and the _map.json / structure.json files. Read this when creating, naming, or organizing ServiceNow files.',
		intro: 'Conventions for naming, creating, and organizing ServiceNow artifacts as local files.',
		sections: ['20-naming', '30-creating'],
		commands: [],
	},
	{
		name: 'snu-coding-standards',
		title: 'SN ScriptSync — Coding Standards & Security',
		description:
			'ServiceNow coding standards (scoped-app restrictions, server vs client APIs, best practices) and security guidance for the sn-scriptsync workflow. Read this when writing or reviewing ServiceNow script content.',
		intro: 'Coding standards and security practices for ServiceNow script content.',
		sections: ['40-coding-standards', '75-security'],
		commands: [],
	},
	{
		name: 'snu-aix-experience',
		title: 'SN ScriptSync — Lux / AI Experience (AIX)',
		description:
			'Build/edit ServiceNow Lux apps (AI Experience, AIX) on the sys_aix_* tables: experiences, pages, containers, custom Lit widgets + server data scripts, left-nav menus, and record click-through. Starts with telling a source-built app (edit the Lux project and deploy, never its records) from a record-composed one. Covers routing/cache rules, why creation needs a background script (REST = E_ACL), the widget compile-metadata pattern, and the OOTB-widget/app-shell gotchas. Read this before creating or modifying anything on the sys_aix_* tables.',
		intro:
			'How to work on a Lux app (AI Experience) without losing changes, and how to build a record-composed one end-to-end on the sys_aix_* tables: the data model, routing/cache rules, custom Lit widgets with server data, left-nav menus, and record click-through. This is a new, lightly-documented framework — the notes below are the field-tested recipe, including the dead ends to avoid.',
		sections: ['80-aix'],
		commands: [],
	},
	{
		name: 'snu-reference',
		title: 'SN ScriptSync — Deep Reference',
		description:
			'Extended reference appendix: detailed file-structure notes, table metadata caching, agent best-practices, and edge cases not covered by the core. Read this when you need depth the other skills do not cover.',
		intro: 'Appendix and deep-dive reference material.',
		sections: ['90-appendix'],
		commands: [],
	},
];

// --- Helpers -----------------------------------------------------------------
function readSection(name: string): string {
	const p = path.join(SECTIONS_DIR, `${name}.md`);
	if (!fs.existsSync(p)) {
		throw new Error(`[build-agent-docs] missing section fragment: ${name}.md`);
	}
	return fs.readFileSync(p, 'utf8').trimEnd();
}

function readCommand(name: string): string | null {
	const p = path.join(COMMANDS_DIR, `${name}.md`);
	if (!fs.existsSync(p)) {
		console.warn(`[build-agent-docs] missing command doc: ${name}.md`);
		return null;
	}
	return fs.readFileSync(p, 'utf8').trimEnd();
}

function listFragmentBasenames(dir: string): string[] {
	if (!fs.existsSync(dir)) return [];
	return fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, ''));
}

// Sections that stay in the always-loaded core, in reading order.
const CORE_SECTIONS = ['00-header', '10-overview', '50-workflow', '60-ai-guidelines', '15-agent-api-quickstart'];

function renderSkillsRoutingTable(): string {
	const rows = SKILLS.map(
		(s) => `| \`agentrules/skills/${s.name}/SKILL.md\` | ${s.description} |`,
	).join('\n');
	return [
		'## Agent Skills — load on demand',
		'',
		'To keep this file small, deep detail lives in skills you open **only when a task needs it**.',
		'Read the relevant `SKILL.md` (a normal workspace file) before doing the work it covers.',
		'',
		'| Skill | When to read it |',
		'|-------|-----------------|',
		rows,
	].join('\n');
}

function renderEverydayCheatSheet(): string {
	const rows = EVERYDAY.map((e) => `| \`${e.cmd}\` | ${e.blurb} |`).join('\n');
	return [
		'## Everyday commands (cheat-sheet)',
		'',
		'The commands you reach for most. Full parameters, responses, and the rest of the catalog are in the `snu-agent-api` skill.',
		'',
		'| Command | What it does |',
		'|---------|--------------|',
		rows,
	].join('\n');
}

// Map each command to the skill that owns its docs, derived from SKILLS so the
// command index always points at the right SKILL.md.
function buildCommandHome(): Map<string, string> {
	const home = new Map<string, string>();
	for (const skill of SKILLS) {
		for (const cmd of skill.commands) home.set(cmd, skill.name);
	}
	return home;
}

function renderCommandIndex(): string {
	const catalog = buildCommandCatalog();
	const categories = [...new Set(catalog.map(c => c.category))];
	const groups = categories.map(category => {
		const names = catalog.filter(c => c.category === category).map(c => `\`${c.name}\``).join(', ');
		return `- **${category}**: ${names}`;
	}).join('\n');
	return [
		'## Full command index',
		'',
		'Generated from the command registry. get_discovery reports which commands the connected host supports, their current availability, and parameter schemas.',
		'',
		groups,
	].join('\n');
}

function buildCore(): string {
	const header = [
		`<!-- SN-SCRIPTSYNC:BEGIN instructionsSchemaVersion=${INSTRUCTIONS_VERSION} -->`,
		`<!-- apiVersion: ${INSTRUCTIONS_VERSION} -->`,
		`<!-- generated by scripts/build-agent-docs.ts — edit fragments in agentrules/{sections,commands}/ -->`,
	].join('\n');

	const parts = [
		header,
		readSection('00-header'),
		readSection('10-overview'),
		renderSkillsRoutingTable(),
		readSection('50-workflow'),
		readSection('60-ai-guidelines'),
		readSection('15-agent-api-quickstart'),
		renderEverydayCheatSheet(),
		renderCommandIndex(),
	];

	return parts.filter(Boolean).join('\n\n') + '\n\n<!-- SN-SCRIPTSYNC:END -->\n';
}

// The slim REFERENCE block dropped into tool-standard instruction files
// (CLAUDE.md, AGENTS.md, .cursorrules, ...). It deliberately carries NO content
// of its own beyond a pointer to agentinstructions.md, so these user-authored
// files stay tiny (well under Claude's recommended size) and never go stale.
// The `@agentinstructions.md` line is a project-relative import for tools that
// support it (Claude Code, Cursor); for the rest it reads as a plain reference.
function buildReference(): string {
	const body = [
		'## ServiceNow Script Sync (sn-scriptsync)',
		'',
		'This workspace uses the **sn-scriptsync** VS Code extension to sync ServiceNow',
		'artifacts with local files and exposes a local HTTP Agent API for AI tools.',
		'',
		'The full ServiceNow conventions, the Agent API reference, and the on-demand',
		'skills live in [`agentinstructions.md`](agentinstructions.md). Read it before',
		'working with ServiceNow artifacts or calling the Agent API.',
		'',
		'@agentinstructions.md',
	].join('\n');

	return [
		`<!-- SN-SCRIPTSYNC:BEGIN instructionsSchemaVersion=${INSTRUCTIONS_VERSION} -->`,
		`<!-- apiVersion: ${INSTRUCTIONS_VERSION} -->`,
		'<!-- Managed by the sn-scriptsync VS Code extension and refreshed automatically.',
		'     This is only a small pointer to agentinstructions.md so this file stays tiny.',
		'     Add your own notes OUTSIDE these markers — they are preserved across updates. -->',
		'',
		body,
		'',
		'<!-- SN-SCRIPTSYNC:END -->',
		'',
	].join('\n');
}

/** Encode a string as a YAML double-quoted scalar (YAML 1.2 §7.3.1). */
function yamlQuote(value: string): string {
	return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ')}"`;
}

function buildSkill(skill: SkillDef): string {
	// The description is emitted as a YAML double-quoted scalar: a plain scalar
	// may not contain ": " (or start with special characters), and strict
	// frontmatter parsers (Google Antigravity, for one) reject the file
	// when it does. Claude Code and Cursor are lenient, but quoting is valid
	// for every parser.
	const frontmatter = ['---', `name: ${skill.name}`, `description: ${yamlQuote(skill.description)}`, '---'].join('\n');

	const blocks: string[] = [frontmatter, SKILL_MARKER, `# ${skill.title}`, skill.intro];

	for (const sec of skill.sections) {
		blocks.push(readSection(sec));
	}

	if (skill.commands.length) {
		blocks.push('## Commands');
		for (const cmd of skill.commands) {
			const body = readCommand(cmd);
			if (body) blocks.push(body);
		}
	}

	return blocks.filter(Boolean).join('\n\n') + '\n';
}

// Fail the build if any fragment is unowned or owned twice — this is what keeps
// the core + skills a complete, non-overlapping partition of the fragments.
function validateCoverage() {
	const allSections = new Set(listFragmentBasenames(SECTIONS_DIR));
	const allCommands = new Set(listFragmentBasenames(COMMANDS_DIR));

	const sectionOwner = new Map<string, string>();
	const commandOwner = new Map<string, string>();
	const errors: string[] = [];

	const claimSection = (name: string, owner: string) => {
		if (!allSections.has(name)) errors.push(`section "${name}" referenced by ${owner} does not exist`);
		if (sectionOwner.has(name)) errors.push(`section "${name}" owned by both ${sectionOwner.get(name)} and ${owner}`);
		sectionOwner.set(name, owner);
	};
	const claimCommand = (name: string, owner: string) => {
		if (!allCommands.has(name)) errors.push(`command "${name}" referenced by ${owner} does not exist`);
		if (commandOwner.has(name)) errors.push(`command "${name}" owned by both ${commandOwner.get(name)} and ${owner}`);
		commandOwner.set(name, owner);
	};

	CORE_SECTIONS.forEach((s) => claimSection(s, 'core'));
	for (const skill of SKILLS) {
		skill.sections.forEach((s) => claimSection(s, skill.name));
		skill.commands.forEach((c) => claimCommand(c, skill.name));
	}

	for (const s of allSections) {
		if (!sectionOwner.has(s)) errors.push(`section "${s}" is not referenced by the core or any skill (orphan)`);
	}
	for (const c of allCommands) {
		if (!commandOwner.has(c)) errors.push(`command "${c}" is not referenced by any skill (orphan)`);
	}

	if (errors.length) {
		console.error('[build-agent-docs] coverage validation failed:');
		errors.forEach((e) => console.error(`  - ${e}`));
		process.exit(1);
	}
}

// Writes only when the content differs, and remembers whether anything did, so
// an unchanged rebuild leaves every file (and the manifest timestamp) as it was.
let outputsChanged = false;
function writeIfChanged(file: string, content: string) {
	let current: string | undefined;
	try { current = fs.readFileSync(file, 'utf8'); } catch { current = undefined; }
	if (current === content) return;
	fs.writeFileSync(file, content);
	outputsChanged = true;
}

function main() {
	validateCoverage();

	// Core
	const core = buildCore();
	writeIfChanged(CORE_OUTPUT, core);
	const coreLines = core.split('\n').length;

	// Slim reference block for tool-standard files (CLAUDE.md, AGENTS.md, ...).
	const reference = buildReference();
	writeIfChanged(REFERENCE_OUTPUT, reference);

	// Skills (fresh dir contents for the generated files; user files, if any, are
	// left in place — we only rewrite the files we own).
	fs.mkdirSync(SKILLS_DIR, { recursive: true });
	const manifestFiles: string[] = [];
	for (const skill of SKILLS) {
		const rel = path.join(skill.name, 'SKILL.md');
		const dest = path.join(SKILLS_DIR, rel);
		fs.mkdirSync(path.dirname(dest), { recursive: true });
		writeIfChanged(dest, buildSkill(skill));
		manifestFiles.push(rel.split(path.sep).join('/'));
	}

	// Manifest — paths are relative to the skills dir so the extension can mirror
	// + reconcile against whatever workspace it runs in.
	let previous: any;
	try { previous = JSON.parse(fs.readFileSync(MANIFEST_OUTPUT, 'utf8')); } catch { previous = undefined; }
	const files = manifestFiles.sort();
	const sameAsBefore = !outputsChanged && previous?.version === INSTRUCTIONS_VERSION && previous?.marker === SKILL_MARKER
		&& JSON.stringify(previous?.files) === JSON.stringify(files) && typeof previous?.generatedAt === 'string';
	const manifest = {
		version: INSTRUCTIONS_VERSION,
		generatedAt: sameAsBefore ? previous.generatedAt : new Date().toISOString(),
		marker: SKILL_MARKER,
		files,
	};
	writeIfChanged(MANIFEST_OUTPUT, JSON.stringify(manifest, null, 2) + '\n');

	console.log(
		`[build-agent-docs] wrote core (${coreLines} lines), reference (${reference.split('\n').length} lines), ` +
			`${SKILLS.length} skills, ${COMMAND_ORDER.length} commands, manifest v${INSTRUCTIONS_VERSION}`,
	);
}

main();
