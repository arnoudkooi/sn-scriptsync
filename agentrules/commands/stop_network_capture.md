### `stop_network_capture` ⚡ (Remote - Async · Pro)
Stop the capture started by `start_network_capture` and return the recorded requests with a summary. Detaches the Chrome debugger (dropping the banner) unless another capture or a dialog handler is still active on the tab.

**Request:**
```json
{ "id": "snc_2", "command": "stop_network_capture", "params": {} }
```

**Parameters:**
- `saveToFile` (optional, default `false`): Write the complete result to a JSON file under `captures/` in the workspace and return `summary`, `frames`, `count` and `dropped` with the file's path, without the `requests` list. A page load is hundreds of requests: this keeps them out of the conversation and still on hand. Search the file for the requests you need.
- `fileName` (optional): A name for that file (letters, digits, dot, dash, underscore; `.json` is added). Implies `saveToFile`. Default `network_<date>T<time>.json`. An existing file is never replaced: `E_FILE_EXISTS`, and the capture keeps running.
- `summaryOnly` (optional, default `false`): Return the summary without the `requests` list and without keeping it anywhere. The capture is gone once stopped, so prefer `saveToFile` unless you are sure you will not need a single request.
- `url` (optional): URL pattern to find the tab (default `https://*.service-now.com/*`).
- `tabId` (optional): Target a specific browser tab (use the one returned by `start_network_capture`).

**Response (success):**
```json
{
  "status": "success",
  "result": {
    "count": 36,
    "dropped": 0,
    "tabId": 42,
    "requests": [
      {
        "url": "https://acme.service-now.com/api/now/table/incident?sysparm_limit=1",
        "method": "GET",
        "type": "Fetch",
        "status": 200,
        "mimeType": "application/json",
        "frameId": "58D5B7C4BA648E8FDA4F3B2D7FC9E80D",
        "source": "instance",
        "initiator": { "type": "script", "url": "https://acme.service-now.com/scripts/app.js", "source": "instance", "extension": "chrome-extension://imjkemgdgfakdbobaoagilnoanibajeb" },
        "protocol": "h2",
        "connectionReused": true,
        "startTimeMs": 1063683852,
        "endTimeMs": 1063684103.7,
        "durationMs": 251.7,
        "timing": { "queuedMs": 0.2, "stalledMs": 0.1, "sendMs": 0, "waitMs": 251.2, "downloadMs": 0.1 },
        "encodedDataLength": 365,
        "responseHeaders": { "Content-Type": "application/json", "Server-Timing": "db;dur=12.5" },
        "body": "{\"result\":[...]}",
        "bodyTruncated": false
      }
    ],
    "summary": {
      "total": { "count": 36, "failed": 0, "fromCache": 0, "transferBytes": 3537326 },
      "bySource": {
        "instance": { "count": 7, "failed": 0, "fromCache": 0, "transferBytes": 3626 },
        "extension": { "count": 27, "failed": 0, "fromCache": 0, "transferBytes": 3533476 },
        "third-party": { "count": 2, "failed": 0, "fromCache": 0, "transferBytes": 224 }
      },
      "byInitiator": {
        "instance": { "count": 5, "failed": 0, "fromCache": 0, "transferBytes": 1431 },
        "extension": { "count": 28, "failed": 0, "fromCache": 0, "transferBytes": 3533841 },
        "other": { "count": 3, "failed": 0, "fromCache": 0, "transferBytes": 2054 }
      },
      "byExtension": {
        "chrome-extension://imjkemgdgfakdbobaoagilnoanibajeb": {
          "isSnUtils": true,
          "ownFiles": { "count": 27, "failed": 0, "fromCache": 0, "transferBytes": 3533476 },
          "started": { "count": 28, "failed": 0, "fromCache": 0, "transferBytes": 3533841 }
        }
      },
      "byType": { "Document": { "count": 3, "failed": 0, "fromCache": 0, "transferBytes": 2419 } },
      "byFrame": { "58D5B7C4BA648E8FDA4F3B2D7FC9E80D": { "count": 20, "failed": 0, "fromCache": 0, "transferBytes": 1800000 } },
      "slowest": [
        { "url": "https://acme.service-now.com/api/now/table/incident?sysparm_limit=1", "method": "GET", "type": "Fetch", "status": 200, "durationMs": 251.7, "waitMs": 251.2, "downloadMs": 0.1, "source": "instance", "initiator": "extension", "extension": "chrome-extension://imjkemgdgfakdbobaoagilnoanibajeb", "frameId": "58D5B7C4BA648E8FDA4F3B2D7FC9E80D" }
      ]
    },
    "frames": [
      { "frameId": "58D5B7C4BA648E8FDA4F3B2D7FC9E80D", "parentFrameId": null, "url": "https://acme.service-now.com/now/nav/ui/classic/params/target/incident.do", "name": "", "isMain": true },
      { "frameId": "CE3D03058A03298DFED17953FD598661", "parentFrameId": "58D5B7C4BA648E8FDA4F3B2D7FC9E80D", "url": "https://acme.service-now.com/incident.do?sys_id=abc", "name": "gsft_main", "isMain": false }
    ]
  }
}
```

