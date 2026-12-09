import { AgentRequest } from '../types.js';

export type CommandRisk = 'read' | 'write' | 'execute' | 'delete';

export type GateMode = 'off' | 'approve' | 'auto' | boolean;

export interface SecurityGates {
  backgroundScripts: GateMode;
  deleteRecords: GateMode;
  createArtifacts: GateMode;
  /** Optional: only newer publishers set it, older ones fall back (GATE_FALLBACKS). */
  updateRecords?: GateMode;
  browserDebugger: GateMode;
  restRequest: GateMode;
}

/**
 * Gates a newer host or helper build publishes, and the older gate each one
 * inherits from when it is absent. Enforcement is deny-wins on a missing gate,
 * so without this a gate added here would refuse its commands on every build
 * already in the field until that build catches up.
 */
export const GATE_FALLBACKS: Partial<Record<keyof SecurityGates, keyof SecurityGates>> = {
  updateRecords: 'createArtifacts',
};

/** Read a gate out of a published snapshot, following GATE_FALLBACKS. */
export function resolveGateMode(
  gates: Record<string, any> | null | undefined,
  gate: keyof SecurityGates,
): GateMode | undefined {
  if (!gates) return undefined;
  if (gates[gate] !== undefined) return gates[gate];
  const fallback = GATE_FALLBACKS[gate];
  return fallback ? gates[fallback] : undefined;
}

export interface CommandPolicy {
  risk: CommandRisk;
  gates: Array<keyof SecurityGates>;
  review: 'never' | 'optional' | 'required';
  reviewKind?: 'background_script' | 'record_delete' | 'rest_delete' | 'rest_batch' | 'ui_action' | 'bulk_delete' | 'record_batch';
  /**
   * The helper tab asks the user to confirm this command in its own modal, so
   * an 'approve' gate does not add a command review on top. The gate still has
   * to be granted ('auto' or 'approve') for the command to run at all.
   */
  selfConfirmed?: boolean;
  /**
   * Validation only, nothing is written (dryRun): the gate must still be
   * granted, but an 'approve' gate does not raise a review for it.
   */
  preflight?: boolean;
}

/** Endpoint of the Batch API, which runs the requests carried in its body. */
const BATCH_ENDPOINT = /^\/api\/now\/v\d+\/batch\/?$/i;

/**
 * The sub-requests of a Batch API call (POST /api/now/v1/batch), or undefined
 * when the request is not one. Every entry of the body's rest_requests array
 * carries its own method and url, so the outer POST says nothing about what
 * the call does. Returns null when the body holds no readable rest_requests
 * array; the policy treats that as the strictest case, so a malformed batch
 * is reviewed instead of waved through as a write.
 */
export function batchSubRequests(params: Record<string, any> | undefined): Array<{ method: string; url: string }> | null | undefined {
  // Match the URL parser used by the helper before fetch: dot segments,
  // encoded dot segments and fragments must not change the permission gate.
  let endpoint: string;
  try {
    endpoint = new URL(String(params?.endpoint ?? ''), 'https://instance.invalid').pathname.replace(/\/{2,}/g, '/');
  } catch {
    return null; // An unreadable target cannot be treated as a plain write.
  }
  if (!BATCH_ENDPOINT.test(endpoint)) return undefined;
  let body = params?.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { return null; }
  }
  const entries = body?.rest_requests;
  if (!Array.isArray(entries)) return null;
  return entries.map((entry: any) => ({
    method: String(entry?.method ?? '').toUpperCase(),
    url: String(entry?.url ?? ''),
  }));
}

