import { COMMAND_CATALOG } from './commandCatalog.js';
import { getCommandPolicy, resolveGateMode, GateMode } from './policy.js';

const GATES = ['backgroundScripts', 'deleteRecords', 'createArtifacts', 'updateRecords', 'browserDebugger', 'restRequest'] as const;
const STAGED = new Set(['update_record', 'update_record_batch', 'create_record', 'create_artifact', 'create_records', 'update_records', 'sync_now']);
const PARAMETER_DEPENDENT = new Set(['rest_request', 'run_ui_action', 'take_screenshot', 'delete_record', 'delete_attachment', 'create_records', 'update_records']);
const PROTOCOLS: Record<string, string> = { create_records: 'recordBatch', update_records: 'recordBatch', get_batch_result: 'recordBatch', download_attachment: 'attachmentDownload', sdk_deploy: 'sdkDeploy', sdk_pull: 'sdkDeploy', get_page_metrics: 'debuggerPerformance', get_load_timing: 'debuggerPerformance', start_lifecycle_capture: 'debuggerPerformance', stop_lifecycle_capture: 'debuggerPerformance' };
const LOCAL = new Set(['get_discovery', 'check_connection', 'negotiate', 'get_capabilities', 'list_instances', 'get_instance_info', 'get_sync_status', 'get_last_error', 'clear_last_error', 'get_review_result', 'yield', 'restart', 'list_tables', 'list_artifacts', 'check_name_exists', 'get_file_structure', 'validate_path']);
const issue = (code: string, next: string) => ({ code, next });

export interface DiscoveryOptions {
  command?: string;
  category?: string;
  includeSchemas?: boolean;
  /** Evaluate permissions for these params without executing the command. */
  params?: Record<string, any>;
}
export interface DiscoveryHost {
  commands: readonly string[];
  read(command: string, instance?: string): Promise<any>;
  resolveInstance(instance?: string): string;
  hostGates: Partial<Record<typeof GATES[number], GateMode>>;
  policyCapabilities?: Record<string, any>;
  instanceGate?(origin: string, gate: typeof GATES[number]): any;
  reviewWrites: boolean;
  reviewHighRisk: boolean;
}

