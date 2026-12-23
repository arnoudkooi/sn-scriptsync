# SN Utils Bridge (`@snutils/snu`)

Unified CLI and Model Context Protocol (MCP) server for ServiceNow development, powered by **SN Utils** and **ScriptSync**.

---

## Features

- **Zero Manual Credentials:** Connects to your live browser session via SN Utils, automatically inheriting authenticated SSO/MFA sessions, cookies, update set, and application scope.
- **Dual Mode (CLI + MCP):** Use it as a terminal command tool (`snu query`, `snu search`, `snu schema`) or as a local stdio MCP server (`snu --mcp`) in any compatible AI client.
- **Works Attached & Standalone:** Operates seamlessly when VS Code is open (Attached Mode), or completely standalone without VS Code (Standalone Mode with a shared background bridge and auto-handover).
- **26 Typed Tools:** Code search, schema inspection, record queries and writes, attachments, workspace pulls, NOW SDK deployment, background scripts, live form automation, negotiation, and review results.

---

## 1. Installation & Quickstart

### Requirements

- Node.js 20 or newer.
- Attached mode requires ScriptSync 4.8.0 or newer.
- Run `snu negotiate` to check the connected host's command list and versions. For the complete 0.4 command set and attachment path checks, use ScriptSync 4.9.16 or newer, or a standalone 0.4 bridge.
- A connected SN Utils helper tab is required for ServiceNow operations. In standalone mode, start the bridge first and then run `/token` on the ServiceNow instance you want to use. The live session remains in memory only and is cleared when the helper disconnects.

### Using `npx` (No Installation Needed)
```bash
# Run a quick query
npx @snutils/snu query incident "active=true" --limit 5

# Inspect table schema
npx @snutils/snu schema sys_user

# Fast code search across script includes
npx @snutils/snu search "GlideRecord"
```

### Global Install
```bash
npm install -g @snutils/snu

# Standalone: start the bridge in the background, then run /token in ServiceNow
snu serve --detach

# In another terminal, run 'snu' anywhere
snu discover --json
snu discover --command take_screenshot --json
snu context
snu query sys_script_include "active=true"
snu run "gs.print('Hello from ' + gs.getUserName());"
```

---

## 2. Use as an MCP Server

`@snutils/snu` exposes the same ServiceNow capabilities as 26 MCP tools. The MCP client starts `snu --mcp` as a local stdio process; no remote MCP endpoint or API key is required.

### Configure your MCP client

The fastest path is the built-in installer. It detects Claude Code, Cursor, Claude Desktop, and Windsurf, and writes the entry below into each one's configuration (merge-only and idempotent; existing config keys are never touched):

```bash
npx -y @snutils/snu@latest setup
```

Useful variants: `snu setup --print` shows copy-paste blocks for every dialect without writing anything, `snu setup --client cursor` targets one client, `--project` writes project-scoped config (Cursor, VS Code, Claude Code), and `--client vscode` writes a workspace `.vscode/mcp.json`. The config is static and secret-free (discovery of the bridge port and auth token happens at call time), so project-scoped files are safe to commit and share with a team.

To configure a client manually instead, add this server to its MCP configuration. Depending on the client, this may be an `mcp.json`, `claude_desktop_config.json`, project setting, or an **Add MCP server** screen.

Using `npx` is the easiest option because it does not require a global installation:

```json
{
  "mcpServers": {
    "sn-utils": {
      "command": "npx",
      "args": ["--yes", "--prefer-online", "@snutils/snu@latest", "--mcp"]
    }
  }
}
```

If the package is installed globally, use the shorter command:

```json
{
  "mcpServers": {
    "sn-utils": {
      "command": "snu",
      "args": ["--mcp"]
    }
  }
}
```

Restart or refresh the MCP client after changing its configuration. The server should appear as `sn-utils` with 26 tools. `@latest` with `--prefer-online` checks npm for a newer release each time the MCP process starts; a running MCP process is never replaced underneath an active session.

