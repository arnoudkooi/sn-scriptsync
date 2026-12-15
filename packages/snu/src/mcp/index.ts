import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { TOOLS, getToolByName, SCHEMA_DESCRIPTION } from '../registry.js';
import { ScriptSyncClient, discoverBridge, checkHealth } from '../client.js';
import { StandaloneBridge } from '../server/standalone.js';
import { reclaimPort } from '../cli/portReclaim.js';
import { resolveBridgeAttachment } from '../cli/attachment.js';
import {
  mcpBridgeMode,
  spawnDetachedBridge,
  waitForDetachedBridge,
  probeServingBridge,
  servingGuard,
  isPidAlive,
} from '../cli/detach.js';
import { VERSION } from '../version.js';

// Surfaced verbatim by MCP clients. This is the only guidance an agent that
// reaches the bridge over MCP ever sees: it has no access to the ScriptSync
// agent rules unless it happens to be working inside a sync workspace. Keep it
// short and keep it about routing (which tool for which job), not features.
const SERVER_INSTRUCTIONS = [
  'These tools drive a live ServiceNow instance through the user\'s authenticated browser session.',
  '',
  'Start of session: call snu_discover once. It reports live commands, schemas, the selected instance,',
  'session, license tier and command-specific permissions. Inspect one command with command and params.',
  'If the host returns E_UNKNOWN_COMMAND, use snu_get_context and snu_negotiate for this older host.',
  'Every ServiceNow-touching tool needs the SN Utils',
  'helper tab open in the browser; without it you get E_BROWSER_DISCONNECTED, which is a setup step for',
  'the user, not a tool failure.',
  '',
  'Choosing a write tool:',
  '- Plain data row (incident, task, sys_user, sys_user_group, cmdb_ci, sc_request, ...) -> snu_create_record.',
  '- Scriptable artifact (Script Include, Business Rule, Client Script, UI Action, widget) -> snu_create_artifact,',
  '  which also tracks the record locally when connected to VS Code. Pass scope when the user has said',
  '  which application they are working in. Omitting it uses the session\'s current application;',
  '  check the inserted record\'s sys_scope in the result.',
  '- Changing a field on an existing record -> snu_update_record.',
  '- Changing several fields on one record -> snu_update_record_batch.',
  '- Creating or changing many records on one table -> snu_create_records / snu_update_records (one review, an outcome per row, no rollback; collect late results with snu_get_batch_result).',
  '- Before building a table or catalog item you have not built on this instance -> snu_analyze_artifact_type (read-only; ask the user about anything it labels choice).',
  '- Attaching a file to a record -> snu_upload_attachment.',
  '- Anything the typed tools do not cover (Aggregate API, scripted REST) -> snu_rest_request.',
  '- snu_discover lists supported commands and next steps for unavailable features.',
  '',
  'E_REVIEW_PENDING means the user must approve in the helper tab, or the approved command is still',
  'running. Use snu_get_review_result with the returned reviewId. Never repeat the original write.',
  '',
  'Do not create or edit records by driving the browser UI. snu_navigate, snu_set_form_field and',
  'snu_run_ui_action exist to exercise real form behaviour (client scripts, UI policies, mandatory-field',
  'handling) and to show the user something on screen. Using them as a way to write data is slow, silently',
  'lossy, and leaves half-filled forms behind when a step fails.',
  '',
  'E_DISABLED means a permission gate is off. It is a deliberate user setting, not an obstacle to work',
  'around: report which gate and how to enable it, then stop. Never substitute a different mechanism',
  '(browser UI, background script) to achieve a write the user has gated off.',
  '',
  'Saving to ServiceNow requires an explicit write through the appropriate tool; editing a local file',
  'alone is not a remote save. Execute the authorized write, then verify the changed content before',
  'reporting completion. A successful verified:true result with matching persisted values already',
  'confirms the save: do not call snu_get_record again just to verify it. Only when the save has run',
  'without that confirmation, call snu_get_record on the same instance and record and compare the changed fields.',
  'updated:true, a PATCH response or a higher sys_mod_count alone is not content verification.',
  'staged:true means the user must approve the file in VS Code Pending Saves; do not bypass that hold.',
  'If details.writeAcknowledged is true but verification failed, inspect the saved state before deciding',
  'whether to retry. Journal fields such as work_notes need verification of their sys_journal_field entry;',
  'do not repeat an acknowledged journal write just because the parent record field did not match.',
  'Report saved and verified, awaiting approval, or local-only/unverified, naming the exact next action',
  'when blocked. Do not claim a save succeeded merely because a tool call completed.',
].join('\n');

