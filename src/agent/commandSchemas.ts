/** Parameter schemas shared by discovery and generated command documentation.
 * These describe raw Agent API params, not the CLI/MCP adapter's input shape.
 * Handler validation remains authoritative for conditional and instance rules.
 */
type Schema = Record<string, any>;
const s = { type: 'string' }, b = { type: 'boolean' }, n = { type: 'number' };
const strings = { type: 'array', items: s };
const obj = { type: 'object', additionalProperties: true };
const list = { anyOf: [s, strings] };
const target = { url: s, tabId: n };
const record = { table: s, sys_id: s };
const artifact = { ...record, name: s, scope: s };
const schema = (properties: Schema = {}, required: string[] = []): Schema => ({ type: 'object', properties, required, additionalProperties: false });
const batch = { table: s, rows: { type: 'array', items: obj, minItems: 1, maxItems: 200 }, continueOnError: b, dryRun: b, deadlineMinutes: n };
export const COMMAND_SCHEMAS: Record<string, Schema> = {
  get_discovery: schema({ command: s, category: s, includeSchemas: b, params: obj }),
  check_connection: schema(), negotiate: schema(), auth_status: schema(),
  get_capabilities: schema(), list_instances: schema(), get_instance_info: schema(),
  get_sync_status: schema(), sync_now: schema(), get_last_error: schema(), clear_last_error: schema(),
  get_review_result: schema({ reviewId: s, waitSeconds: { type: 'number', minimum: 0, maximum: 55 } }, ['reviewId']),
  get_batch_result: schema({ batchId: s }, ['batchId']),
  update_record: schema({ ...record, field: s, content: {}, await: b }, ['table', 'sys_id', 'field', 'content']),
  update_record_batch: schema({ ...record, fields: obj, await: b }, ['table', 'sys_id', 'fields']),
  create_record: schema({ table: s, fields: obj, scope: s }, ['table', 'fields']),
  create_artifact: schema({ table: s, fields: obj, scope: s, await: b }, ['table', 'fields']),
  create_records: schema({ ...batch, scope: s }, ['table', 'rows']),
  update_records: schema(batch, ['table', 'rows']),
  get_record: schema({ ...record, fields: s }, ['table', 'sys_id']),
  delete_record: schema({ ...record, query: s, dryRun: b, confirm: b, limit: n }, ['table']),
  get_table_metadata: schema({ table: s, choices: b }, ['table']),
  check_name_exists_remote: schema({ table: s, name: s }, ['table', 'name']),
  pull_records: schema({ ...record, sys_ids: strings, query: s, fields: strings, field: s, limit: n, openFiles: b }, ['table']),
  pull_scope: schema({ scope: s, tables: list, limit: n, includeRecords: b }, ['scope']),
  query_records: schema({ table: s, query: s, fields: s, limit: n, orderBy: s, validate: b, referenceLinks: b }, ['table']),
  get_parent_options: schema({ table: s, scope: s, nameField: s, limit: n }, ['table']),
  code_search: schema({ term: s, tables: list, limit: n, activeOnly: b, compact: b }, ['term']),
  create_application: schema({ name: s, prefix: s, scope: s, short_description: s, description: s, version: s }, ['name']),
  create_table: schema({ name: s, label: s, scope: s, extends: s, super_class: s }, ['name']),
  add_column: schema({ table: s, element: s, column: s, type: s, label: s, scope: s, max_length: n, reference: s, display: b, mandatory: b, read_only: b, default: {}, reference_qual: s, choice: {}, choices: { type: 'array', items: obj } }, ['table']),
  delete_application: schema({ sys_id: s, scope: s, confirm: { const: true } }, ['confirm']),
  rest_request: schema({ endpoint: s, method: { enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] }, body: {}, queryParams: obj }, ['endpoint']),
  run_background_script: schema({ script: s }, ['script']),
  list_tables: schema(), list_artifacts: schema({ table: s }, ['table']),
  check_name_exists: schema({ table: s, name: s }, ['table', 'name']),
  get_file_structure: schema(), validate_path: schema({ path: s }, ['path']),
  open_in_browser: schema(artifact), get_served_url: schema(artifact), refresh_preview: schema(artifact),
  take_screenshot: schema({ ...target, fileName: s, exactUrl: b, focus: b, cdp: b }),
  navigate_and_screenshot: schema({ url: s, fileName: s, settleMs: n, reload: b }, ['url']),
  run_slash_command: schema({ ...target, command: s, autoRun: b, focus: b }, ['command']),
  activate_tab: schema({ url: s, reload: b, waitForLoad: b, openIfNotFound: b }, ['url']),
  switch_context: schema({ switchType: s, value: s, sysId: s, reloadTab: b, tabUrl: s }, ['switchType']),
  upload_attachment: schema({ ...record, filePath: s, imageData: s, fileName: s, contentType: s }, ['table', 'sys_id']),
  download_attachment: schema({ sys_id: s, filePath: s, overwrite: b, maxBytes: n }, ['sys_id']),
  delete_attachment: schema({ sys_id: s, dryRun: b }, ['sys_id']),
  set_field: schema({ ...target, field: s, value: {}, displayValue: s, focus: b }, ['field', 'value']),
  get_form_state: schema({ ...target, fields: strings }),
  run_ui_action: schema({ ...target, uiAction: s, action: s, suppressDialogs: b, focus: b }),
  click_element: schema({ ...target, selector: s, suppressDialogs: b, focus: b }, ['selector']),
  navigate: schema({ ...target, newTab: b, waitForLoad: b, discardUnsaved: b, focus: b }, ['url']),
  start_network_capture: schema({ ...target, urlFilter: s, includeBodies: b, includeTypes: strings, maxEntries: n, maxBodyBytes: n, headers: { enum: ['all', 'safe', 'none'] }, metadataOnly: b }),
  stop_network_capture: schema({ ...target, summaryOnly: b, saveToFile: b, fileName: s }), start_console_capture: schema({ ...target, maxEntries: n }),
  stop_console_capture: schema(target),
  capture_full_page: schema({ ...target, fullPage: b, selector: s, format: s, quality: n, fileName: s }),
  set_dialog_handler: schema({ ...target, autoAccept: b, promptText: s }),
  clear_dialog_handler: schema(target), debugger_detach: schema(target),
  get_page_metrics: schema({ ...target, sampleMs: { type: 'number', minimum: 0, maximum: 10000 } }), get_load_timing: schema(target),
  start_lifecycle_capture: schema({ ...target, maxEvents: { type: 'number', minimum: 1, maximum: 10000 } }), stop_lifecycle_capture: schema({ ...target, saveToFile: b, fileName: s }),
  sdk_deploy: schema({ projectPath: s, force: b }), sdk_pull: schema({ projectPath: s, force: b, dryRun: b }),
  analyze_artifact_type: schema({ type: { enum: ['table', 'catalog_item'] }, roots: strings, query: s, scope: s, sample: n, detail: b, refresh: b, save: b, includeGenerated: b }, ['type']),
  yield: schema(), restart: schema(),
};
COMMAND_SCHEMAS.pull_artifacts = COMMAND_SCHEMAS.pull_records;

