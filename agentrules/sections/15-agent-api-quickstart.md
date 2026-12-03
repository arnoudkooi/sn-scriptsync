## Agent API — Quickstart

Start each session with **`snu discover --json`** (MCP: **`snu_discover`**).
One read-only call shows installed commands, instance/session status, license/CDP
availability, and each command's permission requirements and next steps.
Inspect one command with `snu discover --command <name> --json` for its parameter
schema, or filter with `--category`. The catalog comes from the command registry.
If an older host returns `E_UNKNOWN_COMMAND`, use `snu context --json` and `negotiate`.

AI assistants drive the extension through the local Agent API. Use discovery first,
then load the relevant skill only when the task needs its workflow details. The
`snu-agent-api` skill contains the full transport and error reference.

> **A browser helper tab is required.** Every command that touches ServiceNow round-trips
> through the SN Utils helper tab over WebSocket. In the signed-in ServiceNow tab,
> open the SN Utils slash-command box, type `/token`, and press Enter. This is a
> browser command, not a terminal command. The small ScriptSync save icon beside
> a script field also connects and opens that field in the editor; it is separate
> from the form's Save/Update button. Keep the helper tab open.

### Connect (do this every session — never cache port/token)

The server prefers the **fixed port 1977** and publishes its actual port + auth token to two
port files: `~/.sn-scriptsync/agent-port.json` (well-known, works from any directory —
written only when the connected browser has an active SN Utils Pro/Trial/Enterprise license)
and `<workspace>/.vscode/sn-agent-port.json` (always written; workspace agent workflows are
free). Files can be stale (leftover from a crash), so validate live every session:

1. Read `port`, `token`, `pid` from `~/.sn-scriptsync/agent-port.json` (fall back to
   `.vscode/sn-agent-port.json` for older versions). Expect `port` to be 1977 unless it was
   taken and the server fell back to an ephemeral one.
2. `GET http://127.0.0.1:<port>/api/health` — trust the endpoint **only if** it returns HTTP 200,
   `health.pid` matches the file's `pid`, and `health.apiVersion` is one you support.
3. Send `{"command":"get_discovery"}` to the authenticated `POST /api` endpoint.
   Pass `instance` when working with a specific instance. For one command's schema,
   add `"params":{"command":"take_screenshot"}`. Older hosts advertise their
   commands in `health.commands[]`; use `negotiate` and `get_capabilities` there.
4. If any check fails, the HTTP server isn't usable — fall back to the file transport (see the
   `snu-agent-api` skill).

The running server also serves its own docs (no auth): `GET /api/instructions` (this guide,
always matching the installed version), `GET /api/skills` (index), and `GET /api/skills/<name>`
(full skill) — useful when you have the endpoint but not the workspace files.

### Send a command

```bash
curl -s -X POST http://127.0.0.1:$PORT/api \
  -H "Content-Type: application/json" \
  -H "X-Agent-Token: $TOKEN" \
  -d '{ "command": "get_discovery", "instance": "dev12345" }'
```

Errors return `{ "status": "error", "code": "E_...", "error": "..." }`. The most common ones:
`E_BROWSER_DISCONNECTED` (open a helper tab), `E_DISABLED` (feature gated in settings),
`E_CONFIRM_REQUIRED` (destructive command needs `confirm:true`), `E_SCREENSHOT_PERMISSION`
(click the SN Utils icon on the tab once, then retry), `E_REVIEW_PENDING` (command is waiting for
human approval — **tell the user to approve it in the SN Utils ScriptSync helper tab in their
browser** (the tab plays a sound and shows a Review Queue badge), then collect the outcome with
`get_review_result` and the returned `reviewId`). Full table is in the `snu-agent-api` skill.
