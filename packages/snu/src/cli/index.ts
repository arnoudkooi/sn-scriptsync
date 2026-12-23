import { parseArgs } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import { TOOLS, getToolByCliCommand } from '../registry.js';
import { ScriptSyncClient, ScriptSyncClientError, checkHealth } from '../client.js';
import { HealthResponse } from '../types.js';
import { resolveContentInput } from './stdin.js';
import { parseFieldValues } from '../fieldInput.js';
import { formatHumanOutput, outputJson, outputError } from './format.js';
import { startMcpServer } from '../mcp/index.js';
import { StandaloneBridge } from '../server/standalone.js';
import { repositoryWriteWarning } from '../server/workspaceCheck.js';
import { getUpdateNotice, shouldCheckForUpdates } from './updateCheck.js';
import {
  inspectBridge,
  requestStandaloneYield,
  waitForBridgeExit,
  requestEditorBridgeLifecycle,
  waitForBridgeUnreachable,
  waitForBridgeRestarted,
  waitForDiscovery,
} from './daemon.js';
import { findPortListener, reclaimPort, terminateListener, classifyListener, ReclaimResult, PortListener } from './portReclaim.js';
import {
  isDetachedChild,
  spawnDetachedBridge,
  waitForDetachedBridge,
  probeServingBridge,
  servingGuard,
  isPidAlive,
} from './detach.js';
import { checkForCliUpdate, installLatestWithNpm } from './selfUpdate.js';
import { runSetup } from './setup.js';
import { collectDoctorSources, buildDoctorReport, formatDoctorReport } from './doctor.js';
import {
  describePermissions,
  formatPermissions,
  gateDefinition,
  parseOnOff,
  resolveGateName,
  setPermission,
  staleLiveGates,
  unsetPermission,
  LiveBridgeGates,
} from './permissions.js';
import { GATE_DEFINITIONS } from '../server/config.js';

import { VERSION } from '../version.js';
export { VERSION };

function startUpdateCheck(enabled: boolean): Promise<string | undefined> {
  if (!enabled || !shouldCheckForUpdates()) return Promise.resolve(undefined);
  return getUpdateNotice({ currentVersion: VERSION });
}

async function printUpdateNotice(noticePromise: Promise<string | undefined>): Promise<void> {
  const notice = await noticePromise;
  if (notice) process.stderr.write(notice);
}

export type ParseArgsOptions = Record<string, { type: 'string' | 'boolean'; short?: string }>;

/**
 * Build the `parseArgs` option map for a tool: the global options every command
 * accepts, plus the tool's own `cliOptions`.
 *
 * `short` must be OMITTED for an option that has no short form, never set to
 * `undefined`. parseArgs validates the property whenever the key is present
 * (it checks with ObjectHasOwn), so `short: undefined` throws
 * ERR_INVALID_ARG_TYPE before a single argument is read — which took out every
 * invocation of `record delete`, `browser form`, `browser set`, `browser
 * action`, `browser nav` and `screenshot` in 0.2.3, whether or not the flag was
 * passed. Exported so the regression test exercises this builder rather than a
 * copy of it.
 */
export function buildParseArgsOptions(tool: { cliOptions?: Record<string, { type: 'string' | 'boolean'; short?: string }> }): ParseArgsOptions {
  const optionsConfig: ParseArgsOptions = {
    json: { type: 'boolean', short: 'j' },
    instance: { type: 'string', short: 'i' },
    'port-file': { type: 'string' },
  };

  if (tool.cliOptions) {
    for (const [optName, optDef] of Object.entries(tool.cliOptions)) {
      optionsConfig[optName] = optDef.short
        ? { type: optDef.type, short: optDef.short }
        : { type: optDef.type };
    }
  }

  return optionsConfig;
}

/** Options each bridge lifecycle command accepts. Anything else is a typo. */
export const LIFECYCLE_OPTIONS: Record<string, string[]> = {
  serve: ['port', 'ws', 'force', 'detach'],
  restart: ['port', 'ws', 'force', 'detach'],
  stop: ['port', 'ws', 'force'],
  status: ['port', 'ws'],
};

/** The WebSocket port the SN Utils helper tab connects to. It is not configurable in the browser. */
export const HELPER_WS_PORT = 1978;

/**
 * Lifecycle flags are parsed non-strictly because they share argv with every
 * other command, so a typo such as `snu serve --p 1979` used to be dropped
 * silently and the bridge came up on the default port. Returns the message to
 * fail with, or null when every option is known.
 */
export function unknownLifecycleOptionError(command: string, args: string[]): string | null {
  const allowed = LIFECYCLE_OPTIONS[command];
  if (!allowed) return null;
  const { tokens } = parseArgs({ args, options: {}, allowPositionals: true, strict: false, tokens: true });
  const unknown = (tokens || [])
    .filter((t): t is Extract<typeof t, { kind: 'option' }> => t.kind === 'option')
    .filter((t) => !allowed.includes(t.name))
    .map((t) => t.rawName);
  if (!unknown.length) return null;
  const hints = unknown.map((raw) => {
    const bare = raw.replace(/^-+/, '');
    const near = bare ? allowed.find((name) => name.startsWith(bare) || bare.startsWith(name)) : undefined;
    return near ? `${raw} (did you mean --${near}?)` : raw;
  });
  return `Unknown option for \`snu ${command}\`: ${hints.join(', ')}. Supported: ${allowed.map((n) => `--${n}`).join(', ')}.`;
}