### Connect a ServiceNow instance

1. Start or enable the `sn-utils` server in your MCP client.
2. Open the ServiceNow instance in a browser where you are already signed in.
3. Run `/token` from the SN Utils slash command box. This opens the ScriptSync and AI Agent Helper tab.
4. Keep the helper tab open while the agent is working.
5. Ask the agent to call `snu_discover` before doing other work. It reports live commands, the selected instance and session check, license/CDP status, and command-specific permissions with next steps. Pass `command` for its parameter schema or `category` to filter. On an older host returning `E_UNKNOWN_COMMAND`, use `snu_get_context` and `snu_negotiate`.

You normally do **not** need to run `snu serve` separately. `snu --mcp` first looks for the ScriptSync bridge supplied by VS Code or an existing standalone bridge, and attaches to it; a bridge that answers its health endpoint is never replaced. If nothing answers, on macOS and Linux it starts a standalone bridge as a **separate background process** (the same as `snu serve --detach`) and attaches to that. On Windows it starts the bridge inside the MCP process by default for now; see below.

Several Claude or other MCP sessions normally produce several `snu --mcp` processes, all sharing that one bridge. With a background bridge, closing the session that started it does not stop it or change its token, so the other sessions stay connected. If two sessions start at the same moment, only one bridge binds the helper port; the other session attaches to it. The background bridge keeps running until `snu stop`, and serves files relative to the working directory of the session that started it. Its output goes to `~/.sn-scriptsync/snu-bridge.log`.

`SNU_MCP_BRIDGE` in the MCP server's environment overrides the platform default:

- `SNU_MCP_BRIDGE=inprocess` keeps the bridge inside the MCP process, where it stops with that session. This is the Windows default.
- `SNU_MCP_BRIDGE=detached` starts the background bridge. Use it to opt in on Windows.

With an in-process bridge, closing the session that owns it stops the bridge for every session; the others recover only once a new bridge exists (for example after `snu serve --detach`, or when the next `snu --mcp` starts). `snu serve --detach` works on every platform. `snu --mcp` also falls back to an in-process bridge when the background process cannot be started.

When a bridge is replaced, connected clients rediscover its port and token after an `X-Agent-Token` rejection or connection failure. A token rejection or refused connection is retried once. Other network failures clear cached discovery for the next call without replaying the command, because a write may already have run. Recovery diagnostics go to stderr without including tokens. This reconnects clients to an available bridge; it does not start a replacement bridge or restore the browser session.

The `/token` connection must be made after a bridge is running. If the MCP client or standalone bridge is restarted, run `/token` again. Session credentials remain in memory and are cleared when the helper disconnects.

### Try it from your agent

Example prompts:

```text
Use snu_discover and summarize the connected ServiceNow instance and permission gates.

Inspect the incident table schema, then query five active priority 1 incidents.

Find active Script Includes containing "GlideRecordSecure" and summarize what they do.

Read the current incident form and explain which fields are populated. Do not change anything.
```

When more than one instance is connected, tell the agent which instance to use or pass the optional `instance` argument to a tool.

### Available MCP tools