export async function createMcpServer(): Promise<McpServer> {
  const server = new McpServer(
    {
      name: 'sn-utils',
      version: VERSION,
    },
    { instructions: SERVER_INSTRUCTIONS }
  );

  const client = new ScriptSyncClient();

  // Helper to execute a tool and wrap errors into isError tool responses
  async function executeTool(name: string, args: Record<string, any>) {
    const tool = getToolByName(name);
    if (!tool) {
      return {
        isError: true,
        content: [{ type: 'text' as const, text: `Unknown tool: ${name}` }],
      };
    }

    try {
      if (name === 'snu_get_context') {
        const result = await client.getContext(args.instance);
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        };
      }

      const mapped = tool.mapInput(args);
      const resp = await client.execute(mapped, tool.timeoutMs);
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(resp.result, null, 2) }],
      };
    } catch (err: any) {
      if (err?.code === 'E_REVIEW_PENDING') {
        return { content: [{ type: 'text' as const, text: JSON.stringify({
          status: 'pending', code: err.code, message: err.message, ...err.details,
          next: 'Call snu_get_review_result with this reviewId; do not re-issue the original command.',
        }, null, 2) }] };
      }
      // Not a tool failure: the browser helper tab simply is not open. Return
      // a normal result with instructions so the agent guides the user
      // instead of surfacing (or retry-looping on) a raw error.
      // A record batch that was already sent keeps its batchId: never tell the
      // agent to simply run it again, that can create the rows twice.
      if (err?.code === 'E_BROWSER_DISCONNECTED' && !err?.details?.batchId) {
        const steps: string[] = Array.isArray(err.details?.guidance) && err.details.guidance.length
          ? err.details.guidance
          : ['Open the ServiceNow instance in the browser, type /token in the SN Utils slash palette to open the helper tab, keep it open, then retry.'];
        return {
          content: [
            {
              type: 'text' as const,
              text:
                'ServiceNow is not connected yet: the SN Utils helper tab is not open in the browser. ' +
                'This is a setup step only the user can do. Ask the user to:\n' +
                steps.map((s, i) => `${i + 1}. ${s}`).join('\n') +
                '\nThen run this tool again. Readiness can be checked with snu_get_context.',
            },
          ],
        };
      }
      console.error(`[snu-mcp] Error executing ${name}:`, err?.message || err);
      const userFeedback = err.details?.userFeedback ? ` - User Feedback: "${err.details.userFeedback}"` : '';
      // Structured details (a batch's per-row outcomes and batchId, a review
      // id) are what an agent needs to recover safely; never drop them.
      let detailText = '';
      if (err?.details && typeof err.details === 'object' && Object.keys(err.details).length) {
        try { detailText = `\nDetails: ${JSON.stringify(err.details, null, 2)}`; } catch { /* unserializable: message only */ }
      }
      return {
        isError: true,
        content: [
          {
            type: 'text' as const,
            text: `Error (${err?.code || 'E_COMMAND_FAILED'}): ${err?.message || err}${userFeedback}${detailText}`,
          },
        ],
      };
    }
  }

  const paritySchemas = {
    snu_discover: { instance: z.string().optional(), command: z.string().optional(), category: z.string().optional(), includeSchemas: z.boolean().optional(), params: z.record(z.string(), z.any()).optional() },
    snu_negotiate: {},
    snu_auth_status: { instance: z.string().optional() },
    snu_pull_records: {
      table: z.string(), query: z.string().optional(), sys_id: z.string().optional(),
      fields: z.string().optional(), limit: z.number().int().min(1).max(500).optional(),
      instance: z.string().optional(),
    },
    snu_pull_scope: {
      scope: z.string(), tables: z.string().optional(),
      limit: z.number().int().min(1).max(10000).optional(), includeRecords: z.boolean().optional(),
      instance: z.string().optional(),
    },
    snu_update_record_batch: {
      table: z.string(), sys_id: z.string(), fields: z.record(z.string(), z.any()).optional(),
      fieldsFile: z.string().optional().describe('JSON file inside the local MCP workspace, alternative to fields'),
      instance: z.string().optional(),
    },
    snu_upload_attachment: {
      table: z.string(), sys_id: z.string(), filePath: z.string().optional(),
      imageData: z.string().optional(), fileName: z.string().optional(), contentType: z.string().optional(),
      instance: z.string().optional(),
    },
    snu_get_review_result: {
      reviewId: z.string(), waitSeconds: z.number().min(0).max(55).optional(),
    },
    snu_download_attachment: {
      sys_id: z.string().describe('32-character sys_attachment sys_id'),
      filePath: z.string().optional().describe('Target file inside the bridge workspace; relative paths resolve under the instance folder'),
      overwrite: z.boolean().optional().describe('Replace an existing file (default false)'),
      maxBytes: z.number().int().min(1).max(52_428_800).optional().describe('Refuse larger attachments (default and maximum 50 MB)'),
      instance: z.string().optional(),
    },
    snu_delete_attachment: {
      sys_id: z.string().describe('32-character sys_attachment sys_id'),
      confirm: z.boolean().optional().describe('Must be set to true to execute deletion'),
      dryRun: z.boolean().optional().describe('Return the attachment without deleting it'),
      instance: z.string().optional(),
    },
    ...Object.fromEntries((['create', 'update'] as const).map(mode => [`snu_${mode}_records`, {
      table: z.string(),
      rows: z.array(z.record(z.string(), z.any())).max(200).optional().describe(mode === 'create' ? 'One field-value object per new record' : 'One { sys_id, ...fields } object per record'),
      rowsFile: z.string().optional().describe('JSON file with the rows array inside the local MCP workspace, alternative to rows'),
      ...(mode === 'create' ? { scope: z.string().optional().describe('Application scope name or sys_id, or "global"') } : {}),
      continueOnError: z.boolean().optional(), dryRun: z.boolean().optional(),
      deadlineMinutes: z.number().min(1).max(30).optional(), instance: z.string().optional(),
    }])),
    snu_get_batch_result: { batchId: z.string(), instance: z.string().optional() },
    snu_analyze_artifact_type: {
      type: z.enum(['table', 'catalog_item']), roots: z.array(z.string()).max(30).optional(), query: z.string().optional(),
      scope: z.string().optional(), sample: z.number().int().min(1).max(30).optional(), detail: z.boolean().optional(),
      refresh: z.boolean().optional(), instance: z.string().optional(),
    },
  };
  for (const [name, schema] of Object.entries(paritySchemas)) {
    const tool = getToolByName(name)!;
    server.tool(name, tool.description, schema, async (args: Record<string, any>) => executeTool(name, args));
  }

  // 1. Code Search
  server.tool(
    'snu_code_search',
    'Fast SN Utils GraphQL field-index code search across Script Includes, Business Rules, Client Scripts, UI Actions, and Flow Actions. Requires SN Utils Pro. Inline scripts in flows are not searched: Flow Designer stores the action inputs of a flow compressed. Script steps in custom actions are searched.',
    {
      term: z.string().min(2).describe('Search keyword or phrase (min 2 chars)'),
      tables: z.union([z.string(), z.array(z.string())]).optional().describe('Optional exact table names as a comma-separated string or array'),
      limit: z.number().int().min(1).max(500).default(50).optional().describe('Max hits to return'),
      activeOnly: z.boolean().default(false).optional().describe('Only search active records'),
      instance: z.string().optional().describe('Target instance name/folder (optional)'),
    },
    async (args) => executeTool('snu_code_search', args)
  );

  // 2. Schema
  server.tool(
    'snu_get_schema',
    SCHEMA_DESCRIPTION,
    {
      table: z.string().describe('ServiceNow table name (e.g. incident, sys_user)'),
      choices: z.boolean().optional().describe('Include { value, label } choices per choice field (otherwise only choiceCount)'),
      instance: z.string().optional().describe('Target instance name/folder (optional)'),
    },
    async (args) => executeTool('snu_get_schema', args)
  );

  // 3. Context
  server.tool(
    'snu_get_context',
    'Inspect active ServiceNow connection status, helper tab state, license tier, available instances, and permission gates.',
    {
      instance: z.string().optional().describe('Target instance name/folder (optional)'),
    },
    async (args) => executeTool('snu_get_context', args)
  );

  // 4. Query Records
  server.tool(
    'snu_query_records',
    getToolByName('snu_query_records')!.description,
    {
      table: z.string().describe('Table name to query'),
      query: z.string().optional().describe('ServiceNow encoded query string (e.g. active=true^priority=1)'),
      fields: z.string().optional().describe('Comma-separated field list to project'),
      limit: z.number().int().min(1).max(500).default(10).optional().describe('Max records to return'),
      orderBy: z.string().optional().describe('Order by field expression (e.g. sys_created_on or ORDERBYDESCsys_created_on)'),
      validate: z.boolean().optional().describe('false runs the query without checking its field paths (default true)'),
      instance: z.string().optional().describe('Target instance name/folder (optional)'),
    },
    async (args) => executeTool('snu_query_records', args)
  );

  // 5. Get Record
  server.tool(
    'snu_get_record',
    'Fetch a single record by sys_id with optional field projection.',
    {
      table: z.string().describe('Table name'),
      sys_id: z.string().describe('32-character record sys_id'),
      fields: z.string().optional().describe('Comma-separated field list (optional)'),
      instance: z.string().optional().describe('Target instance name/folder (optional)'),
    },
    async (args) => executeTool('snu_get_record', args)
  );

  // 6. Create Artifact
  server.tool(
    'snu_create_artifact',
    getToolByName('snu_create_artifact')!.description,
    {
      table: z.string().describe('Target ServiceNow artifact table (e.g. sys_script_include)'),
      name: z.string().describe('Artifact name (will be mapped into fields.name)'),
      fields: z.record(z.string(), z.any()).optional().describe('Additional field-value dictionary (e.g. script, description)'),
      fieldsFile: z.string().optional().describe('JSON file inside the local MCP workspace, alternative to fields'),
      scope: z
        .string()
        .optional()
        .describe('Application scope name (e.g. x_acme_app) or sys_id, or "global". Omit to use the session\'s current application; the result reports where it landed.'),
      instance: z.string().optional().describe('Target instance name/folder (optional)'),
    },
    async (args) => executeTool('snu_create_artifact', args)
  );

  // 7. Update Record
  server.tool(
    'snu_update_record',
    'Update a field on an existing ServiceNow record with synchronous persistence verification. Covered by the updateRecords permission, which is on by default and follows createArtifacts where it is not set on its own. Note: If review mode is enabled in VS Code settings, the write is staged for manual approval rather than applied immediately.',
    {
      table: z.string().describe('Table name'),
      sys_id: z.string().describe('Record sys_id'),
      field: z.string().describe('Field name to update (e.g. script, short_description)'),
      value: z.string().describe('New field content'),
      instance: z.string().optional().describe('Target instance name/folder (optional)'),
    },
    async (args) => executeTool('snu_update_record', args)
  );

  // 8. Delete Record
  server.tool(
    'snu_delete_record',
    'Delete one record by sys_id, or bulk-delete the records matching an encoded query (query + limit). Destructive: disabled by default (deleteRecords.enabled) and requires confirm: true or dryRun: true. A single delete echoes the display value; a bulk delete reports an outcome per record. dryRun lists what would be deleted without deleting anything.',
    {
      table: z.string().describe('Table name'),
      sys_id: z.string().optional().describe('Record sys_id (single mode)'),
      query: z.string().optional().describe('Encoded query selecting the records to delete (bulk mode, instead of sys_id)'),
      limit: z.number().int().positive().optional().describe('Most records the bulk delete may remove (bulk mode, required unless dryRun)'),
      confirm: z.boolean().describe('Must be set to true to execute deletion'),
      dryRun: z.boolean().optional().describe('When true, returns the record(s) that would be deleted without deleting'),
      instance: z.string().optional().describe('Target instance name/folder (optional)'),
    },
    async (args) => executeTool('snu_delete_record', args)
  );

  // 9. Run Background Script
  server.tool(
    'snu_run_background_script',
    'Execute server-side JavaScript on the instance via Background Scripts and return captured output. Gated by backgroundScripts.enabled.',
    {
      script: z.string().describe('JavaScript code to execute on the instance'),
      instance: z.string().optional().describe('Target instance name/folder (optional)'),
    },
    async (args) => executeTool('snu_run_background_script', args)
  );

  // 10. Get Form State
  server.tool(
    'snu_get_form_state',
    'Read live form table, sys_id, new-record state, and field values from the active connected ServiceNow browser tab.',
    {
      fields: z.array(z.string()).optional().describe('Optional list of specific field names to read'),
      url: z.string().optional().describe('Target tab URL pattern (optional)'),
      tabId: z.number().int().optional().describe('Specific browser tab ID (optional)'),
      instance: z.string().optional().describe('Target instance name/folder (optional)'),
    },
    async (args) => executeTool('snu_get_form_state', args)
  );

  // 11. Set Form Field
  server.tool(
    'snu_set_form_field',
    'Set a field value on the active ServiceNow form via g_form.setValue (triggers client scripts and UI policies).',
    {
      field: z.string().describe('Field name to set'),
      value: z.string().describe('New value to set'),
      displayValue: z.string().optional().describe('Optional display value for reference fields'),
      url: z.string().optional().describe('Target tab URL pattern (optional)'),
      tabId: z.number().int().optional().describe('Specific browser tab ID (optional)'),
      focus: z.boolean().default(false).optional().describe('Bring the browser tab to the front. By default the tab stays in the background so the user can keep working'),
      instance: z.string().optional().describe('Target instance name/folder (optional)'),
    },
    async (args) => executeTool('snu_set_form_field', args)
  );

  // 12. Run UI Action
  server.tool(
    'snu_run_ui_action',
    'Trigger a UI action on the active form (e.g. save, submit, sysverb_update).',
    {
      uiAction: z.string().describe('Action name or sysverb verb (e.g. save, sysverb_update)'),
      suppressDialogs: z.boolean().default(true).optional().describe('Auto-confirm browser dialogs'),
      url: z.string().optional().describe('Target tab URL pattern (optional)'),
      tabId: z.number().int().optional().describe('Specific browser tab ID (optional)'),
      focus: z.boolean().default(false).optional().describe('Bring the browser tab to the front. By default the tab stays in the background so the user can keep working'),
      instance: z.string().optional().describe('Target instance name/folder (optional)'),
    },
    async (args) => executeTool('snu_run_ui_action', args)
  );

  // 13. Navigate
  server.tool(
    'snu_navigate',
    'Navigate connected ServiceNow browser tab to a URL and wait for page load to finish.',
    {
      url: z.string().describe('ServiceNow URL to navigate to'),
      tabId: z.number().int().optional().describe('Specific tab ID to navigate (optional)'),
      newTab: z.boolean().default(false).optional().describe('Open in a new tab instead of active tab'),
      waitForLoad: z.boolean().default(true).optional().describe('Wait for page load event before returning'),
      discardUnsaved: z.boolean().default(true).optional().describe('Bypass unsaved changes warnings'),
      focus: z.boolean().default(false).optional().describe('Bring the browser tab to the front. By default the tab stays in the background so the user can keep working'),
      instance: z.string().optional().describe('Target instance name/folder (optional)'),
    },
    async (args) => executeTool('snu_navigate', args)
  );

  // 14. Take Screenshot
  server.tool(
    'snu_take_screenshot',
    'Capture a screenshot of a ServiceNow page tab and save it under screenshots/ in the workspace. Uses the tab\'s one-time grant (the user clicks the SN Utils icon on that tab once, E_SCREENSHOT_PERMISSION until then). With the Browser Debugger permission on for snu (the user runs `snu permissions set browserDebugger on`) and the SN Utils Debug edition with Pro, it captures through the Chrome debugger with no click.',
    {
      url: z.string().optional().describe('URL pattern of the tab to capture'),
      tabId: z.number().int().optional().describe('Specific tab ID to capture'),
      fileName: z.string().optional().describe('Optional custom filename (defaults to timestamped PNG)'),
      exactUrl: z.boolean().default(false).optional().describe('Require exact URL match'),
      focus: z.boolean().default(false).optional().describe('Leave the captured tab in front afterwards. By default the capture switches back to the tab the user had open'),
      instance: z.string().optional().describe('Target instance name/folder (optional)'),
    },
    async (args) => {
      if (!args.url && args.tabId === undefined) {
        args.url = 'https://*.service-now.com/*';
      }
      return executeTool('snu_take_screenshot', args);
    }
  );

  // 15. Create Record
  server.tool(
    'snu_create_record',
    'Create a record on any ServiceNow table by inserting it through the REST API (POST /api/now/table/<table>). This is the correct way to create ordinary data rows: incidents, tasks, users, groups, CMDB CIs, catalog items, anything whose display field is not "name". The inserted record is returned in the response, so no separate read-back is needed. Prefer this over driving the browser UI (navigate + set field + run UI action), which is slower and far more fragile. Covered by the same createArtifacts permission as the other create commands, which is on by default. For scriptable artifacts (Script Include, Business Rule, ...) use snu_create_artifact instead so the record is tracked locally.',
    {
      table: z.string().describe('Table to insert into (e.g. incident, sc_task, sys_user)'),
      fields: z
        .record(z.string(), z.any())
        .describe('Field-value dictionary for the new record. Use raw values (sys_id for reference fields, choice value for choice fields), not display labels.'),
      instance: z.string().optional().describe('Target instance name/folder (optional)'),
    },
    async (args) => executeTool('snu_create_record', args)
  );

  // 16. REST Request
  server.tool(
    'snu_rest_request',
    'Call any ServiceNow REST endpoint through the authenticated browser session. The escape hatch for what the typed tools do not cover (Attachment API, Aggregate API, Import Set API, scripted REST APIs). GET is always allowed; POST/PUT/PATCH need the restRequest gate and DELETE needs the deleteRecords gate. For a plain record insert prefer snu_create_record, which wraps this and returns a record-shaped result.',
    {
      endpoint: z.string().describe("Instance-relative path beginning with '/' (e.g. /api/now/table/incident)"),
      method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).default('GET').optional().describe('HTTP method'),
      body: z.record(z.string(), z.any()).optional().describe('JSON request body for POST/PUT/PATCH'),
      queryParams: z.record(z.string(), z.string()).optional().describe('Query-string parameters as a flat object'),
      instance: z.string().optional().describe('Target instance name/folder (optional)'),
    },
    async (args) => executeTool('snu_rest_request', args)
  );

  // 17. Switch Context
  server.tool(
    'snu_switch_context',
    "Switch the browser session's current update set, application scope or domain by sys_id. Uses the same picker API as the ServiceNow header (no form driving), so use it before snu_create_artifact or snu_update_record to make sure changes are captured in the right update set and application. Find the sys_id first with snu_query_records on sys_update_set, sys_scope or domain. One open ServiceNow tab is reloaded afterwards unless reloadTab is false.",
    {
      switchType: z.enum(['updateset', 'application', 'domain']).describe('What to switch: updateset, application (scope) or domain'),
      value: z.string().min(1).describe('sys_id of the target update set, application (sys_scope) or domain'),
      reloadTab: z.boolean().default(true).optional().describe('Reload one open ServiceNow tab afterwards so the header reflects the change'),
      tabUrl: z.string().optional().describe('URL pattern of the tab to reload (default: https://*.service-now.com/*)'),
      instance: z.string().optional().describe('Target instance name/folder (optional)'),
    },
    async (args) => executeTool('snu_switch_context', args)
  );

  server.tool(
    'snu_sdk_deploy',
    getToolByName('snu_sdk_deploy')!.description,
    {
      projectPath: z.string().optional().describe('Folder of the NOW SDK project (the one with now.config.json), relative to the workspace root or absolute. Optional when the workspace holds one project.'),
      force: z.boolean().optional().describe('Overwrite changes made on the instance since the last deploy or pull. Only after the user agreed.'),
      instance: z.string().optional().describe("Target instance name/folder (optional; defaults to the app's linked instance)"),
    },
    async (args) => executeTool('snu_sdk_deploy', args)
  );

  server.tool(
    'snu_sdk_pull',
    getToolByName('snu_sdk_pull')!.description,
    {
      projectPath: z.string().optional().describe('Folder of the NOW SDK project (the one with now.config.json), relative to the workspace root or absolute. Optional when the workspace holds one project.'),
      dryRun: z.boolean().optional().describe('Only list what would change'),
      force: z.boolean().optional().describe('Apply even without git protection. Only after the user agreed.'),
      instance: z.string().optional().describe("Target instance name/folder (optional; defaults to the app's linked instance)"),
    },
    async (args) => executeTool('snu_sdk_pull', args)
  );

  return server;
}

