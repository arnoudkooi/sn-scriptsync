### `get_discovery`

Start each session here. One read-only call returns the installed command catalog,
instance roster, selected instance and authentication check, license/CDP status,
permission gates, and each command's availability with the next action when blocked.
It works without a helper tab and does not change permissions or execute a command
being inspected.

```json
{ "command": "get_discovery", "instance": "dev12345" }
```

The default response is a compact index. Inspect one command for its raw Agent API
parameter schema, example and notes; optionally provide the intended parameters to
calculate parameter-dependent permissions:

```json
{
  "command": "get_discovery",
  "instance": "dev12345",
  "params": {
    "command": "rest_request",
    "params": { "endpoint": "/api/now/table/incident", "method": "PATCH" }
  }
}
```

Use `category` to filter or `includeSchemas:true` to request every schema. `paramsSchema`
describes the inspected command's `params` object. `instance` belongs on the outer request.
`available` is a snapshot, not an execution guarantee: ACLs, field validation and per-tab
screenshot permission are checked during execution. `conditional` means permissions
vary by parameters; `unknown` means a probe could not confirm availability.

CLI: `snu discover --json`, `snu discover --command take_screenshot --json`.
MCP: `snu_discover`. Older hosts return `E_UNKNOWN_COMMAND`; use `snu context --json`
and `negotiate` with those hosts.