export function printHelp(): void {
  console.log(`
\x1b[1mSN Utils CLI (snu)\x1b[0m — Unified CLI and MCP Bridge for ServiceNow

\x1b[1mUSAGE:\x1b[0m
  snu <command> [arguments...] [options...]
  snu --mcp                           Start Model Context Protocol (MCP) server on stdio
  snu serve [--port <p>] [--ws <p>]   Start persistent standalone bridge daemon
  snu serve --detach                  Start it in the background and return (stop with \`snu stop\`)
  snu status                          Show the active local bridge process
  snu doctor                          Diagnose bridge, ownership and session problems (redacted)
  snu auth status                     Verify ServiceNow still accepts the session (read-only probe)
  snu auth refresh                    How to hand the bridge a fresh session
  snu restart [--force]               Restart the bridge; editor hosts restart gracefully
  snu stop [--force]                  Stop the bridge; editor hosts release their ports gracefully
  snu update [--check]                Check for or install the latest CLI release
  snu setup [options]                 Configure AI clients (Claude Code, Cursor, ...) to use the MCP server
  snu permissions [set <gate> on|off] Show or change what the standalone bridge lets an agent do

\x1b[1mCORE COMMANDS:\x1b[0m
  discover                            Start here: live commands, schemas, session and permissions
  context                             Show active connection, helper tab, and instance roster
  search <term>                       Fast GraphQL code search across script tables (Pro)
  schema <table>                      Inspect table columns, types, references, and choices
  query <table> [query]               Query records with encoded query and field projections
  run [script]                        Execute server-side Background Script and capture output

\x1b[1mRECORD & ARTIFACT COMMANDS:\x1b[0m
  pull <table> [query]                Pull records to local files (code fields + _map.json)
  pull-scope <scope>                  Pull every scriptable artifact of an application scope
  record get <table> <sys_id>         Fetch a record by sys_id
  record create <table> [f=v ...]     Create a data row (incident, task, user) via the REST API
  record update <table> <sys_id> <f>  Update a record field (--value <v>, --file <p>, or stdin)
  record update-batch <table> <id>    Update several fields on one record (--fields, --file, or stdin)
  record create-many <table>          Insert up to 200 records (--rows, --file, or stdin; --scope, --dry-run)
  record update-many <table>          Update up to 200 records, rows carry sys_id (--rows, --file, or stdin)
  batch result <batchId>              Outcome of a create-many / update-many batch, per row
  type analyze <type>                 Read-only profile of how tables or catalog items are built here
  record delete <table> [sys_id]      Delete a record, or several with --query <q> --limit <n> (--confirm or --dry-run)
  artifact create <table> <name>      Create a scriptable artifact (Script Include, etc.)
  attachment upload <table> <id>      Attach a workspace file (--file <path>)
  attachment download <sys_id>        Save an attachment to a workspace file (--out <path>, --overwrite)
  attachment delete <sys_id>          Delete an attachment (--confirm or --dry-run)
  review result <reviewId>            Collect a reviewed command's outcome (--wait 0..55)
  negotiate                           Report bridge/helper versions and supported commands
  rest <endpoint>                     Call any REST endpoint (--method, --body, --query)

\x1b[1mNOW SDK (FLUENT) APPS (Pro):\x1b[0m
  sdk deploy [path]                   Build and install the app with your browser session (--force)
  sdk pull [path]                     Pull instance changes into the app's source (--dry-run, --force)

\x1b[1mBROWSER COMMANDS:\x1b[0m
  browser form                        Read live form table, sys_id, and fields via g_form
  browser set <field> <value>         Set live form field value via g_form.setValue
  browser action <action>             Trigger form UI action (e.g. save, sysverb_update)
  browser nav <url>                   Navigate connected tab to URL and wait for load
  screenshot                          Capture viewport screenshot of active tab
  switch <type> <sys_id>              Switch update set, application scope or domain (updateset|application|domain)

\x1b[1mSETUP OPTIONS:\x1b[0m
  --client <name>                     One of: claude-code, cursor, claude-desktop, windsurf, vscode
  --project                           Write project-scoped config (cursor, vscode, claude-code)
  --print                             Print copy-paste config blocks instead of writing files
  -y, --yes                           Skip the confirmation prompt

\x1b[1mGLOBAL OPTIONS:\x1b[0m
  -j, --json                          JSON results to stdout; JSON errors to stderr
                                     Exit status: 0 on success, 1 on error
  -i, --instance <name>               Target specific instance folder
  --port-file <path>                  Explicit path to sn-agent-port.json
  -h, --help                          Show help
  -v, --version                       Show version
`);
}

