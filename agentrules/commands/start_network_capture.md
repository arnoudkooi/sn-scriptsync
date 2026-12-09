### `start_network_capture` ⚡ (Remote - Async · Pro)
Start recording network traffic on the connected ServiceNow tab through the Chrome debugger (CDP). Captures request method/URL/headers, **timing per request** and, by default, **response bodies**: things content scripts can't see. Pair every call with `stop_network_capture`, which returns the log and detaches the debugger.

**For performance work pass `metadataOnly: true`.** The capture then holds timing, sizes and addresses only: no response bodies, no submitted data, only allowlisted headers, and credential-like query values masked. Use it on production instances and whenever you do not need the content of a response.

> Attaching the debugger shows Chrome's unavoidable yellow "SN Utils started debugging this browser" banner until you stop. Requires SN Utils **Pro** (and a build that ships the debugger adapter).

**Request:**
```json
{
  "id": "snc_1",
  "command": "start_network_capture",
  "params": { "urlFilter": "/api/now", "includeBodies": true }
}
```

Performance capture of a whole page load:
```json
{ "id": "snc_1", "command": "start_network_capture", "params": { "tabId": 42, "metadataOnly": true } }
```

**Parameters:**
- `urlFilter` (optional): Only record requests whose URL contains this substring (e.g. `/api/now`).
- `metadataOnly` (optional, default `false`): Performance mode. Never captures bodies or submitted data (`hasPostData: true` marks a request that sent some), keeps only safe headers, masks credential-like query values (`sysparm_ck=[redacted]`) and raises the default `maxEntries` to 1000. Cannot be combined with `includeBodies: true` or `headers: "all"`.
- `headers` (optional): `"all"` (default), `"safe"` or `"none"`. `"safe"` keeps only headers that describe caching, compression and timing (`cache-control`, `content-type`, `content-encoding`, `content-length`, `etag`, `server-timing`, `x-transaction-id` and similar) and drops everything else, including `Cookie`, `Set-Cookie`, `Authorization` and `X-UserToken`. `"none"` leaves both header maps out. Works with bodies kept.
- `includeBodies` (optional, default `true`): Capture response bodies (capped per body; binary types like images/fonts/media are skipped).
- `includeTypes` (optional): Array of CDP resource types whose bodies to keep (e.g. `["XHR","Fetch","Document"]`). Overrides the default skip-list.
- `maxEntries` (optional, default 250, or 1000 with `metadataOnly`; at most 5000): Max requests to retain. What does not fit is counted in `dropped` on stop.
- `maxBodyBytes` (optional, default ~200000): Max decoded characters kept per body before truncation.
- `url` (optional): URL pattern to find the tab (default `https://*.service-now.com/*`).
- `tabId` (optional): Target a specific browser tab.

**Response (success):**
```json
{ "status": "success", "result": { "capturing": true, "urlFilter": null, "includeBodies": false, "headers": "safe", "metadataOnly": true, "maxEntries": 1000, "tabId": 42 } }
```

`headers` and `metadataOnly` state what the helper applied. A helper that cannot apply a requested restriction is refused with `E_UNSUPPORTED_HELPER` and nothing is captured.

**Error codes:** `E_PRO_REQUIRED`, `E_CDP_UNAVAILABLE` (build without the debugger adapter), `E_UNSUPPORTED_HELPER` (`metadataOnly` / `headers` need a newer SN Utils Debug edition: update it and reopen the helper tab), `E_INVALID_PARAMS`, `E_DEBUGGER_BUSY` (DevTools/another debugger attached to that tab), `E_NO_TAB`, `E_BROWSER_DISCONNECTED`, `E_TIMEOUT`.

**Tip:** Start the capture, then drive the page (`navigate` / `run_ui_action` / `click_element`), then `stop_network_capture` to read what fired.