export async function startMcpServer(): Promise<void> {
  // Ensure all logging goes strictly to stderr
  console.error('[snu-mcp] Starting SN Utils MCP Server on stdio...');

  // Obtain a bridge WITHOUT displacing one that is already serving.
  //
  // This used to reclaim port 1978 and start its own bridge whenever discovery
  // failed. Discovery fails when the descriptor is missing or stale, which says
  // nothing about whether a bridge is running — so a healthy standalone bridge
  // belonging to another MCP client was stopped and replaced. A running bridge
  // is proven by its health endpoint, not by a file.
  const attachment = await resolveBridgeAttachment({
    discover: async () => {
      const d = await discoverBridge();
      return { port: d.port, pid: d.pid };
    },
    probeHealth: async (port: number) => {
      try {
        return await checkHealth(port);
      } catch (err: any) {
        if (err?.code === 'E_BRIDGE_ACCESS_DENIED') throw err;
        return undefined;
      }
    },
  });

  console.error(`[snu-mcp] ${attachment.reason}`);

  if (attachment.mode === 'create-standalone') {
    try {
      // Only now, with nothing answering, may a held port be reclaimed: it is
      // bound by something that is not serving. Editor hosts and foreign
      // processes are still refused by reclaimPort itself.
      // The guard covers a bridge another session started after our probe.
      let haveBridge = false;
      const reclaimed = await reclaimPort(1978, {
        isServing: servingGuard(() => probeServingBridge(process.cwd(), 1977)),
      });
      if (reclaimed.status === 'serving') {
        console.error(`[snu-mcp] Another session started a bridge (PID ${reclaimed.listener?.pid}) while this one was starting; attached to it.`);
        haveBridge = true;
      } else if (reclaimed.status === 'reclaimed' && reclaimed.listener) {
        console.error(`[snu-mcp] Stopped a non-responding bridge (PID ${reclaimed.listener.pid}) to free port 1978.`);
      }
      // A bridge hosted in this process would die with this session and take
      // every other session's connection (and token) with it. Start it as its
      // own detached process instead, shared until `snu stop`; fall back to
      // in-process only when that cannot be done.
      if (!haveBridge && mcpBridgeMode() === 'detached') {
        try {
          const spawned = await spawnDetachedBridge({ cwd: process.cwd() });
          const ready = await waitForDetachedBridge(spawned.pid, {
            probe: () => probeServingBridge(process.cwd(), 1977),
            isAlive: isPidAlive,
          });
          haveBridge = true;
          console.error(
            ready.ownChild
              ? `[snu-mcp] Started a detached standalone bridge (PID ${ready.health.pid}); it outlives this session. Stop it with \`snu stop\`.`
              : `[snu-mcp] Another session started a bridge first (PID ${ready.health.pid}); attached to it.`
          );
        } catch (spawnErr: any) {
          console.error(`[snu-mcp] Could not start a detached bridge: ${spawnErr?.message || spawnErr}. Falling back to in-process.`);
        }
      }
      if (!haveBridge) {
        const standalone = new StandaloneBridge();
        const { httpPort, wsPort } = await standalone.start();
        console.error(`[snu-mcp] In-process standalone bridge active on HTTP ${httpPort} / WS ${wsPort}.`);
      }
    } catch (startErr: any) {
      console.error(
        `[snu-mcp] Could not start in-process bridge: ${startErr?.message || startErr}. ` +
          'Continuing as MCP server only; ServiceNow commands will fail until a bridge is available.'
      );
    }
  }

  await printBridgeWarnings();
  const server = await createMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`[snu-mcp] Connected on stdio. ${TOOLS.length} tools registered.`);
}

/**
 * Print the bridge's own warnings (for example a workspace inside a code
 * repository) once, to stderr: stdout carries the MCP protocol. The same
 * warnings are part of snu_get_context, since client logs may never reach the
 * agent. Best effort and short: startup never waits on it for long.
 */
async function printBridgeWarnings(): Promise<void> {
  try {
    const client = new ScriptSyncClient({ cwd: process.cwd() });
    const response: any = await client.execute({ command: 'check_connection', params: {} }, 3_000);
    for (const warning of Array.isArray(response?.result?.warnings) ? response.result.warnings : []) {
      if (typeof warning === 'string') console.error(`[snu-mcp] Warning: ${warning}`);
    }
  } catch { /* no bridge yet: snu_get_context reports it when one is up */ }
}