export const COMMAND_CATEGORIES: Record<string, string[]> = {
  connection: ['get_discovery', 'check_connection', 'negotiate', 'auth_status', 'get_capabilities', 'list_instances', 'get_instance_info', 'get_sync_status', 'sync_now', 'get_last_error', 'clear_last_error', 'get_review_result', 'get_batch_result', 'yield', 'restart'],
  records: ['get_record', 'update_record', 'update_record_batch', 'create_record', 'create_artifact', 'create_records', 'update_records', 'delete_record', 'get_table_metadata', 'check_name_exists_remote', 'pull_records', 'pull_artifacts', 'pull_scope', 'analyze_artifact_type'],
  query: ['query_records', 'get_parent_options', 'code_search'],
  applications: ['create_application', 'create_table', 'add_column', 'delete_application', 'sdk_deploy', 'sdk_pull'],
  advanced: ['rest_request', 'run_background_script'],
  files: ['list_tables', 'list_artifacts', 'check_name_exists', 'get_file_structure', 'validate_path'],
  browser: ['open_in_browser', 'get_served_url', 'refresh_preview', 'take_screenshot', 'navigate_and_screenshot', 'run_slash_command', 'activate_tab', 'switch_context'],
  attachments: ['upload_attachment', 'download_attachment', 'delete_attachment'],
  forms: ['navigate', 'set_field', 'get_form_state', 'run_ui_action', 'click_element'],
  debugger: ['start_network_capture', 'stop_network_capture', 'start_console_capture', 'stop_console_capture', 'capture_full_page', 'set_dialog_handler', 'clear_dialog_handler', 'debugger_detach', 'get_page_metrics', 'get_load_timing', 'start_lifecycle_capture', 'stop_lifecycle_capture'],
};