| Category | Tools | Purpose |
| --- | --- | --- |
| Connection | `snu_discover`, `snu_get_context`, `snu_auth_status`, `snu_negotiate` | Inspect connection and permissions, check the session, and report supported commands and versions. |
| Schema and search | `snu_get_schema`, `snu_code_search` | Inspect table metadata and search server-side code. Code Search requires SN Utils Pro. |
| Record reads | `snu_query_records`, `snu_get_record` | Query tables or fetch a record by `sys_id`. `snu_query_records` checks every field path against the table first and fails with `E_INVALID_QUERY` instead of returning unfiltered rows; `validate: false` skips the check. |
| Record writes | `snu_create_record`, `snu_create_artifact`, `snu_update_record`, `snu_update_record_batch`, `snu_delete_record`, `snu_upload_attachment`, `snu_download_attachment`, `snu_delete_attachment` | Create records, update one or several fields on one record, delete, attach a file, or save an attachment to a workspace file (path, size and checksum only, never the contents) or delete it. |
| Workspace pulls | `snu_pull_records`, `snu_pull_scope` | Pull code fields from selected records or an application scope into local files. |
| Reviews | `snu_get_review_result` | Collect the outcome of a write awaiting approval or still running. |
| NOW SDK | `snu_sdk_deploy`, `snu_sdk_pull` | Build and install a Fluent app, or pull instance changes into its local project. |
| Escape hatch | `snu_rest_request` | Call any ServiceNow REST endpoint through the authenticated browser session. |
| Server execution | `snu_run_background_script` | Run server-side JavaScript and return its captured output. |
| Browser and forms | `snu_get_form_state`, `snu_set_form_field`, `snu_run_ui_action`, `snu_navigate`, `snu_take_screenshot` | Inspect and operate the connected ServiceNow browser tab. |
| Session context | `snu_switch_context` | Switch the current update set, application scope or domain by `sys_id` through the picker API, without driving a form. |

**Choosing a write tool.** `snu_create_record` inserts a plain data row (incident, task, `sys_user`, CMDB CI) and returns the inserted record. `snu_create_artifact` is for scriptable artifacts (Script Include, Business Rule, widget); the VS Code host also tracks the artifact locally, while standalone mode returns the inserted record. Both sit on the same Create Artifacts permission, which is on by default. Pass `scope` when the target application is known, or `global` explicitly. Omitting scope uses the session's current application; check the returned record's `sys_scope`.

For artifact creation and batch field updates, MCP accepts a `fields` object or `fieldsFile`, a JSON object file inside the MCP process's working directory. These are alternatives. The CLI accepts `--fields`, `--file`, or piped JSON. File input preserves real newlines in script values.

The MCP server also publishes routing instructions that most clients surface to the agent, so an agent that only ever sees the tool list still knows which tool creates a record.

### Permissions and human review

The helper tab applies permissions per ServiceNow instance:

- **Off** blocks that class of operation.
- **Approve** sends high-risk operations to the helper's Review Queue for one-time approval.
- **Auto** allows that operation without a review prompt.

In 0.4, standalone review requests return `E_REVIEW_PENDING` immediately, matching the editor host. Poll with `snu review result <reviewId>` or `snu_get_review_result`; an approval changes the state to running before the final outcome arrives. Do not repeat the original write. Results remain available for 10 minutes after completion. Restarting the bridge clears them, so check the instance before retrying an unknown or expired review. MCP reports pending reviews as structured pending results; CLI JSON retains the error code and review ID on stderr with exit status 1. Direct HTTP callers can pass `params.awaitReview: true` to retain the previous blocking behavior.

An actual Reject decision returns `E_USER_REJECTED`. If the user approves but
ServiceNow then refuses or fails the operation, the result is
`E_COMMAND_FAILED` with the remote status and response details; approval and
execution outcome are deliberately reported as separate facts.

Standalone mode also checks host permissions. Background Scripts, record deletion and REST writes are disabled by default. Artifact creation is enabled by default. Both the host and the instance must allow an operation.

**Screenshots work automatically with SN Utils Debug** and an active Pro, Trial or Enterprise license. If the tab has no capture grant, `snu screenshot` can use the debugger when the instance allows automatic capture. No CLI setup or restart is needed. An explicit host opt-out still applies. If you see `E_SCREENSHOT_PERMISSION`, click the SN Utils icon on the target tab and retry.

`snu context` shows these sources separately. **Host** is the standalone daemon/MCP process policy, **Instance** is the setting published by the helper tab for the selected ServiceNow origin, and **Effective** is the combined result. In attached VS Code mode the host column is blank because the current helper's per-instance setting is authoritative; older helpers fall back to VS Code settings.

