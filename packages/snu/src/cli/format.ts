import { describeChange } from '../nowsdk/NowSdkFlows.js';
import { enrichSchemaColumns } from '../server/schemaColumns.js';
/**
 * Terminal formatters and JSON output renderer for @snutils/snu CLI
 */

const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  italic: '\x1b[3m',
  underline: '\x1b[4m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  red: '\x1b[31m',
  gray: '\x1b[90m',
};

function stripAnsi(str: string): string {
  return str.replace(/\x1b\[[0-9;]*m/g, '');
}

export function formatTable(headers: string[], rows: string[][]): string {
  if (rows.length === 0) return `${ANSI.gray}(no records)${ANSI.reset}`;

  const colWidths = headers.map((h, i) => {
    let max = stripAnsi(h).length;
    for (const row of rows) {
      const cell = row[i] ? stripAnsi(row[i]) : '';
      if (cell.length > max) max = cell.length;
    }
    return Math.min(max, 60); // Cap column width at 60 chars
  });

  const headerLine = headers
    .map((h, i) => `${ANSI.bold}${h.padEnd(colWidths[i])}${ANSI.reset}`)
    .join('  ');
  const dividerLine = colWidths
    .map((w) => `${ANSI.gray}${'-'.repeat(w)}${ANSI.reset}`)
    .join('  ');

  const formattedRows = rows.map((row) =>
    row
      .map((cell, i) => {
        const raw = cell || '';
        const plain = stripAnsi(raw);
        const w = colWidths[i];
        if (plain.length > w) {
          return raw.slice(0, w - 1) + '…';
        }
        return raw + ' '.repeat(Math.max(0, w - plain.length));
      })
      .join('  ')
  );

  return [headerLine, dividerLine, ...formattedRows].join('\n');
}

export function formatHumanOutput(command: string, result: any, cliCommand?: string): string {
  if (!result) return `${ANSI.gray}(empty result)${ANSI.reset}`;

  if (command === 'get_discovery') {
    const lines = ['', `ScriptSync discovery (${result.hostKind || 'unknown host'})`,
      `Instance: ${result.selectedInstance || 'not selected'} | Session: ${result.auth?.state || 'not checked'} | Tier: ${result.helper?.tier || 'unknown'}`,
      result.next || '', ''];
    lines.push(formatTable(['Command', 'Category', 'Status'], (result.commands || []).map((item: any) => [item.name, item.category, item.availability?.status || 'unknown'])));
    if (result.commands?.length === 1) {
      const item = result.commands[0];
      lines.push('', item.summary);
      for (const reason of item.availability?.reasons || []) lines.push(`${reason.code}: ${reason.next}`);
      for (const note of item.availability?.notes || []) lines.push(note);
      if (item.paramsSchema) lines.push('Parameters:', JSON.stringify(item.paramsSchema, null, 2));
    }
    return lines.join('\n') + '\n';
  }

  if (command === 'sdk_pull') {
    const where = result.instance ? ` from ${result.instance}` : '';
    const lines: string[] = [];
    if (result.dryRun) {
      lines.push(result.changes?.length ? `${ANSI.bold}${result.changes.length} file(s) differ${where}:${ANSI.reset}` : `${ANSI.green}Up to date${where}.${ANSI.reset}`);
      for (const c of result.changes || []) lines.push(`  ${c.status === 'added' ? '+' : c.status === 'removed' ? '-' : '~'} ${c.path}`);
    } else if (result.upToDate) {
      lines.push(`${ANSI.green}Up to date${where}.${ANSI.reset}`);
    } else {
      lines.push(`${ANSI.green}Pulled ${result.applied?.length || 0} file(s)${where}.${ANSI.reset} Review with git diff, undo with git checkout.`);
      for (const p of result.applied || []) lines.push(`  ${p}`);
      if (result.firstPull) lines.push(`${ANSI.gray}The first pull also writes out defaults and IDs the ServiceNow SDK keeps in the source.${ANSI.reset}`);
    }
    if (result.notOnInstance?.length) lines.push(`${ANSI.yellow}Not on the instance (kept): ${result.notOnInstance.join(', ')}${ANSI.reset}`);
    if (result.notPulled?.length) lines.push(`${ANSI.yellow}A pull cannot bring in: ${result.notPulled.map(describeChange).join(', ')}. Copy these into your source by hand, or the next deploy overwrites them.${ANSI.reset}`);
    return `\n${lines.join('\n')}\n`;
  }

  if (command === 'sdk_deploy') {
    const app = result.app ? `${result.app.name} ${result.app.version}` : 'App';
    const seconds = typeof result.durationMs === 'number' ? ` in ${(result.durationMs / 1000).toFixed(1)}s` : '';
    const lines = [result.partial
      ? `${ANSI.yellow}${app} installed${seconds}, but flow activation had problems.${ANSI.reset}`
      : `${ANSI.green}${app} installed${seconds}.${ANSI.reset}`];
    const flow = result.flowActivation;
    if (flow) lines.push(`Flows: ${flow.error ? flow.error : `${flow.succeeded ?? 0} of ${flow.total ?? 0} activated`}`);
    if (result.rollbackUrl) lines.push(`Rollback: ${result.rollbackUrl}`);
    if (result.approval?.mode === 'auto') lines.push(`${ANSI.gray}Auto-approved by the repeat-update approval in the helper tab.${ANSI.reset}`);
    if (result.approval?.repeatUntil) lines.push(`${ANSI.gray}Repeat updates of this version need no confirmation until ${new Date(result.approval.repeatUntil).toLocaleTimeString()}.${ANSI.reset}`);
    if (result.overwritten?.length) lines.push(`${ANSI.yellow}Overwrote instance changes: ${result.overwritten.map(describeChange).join(', ')}${ANSI.reset}`);
    if (result.instanceOnly?.length) lines.push(`${ANSI.gray}On the instance but not in your source (left as is): ${result.instanceOnly.map(describeChange).join(', ')}${ANSI.reset}`);
    return `\n${lines.join('\n')}\n`;
  }

  // Raw REST passthrough: show the HTTP status, then the payload. Only `snu
  // rest` lands here; `snu record create` rides the same bridge command but is
  // reshaped into a {created, sys_id} envelope first.
  if (cliCommand === 'rest') {
    const status = result.status;
    const badge =
      typeof status === 'number' && status >= 200 && status < 300
        ? `${ANSI.green}${status}${ANSI.reset}`
        : `${ANSI.yellow}${status ?? '?'}${ANSI.reset}`;
    const payload = result.data === undefined ? result : result.data;
    const body = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
    return `\n${ANSI.bold}HTTP ${badge}${ANSI.reset}\n${body}\n`;
  }

  // Staged Write Response
  if (result.staged === true) {
    return (
      `\n${ANSI.yellow}${ANSI.bold}[Staged]${ANSI.reset} ` +
      `${result.message || 'Write staged for review in VS Code.'}\n` +
      `${ANSI.gray}Review ID: ${result.reviewId || 'n/a'} · Approve in Pending Saves queue or via Sync Now in VS Code.${ANSI.reset}\n`
    );
  }

  // 1. Context
  if (command === 'get_context') {
    const lines: string[] = [''];
    const bridgeBadge = result.bridgeReady
      ? `${ANSI.green}● Active${ANSI.reset}`
      : `${ANSI.red}● Inactive${ANSI.reset}`;
    const snBadge = result.serviceNowReady
      ? `${ANSI.green}● Connected${ANSI.reset}`
      : result.browserConnected
      ? `${ANSI.yellow}● Browser Connected (No License / Session)${ANSI.reset}`
      : `${ANSI.yellow}○ Disconnected${ANSI.reset}`;

    lines.push(`${ANSI.bold}ScriptSync Bridge Status:${ANSI.reset}`);
    lines.push(`  Bridge Daemon:    ${bridgeBadge}`);
    lines.push(`  ServiceNow Tab:   ${snBadge}`);

    if (result.helper) {
      lines.push(`  Helper Tier:      ${ANSI.cyan}${result.helper.tier || 'Free'}${ANSI.reset}${result.helper.proFeatures ? ` (${ANSI.green}Pro Active${ANSI.reset})` : ''}`);
    }
    if (result.usage) {
      lines.push(`  Usage Data:       collection ${result.usage.collection || 'unknown'}, sharing preference ${result.usage.sharingPreference || 'unknown'} ${ANSI.gray}(SN Utils settings > Usage Data)${ANSI.reset}`);
    }
    for (const a of Array.isArray(result.deployApprovals) ? result.deployApprovals : []) {
      lines.push(`  App Updates:      ${a.scope} ${a.version} on ${a.instanceOrigin} from ${a.initiatedBy === 'editor' ? 'VS Code' : 'agents'} auto-approved until ${new Date(a.expiresAt).toLocaleTimeString()}`);
    }
    for (const warning of Array.isArray(result.warnings) ? result.warnings : []) {
      if (typeof warning === 'string') lines.push(`  ${ANSI.yellow}! ${warning}${ANSI.reset}`);
    }

    if (
      result.security?.instance &&
      result.security?.effectiveGates &&
      (result.security.hostGates || result.security.instanceGateProtocol)
    ) {
      const target = result.security.instance;
      const targetLabel = target.origin ? `${target.name} (${target.origin})` : target.name;
      lines.push(`\n${ANSI.bold}Security Policy for ${targetLabel}:${ANSI.reset}`);
      const labels: Record<string, string> = {
        backgroundScripts: 'Background Scripts',
        deleteRecords: 'Delete Records',
        createArtifacts: 'Create Artifacts',
        updateRecords: 'Update Records',
        browserDebugger: 'Browser Debugger',
        restRequest: 'REST Request API',
      };
      const hostLabel = (value: boolean | null) => value === null ? `${ANSI.gray}—${ANSI.reset}` : value ? `${ANSI.green}On${ANSI.reset}` : `${ANSI.gray}Off${ANSI.reset}`;
      const instanceLabel = (value: string | null) => {
        if (value === null) return `${ANSI.gray}—${ANSI.reset}`;
        if (value === 'missing') return `${ANSI.red}Missing${ANSI.reset}`;
        if (value === 'off') return `${ANSI.gray}Off${ANSI.reset}`;
        if (value === 'approve') return `${ANSI.yellow}Approve${ANSI.reset}`;
        return `${ANSI.green}${value === 'auto' ? 'Auto' : 'On'}${ANSI.reset}`;
      };
      const resultLabel = (value: string) => {
        if (value === 'blocked_host') return `${ANSI.red}Blocked by host${ANSI.reset}`;
        if (value === 'blocked_instance') return `${ANSI.red}Blocked by instance${ANSI.reset}`;
        if (value === 'approval_required') return `${ANSI.yellow}Approval required${ANSI.reset}`;
        if (value === 'allowed') return `${ANSI.green}Allowed${ANSI.reset}`;
        return `${ANSI.gray}Unknown${ANSI.reset}`;
      };
      // Only render gates the payload actually carries: an older bridge does not
      // report every gate this build knows about.
      const rows = Object.keys(labels).flatMap((key) => {
        const gate = result.security.effectiveGates[key];
        if (!gate) return [];
        return [[labels[key], hostLabel(gate.host), instanceLabel(gate.instance), resultLabel(gate.result)]];
      });
      lines.push(formatTable(['Permission', 'Host', 'Instance', 'Effective'], rows).split('\n').map((line) => `  ${line}`).join('\n'));
    } else if (result.gates) {
      lines.push(`\n${ANSI.bold}Standalone Host Permission Gates:${ANSI.reset}`);
      const formatGate = (label: string, enabled?: boolean) => {
        const badge = enabled ? `${ANSI.green}● Enabled${ANSI.reset}` : `${ANSI.gray}○ Disabled${ANSI.reset}`;
        return `  • ${label.padEnd(22)} ${badge}`;
      };
      lines.push(formatGate('Background Scripts', result.gates.backgroundScripts));
      lines.push(formatGate('Delete Records', result.gates.deleteRecords));
      lines.push(formatGate('Create Artifacts', result.gates.createArtifacts));
      lines.push(formatGate('Update Records', result.gates.updateRecords));
      lines.push(formatGate('Browser Debugger', result.gates.browserDebugger));
      lines.push(formatGate('REST Request API', result.gates.restRequest));
      if (result.security?.instanceGateProtocol) {
        const policies = result.security.availableInstancePolicies || [];
        if (policies.length > 0) {
          lines.push(`  ${ANSI.gray}Instance policies: ${policies.map((item: any) => item.name).join(', ')}${ANSI.reset}`);
        }
        lines.push(`  ${ANSI.gray}Run snu context --instance <name> to show a combined policy.${ANSI.reset}`);
      }
    }

    if (result.instances && result.instances.length > 0) {
      lines.push(`\n${ANSI.bold}Available Instances (${result.instances.length}):${ANSI.reset}`);
      for (const inst of result.instances) {
        const isDefault = inst.name === result.defaultInstance ? ` ${ANSI.cyan}(default)${ANSI.reset}` : '';
        const activeAge = inst.lastActiveAgeMs !== null ? `${ANSI.gray}${Math.round(inst.lastActiveAgeMs / 60000)}m ago${ANSI.reset}` : `${ANSI.gray}never active${ANSI.reset}`;
        lines.push(`  • ${ANSI.bold}${inst.name}${ANSI.reset}${isDefault} → ${inst.url || '(no URL)'} [${activeAge}]`);
      }
    }

    if (result.message && !result.serviceNowReady) {
      lines.push(`\n${ANSI.yellow}Note: ${result.message}${ANSI.reset}`);
    }

    return lines.join('\n');
  }

  // 2. Code Search
  if (command === 'code_search') {
    const lines: string[] = [];
    const stats = result.stats || {};
    lines.push(
      `\n${ANSI.bold}Search Results for "${result.term}":${ANSI.reset} ` +
      `${ANSI.gray}(${stats.matches || 0} matches across ${stats.records || 0} records in ${stats.tables || 0} tables)${ANSI.reset}\n`
    );

    const tables = result.results || [];
    if (tables.length === 0) {
      lines.push(`${ANSI.gray}No matches found.${ANSI.reset}`);
    } else {
      for (const t of tables) {
        const table = t.tableName ?? t.table;
        const label = t.tableLabel ?? t.label ?? table;
        if (result.compact) {
          const shown = (t.names || []).length;
          const total = Number(t.count) || shown;
          lines.push(`${ANSI.bold}${ANSI.cyan}${label} (${table})${ANSI.reset}: ${total} record(s)${total > shown ? `, ${shown} shown` : ''}`);
          for (const name of t.names || []) lines.push(`  • ${name}`);
          lines.push('');
          continue;
        }
        const shown = t.hits?.length || 0;
        const total = Number(t.rowCount) || shown;
        lines.push(`${ANSI.bold}${ANSI.cyan}${label} (${table})${ANSI.reset} — ${shown} match(es)${total > shown ? ` of ${total}` : ''}`);
        for (const hit of t.hits || []) {
          const id = hit.sysId ?? hit.sys_id;
          lines.push(`  • ${hit.name || id} [${id}]`);
          const found: Array<{ line: any; text: string }> = [];
          for (const m of hit.matches || []) {
            for (const l of m.lineMatches || []) if (l?.isMatch) found.push({ line: l.lineNumber, text: String(l.content ?? '') });
            if (m.line !== undefined) found.push({ line: m.line, text: String(m.preview ?? '') });
          }
          for (const f of found.slice(0, 3)) lines.push(`    ${ANSI.gray}Line ${f.line}:${ANSI.reset} ${f.text.trim()}`);
        }
        lines.push('');
      }
    }
    return lines.join('\n');
  }

  // 3. Schema
  if (command === 'get_table_metadata') {
    // Standalone bridge: an array. VS Code host: { columns (map), fields (array) }.
    const fields = Array.isArray(result) ? result
      : Array.isArray(result?.fields) ? result.fields
      : result?.columns && typeof result.columns === 'object' ? enrichSchemaColumns(undefined, result.columns)
      : [];
    if (!Array.isArray(fields) || fields.length === 0) {
      return '\n' + JSON.stringify(result, null, 2) + '\n';
    }

    // A key the instance did not report is unknown: show "?" rather than a
    // definite "No" or an empty reference.
    let unknown = false;
    const known = (value: string | undefined) => {
      if (value === undefined) { unknown = true; return '?'; }
      return value;
    };
    const yesNo = (value: any) => value === true || value === 'true' ? 'Yes' : value === false || value === 'false' ? 'No' : undefined;
    const headers = ['Element', 'Label', 'Type', 'Max Len', 'Mandatory', 'Read-only', 'Reference'];
    const rows = fields.map((f: any) => {
      const type = f.type || f.internalType || f.internal_type || '';
      const maxLength = f.maxLength ?? f.max_length;
      const isReference = type === 'reference' || type === 'glide_list';
      return [
        f.name || f.element || '',
        f.label || '',
        known(type || undefined),
        known(maxLength === undefined || maxLength === '' ? undefined : String(maxLength)),
        known(yesNo(f.mandatory)),
        known(yesNo(f.readOnly ?? f.read_only)),
        f.reference ? String(f.reference) : isReference ? known(undefined) : '',
      ];
    });

    // Requested with --choices: list them under the table, one field per block.
    const choiceLines: string[] = [];
    for (const f of fields) {
      if (!Array.isArray(f.choices) || !f.choices.length) continue;
      choiceLines.push(`  ${ANSI.bold}${f.name}${ANSI.reset}`);
      for (const c of f.choices) choiceLines.push(`    ${String(c?.value ?? '')}  ${ANSI.gray}${String(c?.label ?? '')}${ANSI.reset}`);
    }

    const notes: string[] = [];
    if (unknown) notes.push('? = not reported by the instance (unknown).');
    if (fields.some((f: any) => f.exampleValue !== undefined)) notes.push('exampleValue in --json output is a generated sample from the API documentation, not record data.');
    return `\n${ANSI.bold}Schema Dictionary (${fields.length} columns):${ANSI.reset}\n\n` + formatTable(headers, rows) + '\n'
      + (choiceLines.length ? `\n${ANSI.bold}Choices:${ANSI.reset}\n${choiceLines.join('\n')}\n` : '')
      + (notes.length ? `\n${ANSI.gray}${notes.join(' ')}${ANSI.reset}\n` : '');
  }

  // 4. Query Records
  if (command === 'query_records') {
    const records = result.records || (Array.isArray(result) ? result : []);
    if (!Array.isArray(records) || records.length === 0) {
      return `\n${ANSI.gray}No records returned.${ANSI.reset}\n`;
    }

    // Extract columns from first record
    const first = records[0];
    const candidateKeys = Object.keys(first).filter((k) => !k.startsWith('@') && typeof first[k] !== 'object');
    const priority = ['sys_id', 'number', 'name', 'short_description', 'sys_updated_on', 'sys_created_on'];
    const selectedHeaders = [
      ...priority.filter((k) => candidateKeys.includes(k)),
      ...candidateKeys.filter((k) => !priority.includes(k)),
    ].slice(0, 5);

    const rows = records.map((r: any) =>
      selectedHeaders.map((h) => {
        const val = r[h];
        if (val === null || val === undefined) return '';
        if (typeof val === 'object' && val.display_value !== undefined) return String(val.display_value);
        return String(val);
      })
    );

    const hints: string[] = [];
    if (result.more) {
      hints.push(typeof result.total === 'number'
        ? `${result.total - records.length} more match; raise --limit to read them.`
        : `The limit of ${result.limit} was reached, so more may match; raise --limit.`);
    }
    if (result.defaultFields) hints.push('Default fields shown; choose your own with --fields.');
    const summary = typeof result.total === 'number' && result.more
      ? `Showing ${records.length} of ${result.total} record(s) on ${result.table || 'table'}.`
      : `Showing ${records.length} record(s) on ${result.table || 'table'}.`;
    return `\n` + formatTable(selectedHeaders, rows) + `\n\n${ANSI.gray}${summary}${ANSI.reset}` +
      (hints.length ? `\n${ANSI.yellow}${hints.join(' ')}${ANSI.reset}` : '') + `\n`;
  }

  // 5. Run Background Script Output
  if (command === 'run_background_script') {
    const out = result.output || result.data || '';
    return `\n${ANSI.bold}Script Output:${ANSI.reset}\n----------------------------------------\n${out}\n----------------------------------------\n`;
  }

  // 6. Generic Object/Status Responses
  if (result.created) {
    const label = result.name ? `${result.name} (${result.sys_id})` : String(result.sys_id || '');
    return `\n${ANSI.green}✓ Created ${result.table || 'artifact'}:${ANSI.reset} ${label}\n`;
  }
  if (result.updated) {
    return `\n${ANSI.green}✓ Updated record:${ANSI.reset} ${result.sys_id} (${result.field || 'field'})\n`;
  }
  if (result.deleted) {
    return `\n${ANSI.green}✓ Deleted record:${ANSI.reset} ${result.sys_id || result.name || ''}\n`;
  }
  if (result.dryRun) {
    return `\n${ANSI.yellow}[Dry Run] Target record that would be deleted:${ANSI.reset}\n${JSON.stringify(result.record, null, 2)}\n`;
  }
  if (result.saved && result.filePath) {
    const via = result.capturedVia === 'debugger' ? ` ${ANSI.gray}(via Chrome debugger)${ANSI.reset}` : '';
    return `\n${ANSI.green}✓ Screenshot saved to:${ANSI.reset} ${result.filePath}${via}\n`;
  }
  if (result.switched && result.switchType) {
    const labels: Record<string, string> = { updateset: 'update set', application: 'application', domain: 'domain' };
    const reload = result.reloaded ? ` ${ANSI.gray}(tab reloaded)${ANSI.reset}` : '';
    return `\n${ANSI.green}✓ Switched ${labels[result.switchType] || result.switchType} to:${ANSI.reset} ${result.value}${reload}\n`;
  }

  return '\n' + JSON.stringify(result, null, 2) + '\n';
}

/**
 * Output strict JSON on stdout on success.
 */
export function outputJson(data: any): void {
  process.stdout.write(JSON.stringify(data, null, 2) + '\n');
}

/**
 * Output structured error on stderr.
 */
// The bridge phrases E_INSTANCE_REQUIRED for API callers ("Pass "instance":
// "<name>" in the request"). On the CLI the answer is the --instance flag, and
// a bare "instance:<name>" positional would be sent as the query, so rewrite the
// hint before it reaches the terminal.
export function cliInstanceRequiredMessage(err: any, argv: string[] = process.argv.slice(2)): string {
  const raw = String(err?.message || err || '');
  const connected: string[] = Array.isArray(err?.details?.connectedInstances) ? err.details.connectedInstances : [];
  const known: string[] = Array.isArray(err?.details?.knownInstances) ? err.details.knownInstances : [];
  const pool = connected.length ? connected : known;
  const example = pool[0] || '<name>';
  const command = argv.filter((a) => a !== '-j' && a !== '--json').slice(0, 2).join(' ') || 'query incident';
  const lead = connected.length
    ? `Several instances have a live helper session (${connected.join(', ')}).`
    : known.length
      ? `Several workspace instances are known (${known.join(', ')}); a listed name does not mean its helper tab is open.`
      : raw.replace(/\s*Pass "instance": "<name>" in the request\.?$/, '');
  return `${lead} Choose one with --instance, e.g. snu -i ${example} ${command}`;
}

export function outputError(err: any, isJsonMode = false): void {
  const message = err?.code === 'E_INSTANCE_REQUIRED' && /Pass "instance"/.test(String(err?.message || ''))
    ? cliInstanceRequiredMessage(err)
    : (err?.message || String(err));
  const errorObj = {
    status: 'error',
    error: message,
    code: err?.code || 'E_COMMAND_FAILED',
    status_code: err?.status || null,
    details: err?.details || null,
  };

  if (isJsonMode) {
    process.stderr.write(JSON.stringify(errorObj, null, 2) + '\n');
  } else {
    if (err?.code === 'E_USER_REJECTED') {
      const feedback = err.details?.userFeedback || err.message;
      process.stderr.write(
        `\n${ANSI.red}${ANSI.bold}✕ Execution rejected by developer:${ANSI.reset} "${feedback}" ${ANSI.gray}(E_USER_REJECTED)${ANSI.reset}\n`
      );
    } else if (err?.code === 'E_REVIEW_PENDING') {
      process.stderr.write(`\n${ANSI.yellow}${message}${ANSI.reset}\n` +
        (err.details?.reviewId ? `Collect the outcome: snu review result ${err.details.reviewId}\n` : ''));
    } else if (err?.code === 'E_BROWSER_DISCONNECTED') {
      // Setup state, not a tool failure: guide instead of alarming.
      const steps: string[] = Array.isArray(err.details?.guidance) && err.details.guidance.length
        ? err.details.guidance
        : ['Open your ServiceNow instance in the browser, type /token in the SN Utils slash palette to open the helper tab, keep it open, then retry.'];
      process.stderr.write(
        `\n${ANSI.yellow}${ANSI.bold}ServiceNow is not connected${ANSI.reset} ${ANSI.gray}(the SN Utils helper tab is not open)${ANSI.reset}\n\n` +
        steps.map((s, i) => `  ${ANSI.cyan}${i + 1}.${ANSI.reset} ${s}`).join('\n') +
        `\n\n${ANSI.gray}Check readiness any time with: snu context${ANSI.reset}\n`
      );
    } else {
      process.stderr.write(
        `\n${ANSI.red}${ANSI.bold}Error:${ANSI.reset} ${message}\n` +
        (err?.code ? `${ANSI.gray}Code: ${err.code}${ANSI.reset}\n` : '')
      );
    }
  }
}