export async function runCli(argv = process.argv.slice(2)): Promise<void> {
  // Check for MCP server trigger first
  if (argv.includes('--mcp')) {
    await startMcpServer();
    return;
  }

  if (argv.includes('-h') || argv.includes('--help') || argv.length === 0) {
    printHelp();
    await printUpdateNotice(startUpdateCheck(true));
    return;
  }

  if (argv.includes('-v') || argv.includes('--version')) {
    console.log(`snu v${VERSION}`);
    await printUpdateNotice(startUpdateCheck(true));
    return;
  }

  let isJsonMode = argv.includes('-j') || argv.includes('--json');
  let instance: string | undefined;
  let portFile: string | undefined;

  // Extract global options and identify the command tokens
  const nonGlobalTokens: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-j' || arg === '--json') {
      isJsonMode = true;
    } else if (arg === '-i' || arg === '--instance') {
      instance = argv[++i];
    } else if (arg.startsWith('--instance=')) {
      instance = arg.slice('--instance='.length);
    } else if (arg === '--port-file') {
      portFile = argv[++i];
    } else if (arg.startsWith('--port-file=')) {
      portFile = arg.slice('--port-file='.length);
    } else {
      nonGlobalTokens.push(arg);
    }
  }

  if (nonGlobalTokens.length === 0) {
    printHelp();
    await printUpdateNotice(startUpdateCheck(!isJsonMode));
    return;
  }

  const lifecycleCommand = nonGlobalTokens[0];
  const updateNotice = startUpdateCheck(!isJsonMode && lifecycleCommand !== 'update');

  const lifecycleArgs = parseArgs({
    args: nonGlobalTokens.slice(1),
    options: {
      port: { type: 'string' },
      ws: { type: 'string' },
      check: { type: 'boolean' },
      force: { type: 'boolean' },
      detach: { type: 'boolean' },
    },
    allowPositionals: true,
    strict: false,
  });
  const lifecycleValues = lifecycleArgs.values as Record<string, string | boolean | undefined>;
  const parsePort = (name: 'port' | 'ws', fallback: number): number => {
    const raw = lifecycleValues[name];
    if (raw === undefined) return fallback;
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
      throw new ScriptSyncClientError(`Invalid --${name} value: ${raw}`, 'E_INVALID_PARAMS');
    }
    return parsed;
  };

  const startStandalone = async (): Promise<void> => {
    const standalone = new StandaloneBridge({
      cwd: process.cwd(),
      httpPort: parsePort('port', 1977),
      wsPort: parsePort('ws', 1978),
      onYield: () => {
        console.log('\n[snu] Standalone bridge stopped.');
        process.exit(0);
      },
    });

    const { httpPort, wsPort } = await standalone.start().catch(async err => {
      // Startup can fail after one listener has opened. Close it so setting
      // exitCode in the lifecycle handler can still let the process exit.
      await standalone.stop();
      throw err;
    });
    if (isJsonMode) {
      outputJson({ running: true, hostKind: 'standalone', pid: process.pid, httpPort, wsPort });
    } else {
      console.log(`\n\x1b[1m\x1b[32m[snu] Standalone Bridge Active\x1b[0m`);
      console.log(`  • PID:         ${process.pid}`);
      console.log(`  • HTTP API:    http://127.0.0.1:${httpPort}/api`);
      console.log(`  • WebSocket:   ws://127.0.0.1:${wsPort} (connect via SN Utils helper tab)`);
      if (wsPort !== HELPER_WS_PORT) {
        console.warn(`\n\x1b[33m  ! The SN Utils helper tab only connects to port ${HELPER_WS_PORT}, so the browser cannot reach this bridge on ${wsPort}.\x1b[0m`);
      }
      const repoWarning = repositoryWriteWarning(process.cwd());
      if (repoWarning) console.warn(`\n\x1b[33m  ! ${repoWarning}\x1b[0m`);
      console.log(`\n\x1b[90mRunning standalone. Press Ctrl+C to stop.\x1b[0m\n`);
    }
    await printUpdateNotice(updateNotice);
  };

  // Standalone bridge lifecycle commands.
  if (['serve', 'status', 'stop', 'restart'].includes(lifecycleCommand)) {
    const forceReclaim = lifecycleValues.force === true;
    // Named rather than positional: the orphan probe below needs the HTTP port
    // specifically, and reading it as bridgePorts[1] silently probed the wrong
    // port if the array literal was ever reordered.
    let ports = { ws: 1978, http: 1977 };
    let bridgePorts: number[] = [ports.ws, ports.http];

    const describeListener = (l: PortListener): string => {
      const cmd = (l.command || '').trim();
      const shortCmd = cmd.length > 90 ? `${cmd.slice(0, 87)}...` : cmd;
      return `PID ${l.pid}${shortCmd ? ` (${shortCmd})` : ''}`;
    };

    const explainBlocked = (port: number, result: ReclaimResult): ScriptSyncClientError => {
      const who = result.listener ? describeListener(result.listener) : 'an unknown process';
      if (result.status === 'refused_vscode') {
        return new ScriptSyncClientError(
          `Port ${port} is held by a ScriptSync bridge inside VS Code (${who}). Stop it from the sn-scriptsync status bar in VS Code instead.`,
          'E_NOT_STANDALONE'
        );
      }
      if (result.status === 'refused_foreign') {
        return new ScriptSyncClientError(
          `Port ${port} is held by ${who}, which does not look like an snu bridge. Re-run with --force to stop it anyway.`,
          'E_PORT_BUSY'
        );
      }
      return new ScriptSyncClientError(`Could not free port ${port}: ${who} did not stop.`, 'E_STOP_FAILED');
    };

    // Free the bridge ports from ground truth. Port-file discovery can miss a
    // live bridge (deleted or clobbered port file — e.g. an MCP host spawned
    // `snu --mcp` and something else removed the global port file), which used
    // to leave `snu stop` claiming "already stopped" while the port stayed
    // bound.
    //
    // `spareServing` is for serve: it is about to start a bridge, and must not
    // stop one a racing session started after discovery came up empty.
    const reclaimBridgePorts = async (spareServing = false): Promise<{
      reclaimed: PortListener[];
      blocked?: { port: number; result: ReclaimResult };
      serving?: boolean;
    }> => {
      const reclaimed: PortListener[] = [];
      const seenPids = new Set<number>();
      const isServing = spareServing ? servingGuard(() => probeServingBridge(process.cwd(), ports.http)) : undefined;
      for (const port of bridgePorts) {
        const result = await reclaimPort(port, { force: forceReclaim, isServing });
        if (result.status === 'free') continue;
        if (result.status === 'serving') return { reclaimed, serving: true };
        if (result.status === 'reclaimed') {
          if (result.listener && !seenPids.has(result.listener.pid)) {
            seenPids.add(result.listener.pid);
            reclaimed.push(result.listener);
          }
          continue;
        }
        return { reclaimed, blocked: { port, result } };
      }
      return { reclaimed };
    };

    try {
      const unknownOption = unknownLifecycleOptionError(lifecycleCommand, nonGlobalTokens.slice(1));
      if (unknownOption) throw new ScriptSyncClientError(unknownOption, 'E_INVALID_PARAMS');
      ports = { ws: parsePort('ws', 1978), http: parsePort('port', 1977) };
      bridgePorts = [ports.ws, ports.http];
      const discoveryOptions = { portFile, cwd: process.cwd(), healthPort: ports.http };
      const status = await inspectBridge(discoveryOptions);

      if (lifecycleCommand === 'status') {
        let orphan: PortListener | null = null;
        let orphanKind: ReturnType<typeof classifyListener> | undefined;
        let orphanHealth: HealthResponse | null = null;
        if (!status.running) {
          for (const port of bridgePorts) {
            orphan = await findPortListener(port);
            if (orphan) break;
          }
          if (orphan) {
            orphanKind = classifyListener(orphan.command);
            // A VS Code-hosted bridge can be perfectly healthy while its
            // discovery file is missing (an older ScriptSync build in another
            // editor window deletes it). /api/health needs no token — probe
            // the fixed HTTP port so the advice matches reality.
            const httpPort = ports.http;
            try {
              orphanHealth = await checkHealth(httpPort);
            } catch {
              orphanHealth = null;
            }
          }
        }
        const result = status.running
          ? {
              running: true,
              hostKind: status.health.hostKind || 'unknown',
              pid: status.health.pid,
              httpPort: status.discovery.port,
              apiVersion: status.health.apiVersion,
            }
          : orphan
          ? {
              running: false,
              orphanListener: { pid: orphan.pid, command: orphan.command },
              orphanKind,
              bridgeHealthy: orphanHealth !== null,
            }
          : { running: false };
        if (isJsonMode) outputJson(result);
        else if (status.running) {
          console.log(`\nSN Utils Bridge: active`);
          console.log(`  Host:      ${status.health.hostKind || 'unknown'}`);
          console.log(`  PID:       ${status.health.pid}`);
          console.log(`  HTTP API:  http://127.0.0.1:${status.discovery.port}/api\n`);
        } else if (orphan && orphanKind === 'vscode' && orphanHealth) {
          console.log('\nSN Utils Bridge: healthy, but not discoverable (its port file is missing).');
          console.log('A ScriptSync bridge is running inside a VS Code-family editor:');
          console.log(`  ${describeListener(orphan)}`);
          console.log('To re-register it, reload the SN Utils helper tab in the browser, or toggle');
          console.log('ScriptSync off and on in that editor window. If a second editor window also');
          console.log('runs ScriptSync, update the extension there — older builds delete this file.\n');
        } else if (orphan && orphanKind === 'vscode') {
          console.log('\nSN Utils Bridge: not discoverable. A VS Code-family editor holds the bridge');
          console.log('port but is not answering:');
          console.log(`  ${describeListener(orphan)}`);
          console.log('Toggle ScriptSync off and on in that editor window (`snu stop` will not');
          console.log('touch an editor-hosted bridge).\n');
        } else if (orphan) {
          console.log('\nSN Utils Bridge: not discoverable, but a bridge port is still held by');
          console.log(`  ${describeListener(orphan)}`);
          console.log('Run `snu stop` to reclaim it.\n');
        } else {
          console.log('\nSN Utils Bridge: not running\n');
        }
        await printUpdateNotice(updateNotice);
        return;
      }

      if (lifecycleCommand === 'serve' && status.running) {
        if (isJsonMode) {
          outputJson({ running: true, alreadyRunning: true, hostKind: status.health.hostKind, pid: status.health.pid });
        } else if (status.health.hostKind === 'standalone') {
          const served = status.health.bridgeVersion ? `@snutils/snu ${status.health.bridgeVersion}, ` : '';
          console.log(`\nSN Utils standalone bridge is already active (${served}PID ${status.health.pid}).`);
          console.log('Use `snu restart` to replace it.\n');
        } else {
          console.log(`\nScriptSync bridge is active in VS Code (PID ${status.health.pid}).`);
          console.log('A separate standalone bridge is not needed.\n');
        }
        await printUpdateNotice(updateNotice);
        return;
      }

      // Graceful stop of a discovered standalone bridge, escalating to a
      // process-level stop when the yield request fails or times out.
      const stopDiscoveredBridge = async (): Promise<number> => {
        const pid = status.running ? status.discovery.pid : 0;
        if (!status.running) return pid;
        try {
          await requestStandaloneYield(status);
          await waitForBridgeExit(pid);
        } catch (err: any) {
          if (err?.code === 'E_NOT_STANDALONE') throw err; // VS Code owns it — never kill.
          const stopped = await terminateListener(pid, status.discovery.port);
          if (!stopped) throw err;
        }
        return pid;
      };

      // An editor-hosted bridge is no longer a dead end: ask the owning window
      // to stand down or cycle itself. No signal is ever sent to an editor
      // process — that was the manual step this replaces.
      if ((lifecycleCommand === 'stop' || lifecycleCommand === 'restart') && status.running && status.health.hostKind === 'vscode') {
        const editorLabel = status.health.extensionVersion
          ? `sn-scriptsync ${status.health.extensionVersion}`
          : 'the editor-hosted bridge';
        if (lifecycleCommand === 'stop') {
          await requestEditorBridgeLifecycle(status, 'yield');
          await waitForBridgeUnreachable(status.discovery.port);
          if (isJsonMode) {
            outputJson({ stopped: true, hostKind: 'vscode', pid: status.health.pid });
          } else {
            console.log(`\nAsked ${editorLabel} (PID ${status.health.pid}) to release the bridge ports.`);
            console.log('Click sn-scriptsync in that editor window to start it again.\n');
          }
          return;
        }
        const previousPid = status.health.pid;
        const previousStartedAt = status.health.startedAt;
        await requestEditorBridgeLifecycle(status, 'restart');
        // Wait for evidence the bridge came back NEW, not for it to go down:
        // the down-state is transient and a fast cycle is never sampled, which
        // reported E_STOP_TIMEOUT for restarts that had actually succeeded.
        const health = await waitForBridgeRestarted(
          [status.discovery.port, ports.http],
          { startedAt: previousStartedAt, pid: previousPid },
          {
            // A bridge that came back on a different port is only findable
            // through its freshly written descriptor.
            rediscover: async () => {
              try {
                const found = await inspectBridge(discoveryOptions);
                return found.running ? found.discovery.port : undefined;
              } catch {
                return undefined;
              }
            },
          }
        );
        // Serving and discoverable are different states: the global descriptor
        // is rewritten only after the browser helper reconnects, so reporting
        // plain success here made an immediate `snu status` look like a
        // healthy orphan.
        const discoverable = await waitForDiscovery(discoveryOptions);
        if (isJsonMode) {
          outputJson({
            restarted: true,
            discoverable,
            hostKind: 'vscode',
            previousPid,
            pid: health.pid,
            workspaceRoot: health.workspaceRoot,
            extensionVersion: health.extensionVersion,
            ...(discoverable
              ? {}
              : {
                note:
                  'The bridge is serving but not yet registered. Its discovery file is rewritten when the SN Utils helper tab reconnects; until then commands run from outside this workspace may not find it.',
              }),
          });
        } else {
          console.log(`\nRestarted ${editorLabel}.`);
          console.log(`  Host:      ${health.hostKind || 'vscode'}`);
          console.log(`  PID:       ${health.pid}${health.pid === previousPid ? ' (same extension host)' : ''}`);
          console.log(`  HTTP API:  http://127.0.0.1:${status.discovery.port}/api`);
          if (!discoverable) {
            console.log('  Discovery: not registered yet — the discovery file is rewritten when the');
            console.log('             SN Utils helper tab reconnects in the browser.');
          }
          console.log('');
        }
        return;
      }

      if (lifecycleCommand === 'stop') {
        if (!status.running) {
          const { reclaimed, blocked } = await reclaimBridgePorts();
          if (reclaimed.length && !isJsonMode) {
            console.log('\nStopped a bridge that was holding the port without a valid port file:');
            reclaimed.forEach((l) => console.log(`  ${describeListener(l)}`));
            console.log('');
          }
          if (blocked) throw explainBlocked(blocked.port, blocked.result);
          if (isJsonMode) {
            if (reclaimed.length) outputJson({ stopped: true, reclaimedPids: reclaimed.map((l) => l.pid) });
            else outputJson({ stopped: false, alreadyStopped: true });
          } else if (!reclaimed.length) {
            console.log('\nSN Utils standalone bridge is already stopped.\n');
          }
          return;
        }
        const pid = await stopDiscoveredBridge();
        // The discovered bridge is down; sweep for any second orphan still
        // holding a port (e.g. discovery found HTTP but the WS port belongs
        // to an older instance).
        await reclaimBridgePorts();
        if (isJsonMode) outputJson({ stopped: true, pid });
        else console.log(`\nStopped SN Utils standalone bridge (PID ${pid}).\n`);
        return;
      }

      if (lifecycleCommand === 'restart' && status.running) {
        const pid = await stopDiscoveredBridge();
        if (!isJsonMode) console.log(`\nStopped SN Utils standalone bridge (PID ${pid}). Restarting...`);
      }

      // serve / restart: make sure the ports are actually free before binding,
      // even when discovery saw nothing. A detached child skips this: its
      // parent already did it, and a child that reclaimed could stop a bridge
      // a racing session started a moment earlier. It binds or exits instead.
      if (!isDetachedChild()) {
        const { reclaimed, blocked, serving } = await reclaimBridgePorts(lifecycleCommand === 'serve');
        if (reclaimed.length && !isJsonMode) {
          reclaimed.forEach((l) => console.log(`\nStopped orphaned bridge ${describeListener(l)} to free the port.`));
        }
        if (serving) {
          const health = await probeServingBridge(process.cwd(), ports.http);
          if (isJsonMode) {
            outputJson({ running: true, alreadyRunning: true, hostKind: health?.hostKind, pid: health?.pid });
          } else {
            console.log(`\nAnother bridge just started${health ? ` (PID ${health.pid})` : ''}; leaving it running.\n`);
          }
          await printUpdateNotice(updateNotice);
          return;
        }
        if (blocked) throw explainBlocked(blocked.port, blocked.result);
      }

      if (lifecycleValues.detach === true && !isDetachedChild()) {
        const spawned = await spawnDetachedBridge({ cwd: process.cwd(), httpPort: ports.http, wsPort: ports.ws });
        const ready = await waitForDetachedBridge(spawned.pid, {
          probe: () => probeServingBridge(process.cwd(), ports.http),
          isAlive: isPidAlive,
        });
        if (isJsonMode) {
          outputJson({
            running: true,
            detached: true,
            alreadyRunning: !ready.ownChild,
            hostKind: ready.health.hostKind,
            pid: ready.health.pid,
            logFile: spawned.logFile,
          });
        } else if (ready.ownChild) {
          console.log(`\n\x1b[1m\x1b[32m[snu] Standalone bridge started in the background\x1b[0m`);
          console.log(`  • PID:         ${ready.health.pid}`);
          if (spawned.logFile) console.log(`  • Log:         ${spawned.logFile}`);
          const repoWarning = repositoryWriteWarning(process.cwd());
          if (repoWarning) console.warn(`\n\x1b[33m  ! ${repoWarning}\x1b[0m`);
          console.log('\n\x1b[90mIt keeps running after this terminal closes. Stop it with `snu stop`.\x1b[0m\n');
        } else {
          console.log(`\nAnother bridge started first (PID ${ready.health.pid}); using that one.\n`);
        }
        await printUpdateNotice(updateNotice);
        return;
      }

      await startStandalone();
    } catch (err: any) {
      outputError(err, isJsonMode);
      process.exitCode = 1;
    }
    return;
  }

  if (lifecycleCommand === 'doctor') {
    try {
      const sources = await collectDoctorSources({ cliVersion: VERSION, cwd: process.cwd() });
      const report = buildDoctorReport(sources, Date.now());
      if (isJsonMode) outputJson(report);
      else process.stdout.write(formatDoctorReport(report));
      await printUpdateNotice(updateNotice);
    } catch (err: any) {
      outputError(err, isJsonMode);
      process.exitCode = 1;
    }
    return;
  }

  if (lifecycleCommand === 'auth' && nonGlobalTokens[1] === 'refresh') {
    // Refreshing a session is something only the user can do — the credential
    // lives in their browser, never in the bridge. Say exactly that instead of
    // pretending to a capability the CLI does not have.
    const target = instance ? ` for ${instance}` : '';
    if (isJsonMode) {
      outputJson({
        refreshed: false,
        actionRequired: 'user',
        steps: [
          'Open the ServiceNow instance in your browser.',
          'Run /token in the SN Utils slash palette to hand a fresh session to the bridge.',
          'Keep the helper tab open, then re-run `snu auth status`.',
        ],
      });
    } else {
      console.log(`\nA ServiceNow session can only be refreshed from the browser${target}:`);
      console.log('  1. Open the instance in your browser.');
      console.log('  2. Run /token in the SN Utils slash palette.');
      console.log('  3. Keep the helper tab open, then re-run `snu auth status`.\n');
    }
    await printUpdateNotice(updateNotice);
    return;
  }

  if (lifecycleCommand === 'setup') {
    try {
      const setupArgs = parseArgs({
        args: nonGlobalTokens.slice(1),
        options: {
          client: { type: 'string' },
          project: { type: 'boolean' },
          print: { type: 'boolean' },
          yes: { type: 'boolean', short: 'y' },
        },
        allowPositionals: false,
        strict: false,
      });
      const setupValues = setupArgs.values as Record<string, string | boolean | undefined>;
      await runSetup({
        client: setupValues.client as string | undefined,
        project: setupValues.project === true,
        print: setupValues.print === true,
        yes: setupValues.yes === true,
        json: isJsonMode,
        portFile,
      });
      await printUpdateNotice(updateNotice);
    } catch (err: any) {
      outputError(err, isJsonMode);
      process.exitCode = 1;
    }
    return;
  }

  if (lifecycleCommand === 'permissions') {
    // The gates a running standalone bridge actually holds, so the report can
    // say when a change still needs `snu restart`. A VS Code-hosted bridge has
    // its own settings and is reported as such.
    const liveGates = async (): Promise<{ live: LiveBridgeGates | null; vscode: boolean }> => {
      try {
        const status = await inspectBridge({ portFile });
        if (!status.running) return { live: null, vscode: false };
        if (status.health.hostKind !== 'standalone') return { live: null, vscode: true };
        const client = new ScriptSyncClient({ portFile, cwd: process.cwd() });
        const caps = await client.execute({ command: 'get_capabilities', params: {} }, 5_000);
        const gates = caps.result?.gates && typeof caps.result.gates === 'object' ? caps.result.gates : {};
        const live = {
          pid: status.health.pid, version: status.health.bridgeVersion, gates,
          cdpAvailable: caps.result?.cdp?.available === true,
          browserDebuggerAuto: caps.result?.browserDebuggerAuto,
        };
        return { live, vscode: false };
      } catch {
        return { live: null, vscode: false };
      }
    };
    try {
      const sub = nonGlobalTokens[1];
      const gateNames = GATE_DEFINITIONS.map((d) => d.key).join(', ');
      if (sub === 'set' || sub === 'unset') {
        const gate = resolveGateName(nonGlobalTokens[2]);
        if (!gate) {
          throw new ScriptSyncClientError(`Unknown permission "${nonGlobalTokens[2] ?? ''}". One of: ${gateNames}.`, 'E_INVALID_PARAMS');
        }
        const value = sub === 'set' ? parseOnOff(nonGlobalTokens[3]) : undefined;
        if (sub === 'set' && value === undefined) {
          throw new ScriptSyncClientError(`Usage: snu permissions set ${gate} on|off`, 'E_INVALID_PARAMS');
        }
        const change = sub === 'set' ? setPermission({ gate, value: value as boolean }) : unsetPermission({ gate });
        const { live, vscode } = await liveGates();
        const report = describePermissions({ cdpAvailable: live?.cdpAvailable });
        const stale = staleLiveGates(report, live);
        const effective = report.gates.find((g) => g.gate === gate)!;
        if (isJsonMode) {
          outputJson({ ...change, effective: effective.value, source: effective.source, restartRequired: stale.length > 0 });
        } else {
          const { label, defaultValue } = gateDefinition(gate);
          if (sub === 'set') console.log(`\n✓ ${label} ${value ? 'on' : 'off'} (written to ${change.file}).`);
          else if (effective.source === 'default' && defaultValue === 'auto') console.log(`\n✓ ${label} now follows the connected SN Utils build and license automatically.`);
          else console.log(`\n✓ ${label} removed from ${change.file}; now ${effective.value ? 'on' : 'off'} (${effective.source}).`);
          if (effective.source === 'env' && effective.value !== value && sub === 'set') {
            console.log(`  Note: ${effective.envVar} in this shell overrides the file and keeps it ${effective.value ? 'on' : 'off'}.`);
          }
          if (stale.length) console.log('  Run `snu restart` so the running bridge picks it up.');
          else if (vscode) console.log('  The active bridge runs in VS Code, which has its own settings (sn-scriptsync.*); this file applies to standalone snu.');
          console.log('');
        }
      } else if (sub === undefined) {
        const { live } = await liveGates();
        const report = describePermissions({ cdpAvailable: live?.cdpAvailable });
        if (isJsonMode) outputJson({ ...report, live });
        else process.stdout.write(formatPermissions(report, live));
      } else {
        throw new ScriptSyncClientError(`Unknown subcommand "${sub}". Usage: snu permissions [set <gate> on|off | unset <gate>]`, 'E_INVALID_PARAMS');
      }
      await printUpdateNotice(updateNotice);
    } catch (err: any) {
      outputError(err, isJsonMode);
      process.exitCode = 1;
    }
    return;
  }

  if (lifecycleCommand === 'update') {
    try {
      const checkOnly = lifecycleValues.check === true;
      if (isJsonMode && !checkOnly) {
        throw new ScriptSyncClientError('Use `snu update --check --json` for machine-readable output.', 'E_INVALID_PARAMS');
      }
      const decision = await checkForCliUpdate(VERSION);
      if (isJsonMode) {
        outputJson(decision);
        return;
      }
      if (decision.action === 'current') {
        console.log(`\nsnu v${VERSION} is already current (npm latest: v${decision.latestVersion}).\n`);
        return;
      }
      if (decision.action === 'npx') {
        console.log(`\nA newer release is available: v${decision.latestVersion}.`);
        console.log('This command is running through npx; restart it with `@snutils/snu@latest`.\n');
        return;
      }
      if (checkOnly) {
        console.log(`\nUpdate available: snu v${VERSION} -> v${decision.latestVersion}`);
        console.log('Run `snu update` to install it.\n');
        return;
      }
      console.log(`\nUpdating snu v${VERSION} -> v${decision.latestVersion}...\n`);
      await installLatestWithNpm();
      console.log(`\nUpdated @snutils/snu to v${decision.latestVersion}.`);
      console.log('If a standalone bridge is active, run `snu restart` to use the new version.\n');
    } catch (err: any) {
      outputError(err, isJsonMode);
      process.exitCode = 1;
    }
    return;
  }

  try {
    // 1. Check for 2-word command matches (e.g. "record get", "artifact create", "browser form")
    let tool = nonGlobalTokens.length >= 2 ? getToolByCliCommand(`${nonGlobalTokens[0]} ${nonGlobalTokens[1]}`) : undefined;
    let commandArgOffset = tool ? 2 : 1;

    // 2. If not matched, check 1-word command matches (e.g. "search", "query", "schema", "context")
    if (!tool) {
      tool = getToolByCliCommand(nonGlobalTokens[0]);
    }

    if (!tool) {
      throw new ScriptSyncClientError(`Unknown command: ${nonGlobalTokens.join(' ')}. Run 'snu --help' for usage.`, 'E_UNKNOWN_COMMAND');
    }

    const commandArgs = nonGlobalTokens.slice(commandArgOffset);

    const optionsConfig = buildParseArgsOptions(tool);

    const parsed = parseArgs({
      args: commandArgs,
      options: optionsConfig,
      allowPositionals: true,
      strict: false,
    });

    const positionals = parsed.positionals;
    const values = parsed.values as Record<string, any>;

    const inputData: Record<string, any> = {
      instance: instance || values.instance,
      ...values,
    };

    // Subcommand-specific positional argument mapping & validation
    switch (tool.cliCommand) {
      case 'context':
        break;

      case 'search':
        if (!positionals[0]) throw new ScriptSyncClientError('Missing required search term: snu search <term>', 'E_INVALID_PARAMS');
        inputData.term = positionals.join(' ');
        break;

      case 'schema':
        if (!positionals[0]) throw new ScriptSyncClientError('Missing required table: snu schema <table>', 'E_INVALID_PARAMS');
        inputData.table = positionals[0];
        break;

      case 'query':
        if (!positionals[0]) throw new ScriptSyncClientError('Missing required table: snu query <table> [query]', 'E_INVALID_PARAMS');
        inputData.table = positionals[0];
        inputData.query = positionals.slice(1).join(' ') || values.query;
        break;

      case 'pull':
        if (!positionals[0]) throw new ScriptSyncClientError('Missing required table: snu pull <table> [query]', 'E_INVALID_PARAMS');
        inputData.table = positionals[0];
        inputData.query = positionals.slice(1).join(' ') || values.query;
        break;

      case 'pull-scope':
        if (!positionals[0]) throw new ScriptSyncClientError('Missing required scope: snu pull-scope <scope>', 'E_INVALID_PARAMS');
        inputData.scope = positionals[0];
        break;

      case 'record get':
        if (!positionals[0] || !positionals[1]) {
          throw new ScriptSyncClientError('Usage: snu record get <table> <sys_id>', 'E_INVALID_PARAMS');
        }
        inputData.table = positionals[0];
        inputData.sys_id = positionals[1];
        break;

      case 'artifact create':
        if (!positionals[0] || !positionals[1]) {
          throw new ScriptSyncClientError('Usage: snu artifact create <table> <name>', 'E_INVALID_PARAMS');
        }
        inputData.table = positionals[0];
        inputData.name = positionals[1];
        {
          const content = await resolveContentInput({ value: values.fields, filePath: values.file });
          if (content !== undefined && content !== '') inputData.fields = parseFieldValues(content);
        }
        break;

      case 'record update-batch': {
        if (!positionals[0] || !positionals[1]) throw new ScriptSyncClientError('Usage: snu record update-batch <table> <sys_id> (--fields <json> | --file <path> | stdin)', 'E_INVALID_PARAMS');
        inputData.table = positionals[0];
        inputData.sys_id = positionals[1];
        const content = await resolveContentInput({ value: values.fields, filePath: values.file });
        if (!content) throw new ScriptSyncClientError('Provide field values with --fields, --file or stdin', 'E_INVALID_PARAMS');
        inputData.fields = parseFieldValues(content);
        break;
      }

      case 'record create-many':
      case 'record update-many': {
        const many = tool.cliCommand;
        if (!positionals[0]) throw new ScriptSyncClientError(`Usage: snu ${many} <table> (--rows <json> | --file <path> | stdin)`, 'E_INVALID_PARAMS');
        inputData.table = positionals[0];
        const content = await resolveContentInput({ value: values.rows, filePath: values.file });
        if (!content) throw new ScriptSyncClientError('Provide the rows with --rows, --file or stdin', 'E_INVALID_PARAMS');
        inputData.rows = content;
        if (values.scope !== undefined) inputData.scope = values.scope;
        if (values['continue-on-error']) inputData.continueOnError = true;
        if (values['dry-run']) inputData.dryRun = true;
        if (values.deadline !== undefined) inputData.deadlineMinutes = Number(values.deadline);
        break;
      }

      case 'type analyze':
        if (!positionals[0]) throw new ScriptSyncClientError('Usage: snu type analyze <table|catalog_item>', 'E_INVALID_PARAMS');
        inputData.type = positionals[0];
        if (values.roots !== undefined) inputData.roots = values.roots;
        if (values.scope !== undefined) inputData.scope = values.scope;
        if (values.sample !== undefined) inputData.sample = Number(values.sample);
        if (values.detail) inputData.detail = true;
        if (values.refresh) inputData.refresh = true;
        break;

      case 'batch result':
        if (!positionals[0]) throw new ScriptSyncClientError('Usage: snu batch result <batchId>', 'E_INVALID_PARAMS');
        inputData.batchId = positionals[0];
        break;

      case 'attachment upload':
        if (!positionals[0] || !positionals[1] || !values.file) throw new ScriptSyncClientError('Usage: snu attachment upload <table> <sys_id> --file <path>', 'E_INVALID_PARAMS');
        inputData.table = positionals[0];
        inputData.sys_id = positionals[1];
        inputData.filePath = path.resolve(String(values.file));
        inputData.fileName = values.name;
        inputData.contentType = values['content-type'];
        break;

      case 'attachment download':
        if (!positionals[0]) throw new ScriptSyncClientError('Usage: snu attachment download <sys_id> [--out <path>] [--overwrite]', 'E_INVALID_PARAMS');
        inputData.sys_id = positionals[0];
        if (values.out !== undefined) inputData.filePath = path.resolve(String(values.out));
        if (values.overwrite) inputData.overwrite = true;
        break;

      case 'attachment delete':
        if (!positionals[0]) throw new ScriptSyncClientError('Usage: snu attachment delete <sys_id> [--confirm] [--dry-run]', 'E_INVALID_PARAMS');
        inputData.sys_id = positionals[0];
        break;

      case 'review result':
        if (!positionals[0]) throw new ScriptSyncClientError('Usage: snu review result <reviewId> [--wait <seconds>]', 'E_INVALID_PARAMS');
        inputData.reviewId = positionals[0];
        break;

      case 'record create': {
        if (!positionals[0]) {
          throw new ScriptSyncClientError('Usage: snu record create <table> [field=value ...] [--fields <json>]', 'E_INVALID_PARAMS');
        }
        inputData.table = positionals[0];
        const fields: Record<string, any> = {};
        if (values.fields) {
          try {
            Object.assign(fields, JSON.parse(String(values.fields)));
          } catch (e: any) {
            throw new ScriptSyncClientError(`--fields is not valid JSON: ${e?.message || e}`, 'E_INVALID_PARAMS');
          }
        }
        for (const token of positionals.slice(1)) {
          const eqIdx = token.indexOf('=');
          if (eqIdx <= 0) {
            throw new ScriptSyncClientError(`Invalid field token '${token}'. Expected field=value.`, 'E_INVALID_PARAMS');
          }
          fields[token.slice(0, eqIdx)] = token.slice(eqIdx + 1);
        }
        if (Object.keys(fields).length === 0) {
          throw new ScriptSyncClientError('No field values given: pass field=value pairs or --fields <json>', 'E_INVALID_PARAMS');
        }
        inputData.fields = fields;
        break;
      }

      case 'rest':
        if (!positionals[0]) {
          throw new ScriptSyncClientError("Usage: snu rest <endpoint> [--method <M>] [--body <json>] [--query <k=v,k=v>]", 'E_INVALID_PARAMS');
        }
        inputData.endpoint = positionals[0];
        if (values.method) inputData.method = String(values.method);
        if (values.body !== undefined) inputData.body = values.body;
        if (values.query !== undefined) inputData.queryParams = values.query;
        break;

      case 'record update':
        if (positionals.length < 2) {
          throw new ScriptSyncClientError('Usage: snu record update <table> <sys_id> <field> (--value <v> | --file <path> | stdin)', 'E_INVALID_PARAMS');
        }
        inputData.table = positionals[0];
        inputData.sys_id = positionals[1];

        // If 3rd positional is given (e.g. "short_description" or "short_description=foo")
        if (positionals[2]) {
          const rawFieldToken = positionals[2];
          if (rawFieldToken.includes('=') && values.value === undefined && values.file === undefined) {
            const eqIdx = rawFieldToken.indexOf('=');
            inputData.field = rawFieldToken.slice(0, eqIdx);
            inputData.content = rawFieldToken.slice(eqIdx + 1);
          } else {
            inputData.field = rawFieldToken;
          }
        }

        if (inputData.content === undefined) {
          inputData.content = await resolveContentInput({
            value: values.value as string | undefined,
            filePath: values.file as string | undefined,
          });
        }
        if (!inputData.field) {
          throw new ScriptSyncClientError('Missing field name to update', 'E_INVALID_PARAMS');
        }
        if (inputData.content === undefined) {
          throw new ScriptSyncClientError('Missing new field content: provide --value <v>, --file <path>, or pipe via stdin', 'E_INVALID_PARAMS');
        }
        break;

      case 'record delete':
        if (!positionals[0] || (!positionals[1] && !values.query)) {
          throw new ScriptSyncClientError(
            'Usage: snu record delete <table> <sys_id> [--confirm] [--dry-run], or snu record delete <table> --query <q> --limit <n> [--confirm] [--dry-run]',
            'E_INVALID_PARAMS'
          );
        }
        inputData.table = positionals[0];
        if (positionals[1]) inputData.sys_id = positionals[1];
        break;

      case 'run': {
        const positionalScript = positionals.length > 0 ? positionals.join(' ') : undefined;
        // A positional script containing a literal backslash-n never reaches the
        // instance as a newline — it is sent verbatim and fails to compile there,
        // with an error that points at the script rather than at the quoting.
        if (positionalScript && /\\[nrt]/.test(positionalScript)) {
          throw new ScriptSyncClientError(
            'The script contains literal \\n escape sequences, which ServiceNow receives verbatim and fails to compile. ' +
              'Pass multiline scripts with --file <path> or pipe them via stdin, which preserve real newlines.',
            'E_INVALID_PARAMS'
          );
        }
        inputData.script = await resolveContentInput({
          value: positionalScript,
          filePath: values.file as string | undefined,
        });
        if (!inputData.script) {
          throw new ScriptSyncClientError('Usage: snu run [script] [--file <path>] or pipe via stdin', 'E_INVALID_PARAMS');
        }
        break;
      }

      case 'browser form':
        if (values.fields) {
          inputData.fields = String(values.fields).split(',').map((f) => f.trim()).filter(Boolean);
        }
        break;

      case 'browser set':
        if (!positionals[0] || positionals[1] === undefined) {
          throw new ScriptSyncClientError('Usage: snu browser set <field> <value>', 'E_INVALID_PARAMS');
        }
        inputData.field = positionals[0];
        inputData.value = positionals.slice(1).join(' ');
        break;

      case 'browser action':
        if (!positionals[0]) {
          throw new ScriptSyncClientError('Usage: snu browser action <action>', 'E_INVALID_PARAMS');
        }
        inputData.uiAction = positionals[0];
        break;

      case 'browser nav':
        if (!positionals[0]) {
          throw new ScriptSyncClientError('Usage: snu browser nav <url>', 'E_INVALID_PARAMS');
        }
        inputData.url = positionals[0];
        break;

      case 'switch':
        if (!positionals[0] || !positionals[1]) {
          throw new ScriptSyncClientError('Usage: snu switch <updateset|application|domain> <sys_id>', 'E_INVALID_PARAMS');
        }
        inputData.switchType = positionals[0];
        inputData.value = positionals[1];
        break;

      case 'sdk deploy':
      case 'sdk pull':
        // Resolved against the terminal's folder; the bridge refuses a path
        // outside its workspace.
        if (positionals[0]) inputData.projectPath = path.resolve(process.cwd(), positionals[0]);
        break;

      case 'screenshot':
        if (values.url) inputData.url = values.url;
        if (values.tab) inputData.tabId = parseInt(String(values.tab), 10);
        if (!inputData.url && inputData.tabId === undefined) {
          // If neither provided, default to matching ServiceNow tab
          inputData.url = 'https://*.service-now.com/*';
        }
        break;
    }

    // Execute through Client
    const client = new ScriptSyncClient({ portFile, cwd: process.cwd() });
    let result: any;

    if (tool.agentCommand === 'get_context') {
      result = await client.getContext(inputData.instance);
    } else {
      const mapped = tool.mapInput(inputData);
      const resp = await client.execute(mapped, tool.timeoutMs);
      result = resp.result;
    }

    // Output Result
    if (isJsonMode) {
      outputJson(result);
    } else {
      process.stdout.write(formatHumanOutput(tool.agentCommand, result, tool.cliCommand));
    }
    await printUpdateNotice(updateNotice);
  } catch (err: any) {
    outputError(err, isJsonMode);
    // Let pending output and HTTP handles drain. Forced exit can truncate
    // piped errors and trigger a libuv shutdown assertion on Windows (#168).
    process.exitCode = 1;
  }
}