For an MCP process, host gates can be enabled through environment variables in clients that support an `env` block. Only enable the capabilities you intend to give the agent:

```json
{
  "mcpServers": {
    "sn-utils": {
      "command": "npx",
      "args": ["--yes", "--prefer-online", "@snutils/snu@latest", "--mcp"],
      "env": {
        "SNU_ALLOW_BACKGROUND_SCRIPTS": "1"
      }
    }
  }
}
```

The easier way is the CLI, which writes the same setting to `~/.sn-scriptsync/settings.json`:

```bash
snu permissions                          # show every gate, its value and where it comes from
snu permissions set createArtifacts off  # then run snu restart
```

Gates are `createArtifacts`, `updateRecords`, `deleteRecords`, `backgroundScripts`, `restRequest` and `browserDebugger`. The matching environment variables (`SNU_ALLOW_CREATE_ARTIFACTS`, `SNU_ALLOW_UPDATE_RECORDS`, `SNU_ALLOW_DELETE_RECORDS`, `SNU_ALLOW_BACKGROUND_SCRIPTS`, `SNU_ALLOW_REST_REQUEST`, `SNU_ALLOW_BROWSER_DEBUGGER`) override the file; a bridge started by an MCP client reads that client's `env` block. There is deliberately no MCP tool for this: an agent asks, the user decides.

Interactive CLI commands check for a newer release at most once every 24 hours and print an update hint when one is available. MCP, JSON output, CI, and npm offline mode never perform this check. Set `SNU_DISABLE_UPDATE_CHECK=1` to opt out explicitly.

### MCP troubleshooting

