### `start_lifecycle_capture` ⚡ (Remote - Async · Pro)
Start recording the frame and page lifecycle of the connected ServiceNow tab through the Chrome debugger (CDP): when each frame navigates and reaches `DOMContentLoaded`, `load`, network idle and first paint, plus how much main-thread work the tab does meanwhile. Start it, drive the page, then call `stop_lifecycle_capture` to read the result. Addresses and times only; no page content.

> Shows Chrome's yellow debugger banner until stopped. Requires SN Utils **Pro** and the Debug edition.

**Request:**
```json
{ "id": "slc_1", "command": "start_lifecycle_capture", "params": { "tabId": 42 } }
```

**Parameters:**
- `maxEvents` (optional, default 2000, at most 10000): Max events to retain. What does not fit is counted in `dropped` on stop.
- `url` (optional): URL pattern to find the tab (default `https://*.service-now.com/*`).
- `tabId` (optional): Target a specific browser tab.

**Response (success):**
```json
{ "status": "success", "result": { "capturing": true, "startTimeMs": 1063683840.4, "maxEvents": 2000, "tabId": 42 } }
```

`startTimeMs` is on the browser's own clock, the same clock network capture entries use.

**Error codes:** `E_PRO_REQUIRED`, `E_CDP_UNAVAILABLE`, `E_UNSUPPORTED_HELPER` (the helper is older than this command: update the SN Utils Debug edition and reopen the helper tab), `E_INVALID_PARAMS`, `E_DEBUGGER_BUSY`, `E_NO_TAB`, `E_BROWSER_DISCONNECTED`, `E_TIMEOUT`.

**Tip:** Start it together with `start_network_capture` (`metadataOnly: true`) on the same `tabId`, then `navigate` in that tab. Both results share a clock and frame ids, so you can place each request between the milestones of its frame.