export function getCommandPolicy(req: AgentRequest): CommandPolicy {
  switch (req.command) {
    case 'run_background_script':
      return { risk: 'execute', gates: ['backgroundScripts'], review: 'required', reviewKind: 'background_script' };

    // A dryRun only reads the record(s) that would go: the gate must still be
    // granted, but nothing is reviewed. The host handles the read-only preview.
    case 'delete_record':
      return req.params?.dryRun === true
        ? { risk: 'delete', gates: ['deleteRecords'], review: 'never', preflight: true }
        : { risk: 'delete', gates: ['deleteRecords'], review: 'required', reviewKind: 'record_delete' };

    case 'delete_application':
      return { risk: 'delete', gates: ['deleteRecords', 'backgroundScripts'], review: 'required', reviewKind: 'bulk_delete' };

    // Removes a sys_attachment row and its stored content through the
    // Attachment API: a delete like delete_record, with the same review. A
    // dryRun only reads the attachment, so it is not reviewed.
    case 'delete_attachment':
      return req.params?.dryRun === true
        ? { risk: 'delete', gates: ['deleteRecords'], review: 'never', preflight: true }
        : { risk: 'delete', gates: ['deleteRecords'], review: 'required', reviewKind: 'record_delete' };

    // Writes the attachment to a local workspace file only, like pull_records.
    case 'download_attachment':
      return { risk: 'read', gates: [], review: 'never' };

    case 'rest_request': {
      const method = (req.params?.method || 'GET').toUpperCase();
      // A Batch API call is classified by its sub-requests, not by the outer
      // POST: one DELETE, or an entry whose method cannot be read, makes the
      // whole batch a reviewed delete behind both gates; otherwise it is the
      // write the outer POST already was. The helper sends no body with a
      // GET, so only a write method can carry a batch.
      const batch = ['POST', 'PUT', 'PATCH'].includes(method) ? batchSubRequests(req.params) : undefined;
      if (batch !== undefined) {
        const methods = batch === null ? ['DELETE'] : batch.map((entry) => entry.method);
        if (methods.some((m) => !['GET', 'POST', 'PUT', 'PATCH'].includes(m))) {
          return { risk: 'delete', gates: ['deleteRecords', 'restRequest'], review: 'required', reviewKind: 'rest_batch' };
        }
        return { risk: 'write', gates: ['restRequest'], review: 'never' };
      }
      if (method === 'DELETE') {
        return { risk: 'delete', gates: ['deleteRecords'], review: 'required', reviewKind: 'rest_delete' };
      }
      if (['POST', 'PUT', 'PATCH'].includes(method)) {
        return { risk: 'write', gates: ['restRequest'], review: 'never' };
      }
      return { risk: 'read', gates: [], review: 'never' };
    }

    // Driving the form is a write path: navigate -> set_field -> run_ui_action
    // ('sysverb_update') commits whatever was typed into the open record. The
    // risk stays 'execute' because a UI action runs a script server-side, but
    // what it does to the instance is update an existing record, so that is the
    // permission that governs it. A custom action's name says nothing about its
    // effect, so this gates every action rather than trying to guess per verb;
    // the name check only ever escalates, never exempts.
    case 'run_ui_action': {
      const action = String(req.params?.uiAction || '').toLowerCase();
      if (action.includes('delete') || action.includes('destroy')) {
        return { risk: 'delete', gates: ['deleteRecords'], review: 'required', reviewKind: 'ui_action' };
      }
      return { risk: 'execute', gates: ['updateRecords'], review: 'never' };
    }

    // create_record sits with the other create_* commands on purpose: from the
    // user's side "let the agent create things on my instance" is one decision,
    // and it would be odd for filing an incident to need a stricter permission
    // than installing a Script Include.
    case 'create_artifact':
    case 'create_record':
    case 'create_application':
    case 'create_table':
    case 'add_column':
    // An upload inserts a sys_attachment row bound to the target record, so it
    // is a create like the rest and rides the same permission. Additive and
    // reversible, which is why it does not get a gate of its own.
    case 'upload_attachment':
      return { risk: 'write', gates: ['createArtifacts'], review: 'never' };

    // Installing a NOW SDK app writes its artifacts as a package. The helper
    // tab always asks the user to confirm in its own modal, so there is no
    // separate command review on top.
    case 'sdk_deploy':
      return { risk: 'write', gates: ['createArtifacts'], review: 'never', selfConfirmed: true };

    // A pull only writes the local project, like pull_records.
    case 'sdk_pull':
      return { risk: 'read', gates: [], review: 'never' };

    // Overwriting fields on records that already exist is its own decision,
    // and on a populated table the bigger blast radius of the two. Gated on
    // updateRecords, which falls back to createArtifacts (see GATE_FALLBACKS)
    // on any host or helper build that does not publish the newer gate.
    case 'update_record':
    case 'update_record_batch':
      return { risk: 'write', gates: ['updateRecords'], review: 'never' };

    // Multi-record writes ride the same permissions as their single-record
    // commands. An 'approve' gate raises one record_batch review for the whole
    // batch instead of one per row; dryRun only validates.
    case 'create_records':
      return { risk: 'write', gates: ['createArtifacts'], review: 'never', reviewKind: 'record_batch', ...(req.params?.dryRun === true ? { preflight: true } : {}) };
    case 'update_records':
      return { risk: 'write', gates: ['updateRecords'], review: 'never', reviewKind: 'record_batch', ...(req.params?.dryRun === true ? { preflight: true } : {}) };

    // Reads a batch's progress from the helper tab's ledger.
    case 'get_batch_result':
      return { risk: 'read', gates: [], review: 'never' };

    // Read-only sampling of existing artifacts; it writes a profile file to
    // the local workspace only.
    case 'analyze_artifact_type':
      return { risk: 'read', gates: [], review: 'never' };

    case 'pull_records':
    case 'pull_artifacts':
    case 'pull_scope':
      return { risk: 'read', gates: [], review: 'never' };

    // A screenshot is a read. The debugger is only used when the host's
    // browserDebugger gate is on (the dispatcher passes it as allowDebugger),
    // so the gate is not a precondition here; exactUrl is a tab-matching
    // option, not a debugger request.
    case 'take_screenshot': {
      const useCdp = req.params?.cdp === true;
      return { risk: 'read', gates: useCdp ? ['browserDebugger'] : [], review: 'never' };
    }

    // Changes the session's current update set / application / domain through
    // the picker API. No record is written and the header shows the result,
    // so it runs ungated like on the VS Code host.
    case 'switch_context':
      return { risk: 'execute', gates: [], review: 'never' };

    // Explicit CDP commands attach Chrome's debugger to the helper tab, so the
    // ones that start or expand a session carry the browserDebugger gate.
    // stop_* / clear_* / debugger_detach stay ungated so an agent can always
    // wind a session down even after the gate is switched off mid-capture.
    case 'start_network_capture':
    case 'start_console_capture':
    case 'capture_full_page':
    case 'set_dialog_handler':
    case 'start_lifecycle_capture':
      return { risk: 'execute', gates: ['browserDebugger'], review: 'never' };

    // One-shot performance reads: they attach the debugger for a moment and
    // return numbers only, so they carry the same gate at read risk.
    // stop_lifecycle_capture stays ungated like the other stop commands.
    case 'get_page_metrics':
    case 'get_load_timing':
      return { risk: 'read', gates: ['browserDebugger'], review: 'never' };

    default:
      return { risk: 'read', gates: [], review: 'never' };
  }
}
