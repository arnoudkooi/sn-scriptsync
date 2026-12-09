### `get_load_timing` ⚡ (Remote - Async · Pro)
Read what each frame of the connected ServiceNow tab recorded about its own load, through the Chrome debugger (CDP): navigation timing, first paint, long tasks, and the ServiceNow load marks of a classic page (parse, css, script, database context). It reads what the page already holds, so it works **after** the page has loaded, without a capture having been running. Numbers and a few fixed words only; no page text.

> Briefly attaches the Chrome debugger (banner flashes, then detaches). Requires SN Utils **Pro** and the Debug edition. It runs a fixed, read-only script in each frame; you cannot pass a script of your own.

**Request:**
```json
{ "id": "glt_1", "command": "get_load_timing", "params": { "tabId": 42 } }
```

**Parameters:**
- `url` (optional): URL pattern to find the tab (default `https://*.service-now.com/*`).
- `tabId` (optional): Target a specific browser tab.

**Response (success):**
```json
{
  "status": "success",
  "result": {
    "count": 2,
    "tabId": 42,
    "frames": [
      {
        "frameId": "58D5…", "parentFrameId": null, "url": "https://acme.service-now.com/now/nav/ui/classic/params/target/incident.do", "name": "", "isMain": true, "reachable": true,
        "readyState": "complete", "timeOriginMs": 1796834738617, "nowMs": 8459.2,
        "navigation": { "type": "navigate", "protocol": "h2", "redirectCount": 0, "dnsMs": 0, "connectMs": 0, "waitMs": 180.3, "downloadMs": 12.1, "responseEndMs": 195.9, "domInteractiveMs": 640.2, "domContentLoadedMs": 655.7, "domCompleteMs": 2156.5, "loadEventEndMs": 2158, "transferSize": 15760, "encodedBodySize": 12760, "decodedBodySize": 61200, "serverTiming": [] },
        "paint": { "firstPaintMs": 720, "firstContentfulPaintMs": 720 },
        "longTasks": { "count": 3, "totalMs": 610, "maxMs": 340, "selfCount": 1, "selfMs": 130, "entries": [{ "startMs": 700.5, "durationMs": 130, "context": "self" }, { "startMs": 1212.7, "durationMs": 340, "context": "same-origin-descendant" }] }
      },
      {
        "frameId": "CE3D…", "parentFrameId": "58D5…", "url": "https://acme.service-now.com/incident.do?sys_id=abc", "name": "gsft_main", "isMain": false, "reachable": true,
        "readyState": "complete", "timeOriginMs": 1796834739317.7, "nowMs": 7758.5, "startedAfterMainMs": 700.7,
        "navigation": { "type": "navigate", "protocol": "h2", "waitMs": 410.5, "downloadMs": 8, "domContentLoadedMs": 1147.5, "loadEventEndMs": 1349 },
        "paint": {},
        "longTasks": { "count": 1, "totalMs": 340, "maxMs": 340, "selfCount": 1, "selfMs": 340, "entries": [{ "startMs": 512, "durationMs": 340, "context": "self" }] },
        "servicenow": {
          "xperf": { "parseBegin": 1303, "parseEnd": 1366, "cssBegin": 1303, "cssEnd": 1321, "scriptBegin": 1321, "scriptEnd": 1366, "dbContextBegin": 1759, "dbContextEnd": 1882, "z": 1796833365346 },
          "phases": { "parseMs": 63, "cssMs": 18, "scriptMs": 45, "dbContextMs": 123 }
        }
      }
    ]
  }
}
```

**Reading it:**
- `navigation` times are milliseconds since that frame's own navigation start. `waitMs` is the server's time to first byte for the document; `domContentLoadedMs` and `loadEventEndMs` are the browser milestones. `serverTiming` lists what the server sent in a `Server-Timing` header, when it sends one.
- `startedAfterMainMs` on a content frame is how long after the shell its document started loading: the gap between the Next Experience shell and the classic page inside it.
- `servicenow` is present on classic pages that publish the platform's own load marks. `phases` pairs each `…Begin` mark with its `…End` mark; `xperf` holds the raw marks as the page recorded them.
- `longTasks` are main-thread tasks over 50 ms seen by that frame. Chrome reports a task to every same-origin frame of the page, so the same task appears under the shell and under the content frame. `context` says whose it was: `self` is this frame's own work, `same-origin-descendant` a frame below it, `same-origin-ancestor` a frame above it. Add up `selfMs` across frames, never `totalMs`.
- `reachable: false` means the frame could not be read just now (for example it is still loading).

**Limits:** A frame from another site runs in its own process and is not listed. The browser records only the first 200 long tasks of a document; on a page that has been open for a long time use `get_page_metrics` with `sampleMs` to measure the work happening now.

**Error codes:** `E_PRO_REQUIRED`, `E_CDP_UNAVAILABLE`, `E_UNSUPPORTED_HELPER` (the helper is older than this command: update the SN Utils Debug edition and reopen the helper tab), `E_DEBUGGER_BUSY`, `E_NO_TAB`, `E_BROWSER_DISCONNECTED`, `E_TIMEOUT`.