/** A bounded, read-only snapshot. Never executes the command being inspected. */
export async function discover(host: DiscoveryHost, instance?: string, options: DiscoveryOptions = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)
    || (options.command !== undefined && typeof options.command !== 'string')
    || (options.category !== undefined && typeof options.category !== 'string')
    || (options.includeSchemas !== undefined && typeof options.includeSchemas !== 'boolean')
    || (options.params !== undefined && (!options.params || typeof options.params !== 'object' || Array.isArray(options.params)))
    || (options.params !== undefined && !options.command)) {
    throw Object.assign(new Error('Use command/category strings, includeSchemas boolean, and params only with command.'), { code: 'E_INVALID_PARAMS' });
  }
  if (options.command && !COMMAND_CATALOG.some(c => c.name === options.command)) {
    throw Object.assign(new Error(`Unknown discovery command: ${options.command}`), { code: 'E_UNKNOWN_COMMAND' });
  }
  if (options.category && !COMMAND_CATALOG.some(c => c.category === options.category)) {
    throw Object.assign(new Error(`Unknown discovery category: ${options.category}`), { code: 'E_INVALID_PARAMS' });
  }
  const bridge = await host.read('negotiate');
  const roster = await host.read('list_instances');
  let selected: string | null = null;
  let selectionIssue: ReturnType<typeof issue> | null = null;
  try { selected = host.resolveInstance(instance); }
  catch (error: any) { selectionIssue = issue(error.code || 'E_INSTANCE_REQUIRED', 'Choose an instance from instances and pass its name as instance.'); }
  const connected = bridge.serverRunning === true && bridge.browserConnected === true;
  let capabilities: any = null;
  let capabilityIssue: ReturnType<typeof issue> | null = null;
  if (connected) {
    try { capabilities = await host.read('get_capabilities'); }
    catch (error: any) { capabilityIssue = issue(error.code || 'E_CAPABILITIES_UNKNOWN', 'The helper capability check did not complete. Reconnect the helper tab with /token, then repeat discovery.'); }
  }
  let auth: any = null;
  if (connected && selected) {
    try {
      const checked = await host.read('auth_status', selected);
      // Do not expose probe details, headers, session material or server response bodies.
      auth = { state: checked.state, ok: checked.ok === true, lastValidatedAt: checked.lastValidatedAt ?? null };
    } catch { auth = { state: 'AUTH_UNKNOWN', ok: false }; }
  }
  const instances = (roster.instances || []).map((item: any) => ({ name: item.name, url: item.url ?? null, recentlyActive: item.recentlyActive === true }));
  const selectedRow = instances.find((item: any) => item.name === selected);
  let origin: string | null = null;
  try { if (selectedRow?.url) origin = new URL(selectedRow.url).origin.toLowerCase(); } catch { /* unknown */ }
  const features: Record<string, any> = {};
  for (const key of ['protocolVersion', 'commandReview', 'instanceSecurityGates', 'recordBatch', 'attachmentDownload', 'sdkDeploy', 'sdkPull', 'debuggerPerformance']) {
    const value = capabilities?.capabilities?.[key];
    if (typeof value === 'number') features[key] = value;
  }
  const policyFeatures = host.policyCapabilities ?? features;
  const perInstance = policyFeatures.instanceSecurityGates === 1;
  const instanceGates: Record<string, any> = {};
  for (const [key, snapshot] of Object.entries(capabilities?.instanceGates || {}) as Array<[string, any]>) {
    const gates: Record<string, any> = {};
    for (const gate of GATES) if (['auto', 'approve', 'off', true, false].includes(snapshot?.gates?.[gate])) gates[gate] = snapshot.gates[gate];
    instanceGates[key] = { gates };
  }
  const selectedGates = origin ? instanceGates[origin]?.gates : null;
  const helper = connected ? {
    tier: capabilities?.tier ?? null,
    proFeatures: typeof capabilities?.proFeatures === 'boolean' ? capabilities.proFeatures : null,
    cdp: capabilities?.cdp ? { available: capabilities.cdp.available === true, reason: capabilities.cdp.reason ?? null } : null,
    capabilities: features,
    source: bridge.hostKind === 'standalone' ? 'helper_handshake' : 'live_probe',
    verified: capabilities !== null,
  } : null;
  const snapshot = {
    hostKind: bridge.hostKind, transportApiVersion: bridge.transportApiVersion ?? bridge.apiVersion,
    extensionVersion: bridge.extensionVersion ?? null, bridgeVersion: bridge.bridgeVersion ?? null,
    serverRunning: bridge.serverRunning === true, browserConnected: connected,
    helper, selectedInstance: selected, instanceOrigin: origin, instances, auth,
    permissions: { source: bridge.hostKind === 'standalone' ? 'host_and_instance' : perInstance ? 'instance' : 'host', hostGates: host.hostGates, instanceGates, reviewWrites: host.reviewWrites, reviewHighRisk: host.reviewHighRisk },
  };
  const commands = COMMAND_CATALOG.filter(c =>
    (!options.command || c.name === options.command) && (!options.category || c.category === options.category)
    // Listing contains only installed commands; inspecting one unsupported command explains why.
    && (host.commands.includes(c.name) || options.command === c.name)
  ).map(command => {
    const params = options.command === command.name ? options.params || {} : {};
    // Policy reads method as a string before handler validation. Reject malformed
    // inspection input cleanly instead of turning discovery into an internal error.
    if (command.name === 'rest_request' && params.method !== undefined && typeof params.method !== 'string') {
      throw Object.assign(new Error('rest_request method must be a string.'), { code: 'E_INVALID_PARAMS' });
    }
    const policy = getCommandPolicy({ id: 'discovery', command: command.name, params });
    const blockers: ReturnType<typeof issue>[] = [];
    const unknowns: ReturnType<typeof issue>[] = [];
    const needsBrowser = !LOCAL.has(command.name) || command.requiresBrowser;
    const remote = needsBrowser && command.name !== 'get_capabilities';
    if (!host.commands.includes(command.name)) blockers.push(issue('E_UNSUPPORTED_HOST', 'This command is not implemented by the connected host. Use a host whose live command list includes it.'));
    if (command.requiresInstance && !selected) blockers.push(selectionIssue || issue('E_INSTANCE_REQUIRED', 'Pass an instance name.'));
    if (needsBrowser && !connected) blockers.push(issue('E_BROWSER_DISCONNECTED', 'Open the ServiceNow instance, run /token in SN Utils, and keep the helper tab open.'));
    if (remote && connected && selected && auth?.ok !== true && command.name !== 'auth_status') {
      const knownBad = ['AUTH_EXPIRED', 'AUTH_MISSING', 'HELPER_DISCONNECTED', 'INSTANCE_NOT_FOUND'].includes(auth?.state);
      (knownBad ? blockers : unknowns).push(issue(auth?.state || 'AUTH_UNKNOWN', knownBad ? 'Sign in to this instance and run /token, then repeat discovery.' : 'The session check did not complete. Repeat discovery before relying on remote commands.'));
    }
    const isCdp = command.category === 'debugger' || (command.name === 'take_screenshot' && params.cdp === true);
    if (needsBrowser && connected && !capabilities) unknowns.push(capabilityIssue || issue('E_CAPABILITIES_UNKNOWN', 'Repeat discovery after the helper handshake completes.'));
    if (isCdp && helper?.cdp?.available === false) blockers.push(issue(helper.cdp.reason || 'E_CDP_UNAVAILABLE', 'Browser debugging requires SN Utils Debug with an active Pro, Trial or Enterprise license.'));
    if ((isCdp || ['code_search', 'sdk_deploy', 'sdk_pull'].includes(command.name)) && helper?.proFeatures === false) blockers.push(issue('E_PRO_REQUIRED', 'This command requires an active SN Utils Pro, Trial or Enterprise license.'));
    const protocol = PROTOCOLS[command.name];
    if (protocol && capabilities && features[protocol] !== 1 && !(policy.preflight && protocol === 'recordBatch')) blockers.push(issue('E_UNSUPPORTED_HOST', `Update SN Utils and reopen the helper tab; it does not advertise ${protocol}.`));
    let review = policy.review === 'required' && host.reviewHighRisk;
    const gates = policy.gates.map(gate => {
      const mode = perInstance ? (host.instanceGate && origin ? host.instanceGate(origin, gate) : resolveGateMode(selectedGates, gate) ?? 'off') : null;
      const hostEnabled = resolveGateMode(host.hostGates, gate) === true;
      // A missing debugger capability is a build/license issue, not a setting to enable.
      if ((bridge.hostKind === 'standalone' || !perInstance) && !hostEnabled && (gate !== 'browserDebugger' || helper?.cdp?.available)) {
        blockers.push(issue('E_DISABLED', bridge.hostKind === 'standalone' ? `The user can enable ${gate} with snu permissions set ${gate} on, then snu restart.` : `The user can enable sn-scriptsync.${gate}.enabled in VS Code settings.`));
      }
      if (perInstance && selected && mode !== 'auto' && mode !== 'approve' && !(bridge.hostKind === 'standalone' && mode === true)) blockers.push(issue('E_DISABLED', `The user can grant ${gate} for ${origin || selected} in the helper tab's Agent Access settings.`));
      if (mode === 'approve' && !policy.selfConfirmed && !policy.preflight) review = true;
      return { gate, host: hostEnabled, instance: mode };
    });
    if (gates.length && gates.every(g => g.instance === 'auto')) review = false;
    const staged = host.reviewWrites && STAGED.has(command.name) && !policy.preflight;
    const approval = staged ? 'pending_saves' : policy.selfConfirmed ? 'helper_confirmation' : review && policyFeatures.commandReview === 1 ? 'helper_review' : 'none';
    const conditional = PARAMETER_DEPENDENT.has(command.name) && options.params === undefined;
    const status = blockers.length ? 'blocked' : unknowns.length ? 'unknown' : approval !== 'none' ? 'approval_required' : conditional ? 'conditional' : 'available';
    const notes: string[] = [];
    if (conditional) notes.push('Permissions depend on params. Inspect this command with params to evaluate its intended use.');
    if (command.name === 'take_screenshot' || command.name === 'navigate_and_screenshot') notes.push('Per-tab capture permission cannot be preflighted. If capture returns E_SCREENSHOT_PERMISSION, follow its tab-specific instructions; do not assume CDP is required.');
    if (approval === 'pending_saves') notes.push('Approve in VS Code Pending Saves with Sync Now. A staged response has not saved to ServiceNow.');
    if (approval === 'helper_review') notes.push('Approve in the helper tab Review Queue, then collect get_review_result; do not reissue the write.');
    if (approval === 'helper_confirmation') notes.push('The helper tab asks the user to confirm this operation.');
    return {
      name: command.name, category: command.category, summary: options.command ? command.summary : command.summary.split(/(?<=\.)\s/)[0],
      requiresInstance: command.requiresInstance, requiresBrowser: needsBrowser,
      policy: { risk: policy.risk, gates, approval, parameterDependent: PARAMETER_DEPENDENT.has(command.name) },
      availability: { status, reasons: [...blockers, ...unknowns], ...(notes.length ? { notes } : {}) },
      ...(options.includeSchemas || options.command ? { paramsSchema: command.paramsSchema, example: command.example, notes: command.notes } : {}),
      documentation: bridge.hostKind === 'vscode' ? command.documentation : 'https://www.npmjs.com/package/@snutils/snu?activeTab=readme',
    };
  });
  return {
    schemaVersion: 1, ...snapshot,
    serviceNowReady: connected && auth?.ok === true,
    next: !connected ? 'Open the ServiceNow instance, run /token in SN Utils, and keep the helper tab open.' : !selected ? selectionIssue?.next : auth?.ok !== true ? 'Check the instance session with auth_status; sign in and run /token if it expired.' : capabilityIssue?.next || 'Choose a command below; inspect it with command and params for its schema and current permission requirements.',
    categories: [...new Set(COMMAND_CATALOG.filter(c => host.commands.includes(c.name)).map(c => c.category))],
    commands,
    guidance: 'Read-only snapshot, not an execution guarantee. Availability can change; tab permissions, ACLs and parameter validation are checked when the command runs. Never route around a disabled permission.',
  };
}