If `snu doctor` works in your normal terminal but fails inside an AI agent,
check that agent's local network permissions. The CLI needs access to
`127.0.0.1:1977` (or the bridge's configured HTTP port), including for discovery.
`E_BRIDGE_ACCESS_DENIED` means the operating system or sandbox rejected that
connection with `EPERM` or `EACCES`; it does not mean the bridge stopped.
Allow the localhost connection through the agent's permission controls and retry
`snu discover --json`. Restarting ScriptSync, running `/token`, or changing SNU's
instance permissions does not lift a restriction imposed by the calling environment.

For Codex, use its permissions control or a custom permission profile that permits
the local bridge. See the [Codex permissions documentation](https://learn.chatgpt.com/docs/permissions#local-and-private-networks).

- **`Missing instance URL or authentication token`:** make sure the MCP server is running, then run `/token` again from the intended ServiceNow instance.
- **`E_BROWSER_DISCONNECTED`:** reopen the helper with `/token` and leave that tab open.
- **An operation is disabled:** check both the host setting and the matching per-instance permission in the helper's Agent Access tab.
- **The MCP server is not listed:** refresh or restart the MCP client after editing its configuration. With a global install, verify that the client can resolve `snu`; otherwise use the `npx` configuration.
- **Multiple instances are connected:** pass the tool's `instance` argument or name the target instance in the prompt.

---

## 3. CLI Command Reference

### Context, Standalone Daemon & Code Search
```bash
# Show active connection, helper tab, and instance roster
snu context

# Report client, bridge and helper versions, plus supported bridge commands
snu negotiate

# Start a persistent standalone bridge daemon (foreground; Ctrl+C stops it)
snu serve

# Or start it in the background and return; it outlives the terminal
snu serve --detach

# Inspect, gracefully restart, or stop the active bridge
snu status
snu restart
snu stop

# Check for a newer global CLI, then install it explicitly
snu update --check
snu update

# GraphQL field-index code search across script tables (Pro)
snu search "OAuthUtil" --tables sys_script_include,sys_ui_action --limit 20

# Table, match count and record names only: a fraction of the full output
snu search "OAuthUtil" --compact --json

# Pull every scriptable artifact of one application to local files
snu pull-scope x_acme_app
```

Search with `--compact` first and read the records you need afterwards: full results for a common term include every matching line and run to hundreds of kilobytes. Inline scripts in flows are not searched, because Flow Designer stores a flow's action inputs compressed; script steps in custom actions are searched.

`snu pull-scope` reports an `outcome`: `complete`, `partial` (files written, but tables were skipped, unverified or truncated; `note` and `warnings` say which) or `empty` (nothing with script fields in the scope, established from a complete record list). When no table could be pulled because the instance dictionary or the scope's record list could not be read completely, it fails with `E_DISCOVERY_FAILED` and exit status 1, and the error details carry the full report. Known tables fall back to the field definitions bundled with the package.

Start the bridge from its own folder rather than inside a code repository: pulled instance scripts are written to the folder the bridge runs in. When that folder is a git repository without instance folders, `snu serve` and `snu --mcp` warn at start, and `snu context` (`snu_get_context`) lists the warning under `warnings`, also for a bridge another session started.

`snu serve` is idempotent: if a healthy bridge already owns the ports, it reports that process instead of failing with `EADDRINUSE`. `snu serve --detach` (and `snu restart --detach`) start the bridge as a detached process with no console window on Windows, wait until it answers its health endpoint, print its PID and log file (`~/.sn-scriptsync/snu-bridge.log`), and return. Use `snu status` to inspect it and `snu stop` to stop it. `snu stop` and `snu restart` also support editor-hosted bridges in VS Code and Cursor: they send authenticated `yield` or `restart` commands so the editor releases or restarts its bridge without closing the editor. The CLI never sends process termination signals to an editor host.

If neither the current workspace nor the global descriptor locates the bridge, `snu` probes the HTTP health endpoint on port 1977 (or the lifecycle command's `--port`). An editor-hosted bridge can identify its workspace there; `snu` uses that workspace's descriptor only when its port and PID match the live bridge. An explicit `--port-file` always takes precedence. If the descriptor is missing or invalid, stop the bridge from that editor's sn-scriptsync status bar.

`snu update` checks npm and updates a global installation with `npm install --global @snutils/snu@latest`. Use `snu update --check` for a read-only check. When running through `npx`, restart the MCP or CLI process with `@snutils/snu@latest` instead; there is no global installation to replace.

### Query & Schema
```bash
# Columns including inherited ones: type, reference target, mandatory, read-only, max length
snu schema incident

# Also list the values and labels of choice fields
snu schema incident --choices --json

# Query records with encoded queries and field projections
snu query incident "priority=1^active=true" --fields number,short_description,sys_created_on --limit 10

# Output strict JSON for terminal scripting or piping into jq
snu query incident --json | jq '.records[].number'

# References as sys_ids instead of link objects (smaller output)
snu query sys_security_acl "active=true" --fields name,sys_scope --no-links --json
```

In `snu schema`, `?` means the instance did not report that value (unknown), never "No". In `--json` output a missing key means the same. `exampleValue` is a generated sample from the REST API documentation, the same on every instance, not record data.

Without `--fields` a query returns `sys_id`, `number`, `short_description` and `sys_created_on`; without `--limit` it returns 10 records. The result reports what it left out: `more` is true when further records match, `total` holds the instance's count when it reported one, and `note` says the same in words.

With `-j` / `--json`, successful results are written as JSON to stdout with exit status 0. Command errors are written as JSON to stderr with exit status 1. Callers should capture both streams and check the exit status; a pipeline that reads only stdout will not receive error JSON.

### Record Operations
```bash
# Fetch record by sys_id
snu record get incident <sys_id>

# Create a data row (field=value pairs, or --fields with a JSON payload)
snu record create incident "short_description=Printer on 3rd floor is down" urgency=2
snu record create sys_user --fields '{"user_name":"jdoe","first_name":"Jane","last_name":"Doe"}'

# Update record field (direct value, from file, or piped via stdin)
snu record update incident <sys_id> short_description --value "Database latency resolved"
snu record update sys_script_include <sys_id> script --file ./my_script.js
cat ./script.js | snu record update sys_script_include <sys_id> script

# Update several fields on ONE record in one PATCH with returned field values
snu record update-batch sp_widget <sys_id> --file ./widget-fields.json
snu record update-batch incident <sys_id> --fields '{"priority":"2","short_description":"Resolved"}'

# Create a scriptable artifact (Script Include, Business Rule, etc.)
snu artifact create sys_script_include MyNewHelper --fields '{"script":"var MyNewHelper = Class.create();"}'
snu artifact create sys_script_include MyNewHelper --file ./fields.json --scope x_acme_app

# Attach a file inside the bridge's workspace (MIME type inferred from extension)
snu attachment upload incident <sys_id> --file ./report.pdf

# Save an attachment (up to 50 MB) to a workspace file; the result carries only path, size, type and checksum
snu attachment download <attachment_sys_id> --out ./downloads/report.pdf --overwrite

# Delete an attachment (--confirm required, or --dry-run to inspect; needs the Delete records permission)
snu attachment delete <attachment_sys_id> --dry-run
snu attachment delete <attachment_sys_id> --confirm

# Collect a reviewed command's outcome; --wait 0 checks immediately (default: 30s)
snu review result <reviewId> --wait 0

# Delete record (--confirm required for safety, or --dry-run to inspect)
snu record delete incident <sys_id> --dry-run
snu record delete incident <sys_id> --confirm
snu record delete incident --query "active=false^sys_created_on<javascript:gs.daysAgo(365)" --dry-run
snu record delete incident --query "active=false^sys_created_on<javascript:gs.daysAgo(365)" --limit 50 --confirm
```

Attachments accept a workspace file or, through MCP/HTTP, base64 `imageData` plus `fileName`. CLI paths are resolved from your current directory; MCP relative `filePath` is resolved under the selected instance folder. Absolute paths must stay inside the bridge workspace. Both hosts reject symbolic links and paths outside that workspace. `update_record_batch` changes fields on a single record; it does not perform a bulk update across records. It strips read-only `sys_scope` and warns when a supplied non-empty field comes back empty.

Saving a local file does not save it to ServiceNow. Use `snu record update ... --file ...` to write its content, then verify the saved field on the same instance. The standalone `update_record` handler now performs a separate GET after PATCH and returns `verified: true` with the matching `persisted` value. A mismatch, unreadable field or failed read returns `E_VERIFY_FAILED` (HTTP 422) with `details.writeAcknowledged: true` and `verified: false`: inspect the saved state before retrying, since the write may already have taken effect. Journal fields such as `work_notes` require checking the new journal entry instead of comparing the parent record field.

A successful `verified: true` response with matching `persisted` content already confirms the save; **do not make another read just to verify it again**. Only for older bridges or saves without that confirmation, use `snu record get <table> <sys_id> --fields <field> --instance <instance> --json` and compare the content yourself. A successful send or increased `sys_mod_count` is not enough. If review is pending, approve it in the named UI and collect the outcome before verifying; an agent must not bypass review through another route.

### Generic REST Calls
```bash
# Any endpoint the typed commands do not cover, through the browser session
snu rest /api/now/table/incident --query "sysparm_limit=1,sysparm_query=active=true"
snu rest /api/now/attachment/<sys_id>/file --method GET
snu rest /api/now/table/incident --method POST --body '{"short_description":"Created from the CLI"}'
```

`GET` is always allowed. `POST`/`PUT`/`PATCH` need the REST Request gate and `DELETE` needs the Delete Records gate; `snu context` shows both the host and per-instance state.

### Background Scripts
```bash
# Run server-side JavaScript on the instance
snu run "gs.print('User: ' + gs.getUserName());"
snu run --file ./fix_script.js
```

### Browser & Live Form Automation
```bash
# Read live form fields from active ServiceNow browser tab
snu browser form

# Set form field via g_form (triggers client scripts / policies)
snu browser set short_description "Network disruption"

# Trigger a UI action on the active form
snu browser action sysverb_update

# Navigate active browser tab to a URL
snu browser nav "https://myinstance.service-now.com/incident.do?sys_id=-1"

# Capture viewport screenshot of ServiceNow tab (saved to screenshots/)
snu screenshot
```

---

## 4. How It Works & Handover Protocol

- **Attached Mode (VS Code Open):** `snu` connects to the local **ScriptSync Agent HTTP API** on `127.0.0.1:1977` (with token discovery via `.vscode/sn-agent-port.json` or `~/.sn-scriptsync/agent-port.json`), which relays commands over a local WebSocket to the **SN Utils browser extension**.
- **Standalone Mode (VS Code Closed):** `snu serve` (or `snu --mcp`) hosts the WebSocket server on `127.0.0.1:1978` and HTTP API on `127.0.0.1:1977`. `--port <p>` moves the HTTP API. `--ws <p>` moves the WebSocket server, but the SN Utils helper tab in the browser only connects on 1978, so a bridge on another WebSocket port is not reachable from the browser.
- **Safe Handover:** When VS Code launches while a standalone bridge is active, VS Code sends an automated `yield` signal to acquire the WebSocket and HTTP ports cleanly without port collisions.

Session credentials stay on your machine. The standalone bridge keeps the `/token` session in memory only, clears it when the helper disconnects, and never writes it to disk or sends it over the internet.

### Usage data

The SN Utils extension counts which commands ran and how they ended. What is recorded per command: its name (such as `query_records`), the outcome category (success, error, cancelled, blocked or dry run) and, for multi-record writes and deletes, how many rows succeeded or failed. Never tables, queries, field values, record ids, scripts or instance names.

You control this in SN Utils under **Settings > Usage Data**:

- **Collect & Share** (default): counts are kept in the browser and shared with SN Utils when a signed-in SN Utils license is active; otherwise they stay in your browser.
- **Collect Only**: counts stay in your browser.
- **Off**: nothing is counted; the bridge sends no usage events.

`snu doctor` and `snu context` show the current setting as `collection` and `sharing preference` (on, off or unknown). Unknown means the helper tab is not connected or is an older version that does not report it. A change in the extension reaches a running bridge at once, without reconnecting.

---

## Development checks

From the repository root, run `npm test` for the editor host, `npm run build --prefix packages/snu && npm test --prefix packages/snu` for the CLI/standalone package, and `npm run test:bridge-parity` to compare both hosts' helper requests, results and permission policies. The parity checks cover batch updates, binary attachments and the #164 search request contract.

The Linux process-lifetime check in `scripts/test-snu-linux-lifetime.sh` runs in a disposable Docker container. It starts two MCP sessions, terminates the first session's whole process group, verifies the same bridge still answers `snu negotiate`, then checks `snu stop` and descriptor cleanup. Run it from the repository root after building the package:

```bash
npm run build --prefix packages/snu
tar -cf - -C "$PWD/packages/snu" package.json package-lock.json bin dist \
  -C "$PWD/scripts" test-snu-linux-lifetime.sh | \
  docker run --rm --init -i node:20 bash -euc \
  'mkdir /app; tar -xf - -C /app; cd /app; npm ci --ignore-scripts --no-audit --no-fund; bash ./test-snu-linux-lifetime.sh /app'
```

The command streams a copy of the built package into the container without mounting the checkout. Dependencies and discovery files stay inside the container; no host ports are published. These checks exercise local bridge lifecycle, not browser-backed ServiceNow commands. Windows keeps the in-process default until its session-lifetime behavior has been tested through an MCP host on Windows.

## License

Copyright © 2020–2026 SN Utils B.V. All rights reserved. Use of this package is governed by the [SN Utils Service Terms](https://snutils.com/legal/service-terms).