**Response with `saveToFile`:** the same result without `requests`, plus where it was written:
```json
{
  "status": "success",
  "result": {
    "saved": true,
    "filePath": "/workspace/captures/network_2026-12-09T15-04-05.json",
    "fileName": "network_2026-12-09T15-04-05.json",
    "bytes": 184302,
    "count": 36,
    "dropped": 0,
    "summary": { "total": { "count": 36, "failed": 0, "fromCache": 0, "transferBytes": 3537326 } },
    "frames": [],
    "tabId": 42
  }
}
```
The file holds `{ "command", "savedAt", "result" }`, with `result` exactly as this command returns it without `saveToFile`. If the file cannot be written after the capture was stopped, the answer is `saved: false` with `saveError` and the `requests` list in the reply, so the capture is not lost. The `captures/` folder gets a `.gitignore` when it is created.

**Per request:**
- `timing`: the phases of the DevTools Timing tab, in milliseconds: `queuedMs`, `stalledMs`, `proxyMs`, `dnsMs`, `connectMs`, `sslMs`, `sendMs`, `waitMs` (waiting for the server: time to first byte) and `downloadMs`. A phase that did not happen is left out: a reused connection has no `dnsMs`, `connectMs` or `sslMs`. A request served from cache has no `timing`.
- `startTimeMs`, `endTimeMs`, `durationMs`: milliseconds on the browser's own clock, the same clock `stop_lifecycle_capture` uses, so requests and load milestones of one tab can be compared.
- `frameId`: the frame that made the request; resolve it with `frames` (`name: "gsft_main"` is the classic content frame, `isMain` the shell or top document).
- `source`: where the request went: `instance` (same origin as the tab), `extension` (a file of a browser extension), `third-party` (another origin) or `inline` (`data:` / `blob:`).
- `initiator`: who started it. `url` is the script or document that issued the request and `source` says where that one lives. `extension` is set when a script of a browser extension is anywhere in the call stack, also when a page library issued the request for it; that is how you tell what an extension requests from the instance.
- `protocol`, `connectionReused`, `connectionId`, `remoteIP`, `encodedDataLength` (bytes over the wire), `cache` (`memory` / `disk`) with `fromCache`, `fromServiceWorker`, `redirects` (`[{ url, status }]`, the hops before this URL).
- `requestHeaders`, `responseHeaders` (subject to the `headers` mode), `postData` and `body` (never with `metadataOnly`; `hasPostData: true` then marks a request that sent data), `bodyTruncated`, `bodyBase64`, and on failures `failed`, `errorText`, `canceled`.

**Summary:** `total` and each group count requests, `failed` (did not complete, or answered 4xx/5xx), `fromCache` and `transferBytes`.
- `bySource` groups by where a request went, `byInitiator` by who started it: `extension` (an extension script in the call stack), `instance`, `third-party`, `inline`, or `other` (no script on record: a navigation, or a request the browser made itself). An instance request that an extension started counts under `instance` in `bySource` and under `extension` in `byInitiator`.
- `byExtension` has one entry per extension, keyed by its origin: `ownFiles` (its own files that were requested) and `started` (requests with one of its scripts in the call stack; a file it injects itself counts in both). `isSnUtils: true` marks SN Utils. An extension that wraps the page's own `fetch` or `XMLHttpRequest` is in the call stack of every request the page makes.
- `slowest` lists up to ten requests by `durationMs`, each with its `initiator` group and, when there is one, its `extension`.
- `dropped` is the number of requests left out because `maxEntries` was reached: raise `maxEntries` or narrow `urlFilter` and repeat when it is not 0.

**Limits:** A frame from another site (rare on ServiceNow pages) runs in its own browser process. Its document request is listed as `third-party`; the frame is not in `frames` and what it loads itself is not captured.

**Error codes:** `E_PRO_REQUIRED`, `E_CDP_UNAVAILABLE`, `E_INVALID_PARAMS`, `E_FILE_EXISTS`, `E_SECURITY` (the file would not land inside `captures/`), `E_NO_TAB`, `E_BROWSER_DISCONNECTED`, `E_TIMEOUT`. A refused file is reported before the capture is stopped, so the capture keeps running and can be stopped again.
