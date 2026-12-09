### `stop_lifecycle_capture` ⚡ (Remote - Async · Pro)
Stop the capture started by `start_lifecycle_capture` and return the load milestones per frame, the event timeline and the main-thread work during the capture. Detaches the Chrome debugger (dropping the banner) unless another capture or a dialog handler is still active on the tab.

**Request:**
```json
{ "id": "slc_2", "command": "stop_lifecycle_capture", "params": { "tabId": 42 } }
```

**Parameters:**
- `saveToFile` (optional, default `false`): Write the complete result to a JSON file under `captures/` in the workspace and return it without the `events` timeline, plus `saved`, `filePath`, `fileName` and `bytes`. `frames[].loads[]` (the milestones) stays in the reply.
- `fileName` (optional): A name for that file (letters, digits, dot, dash, underscore; `.json` is added). Implies `saveToFile`. Default `lifecycle_<date>T<time>.json`. An existing file is never replaced: `E_FILE_EXISTS`, and the capture keeps running.
- `url` (optional): URL pattern to find the tab (default `https://*.service-now.com/*`).
- `tabId` (optional): Target a specific browser tab (use the one returned by `start_lifecycle_capture`).

**Response (success):**
```json
{
  "status": "success",
  "result": {
    "capture": { "startTimeMs": 1063683840.4, "endTimeMs": 1063684872.4, "durationMs": 1032 },
    "frames": [
      {
        "frameId": "58D5…", "parentFrameId": null, "url": "https://acme.service-now.com/now/nav/ui/classic/params/target/incident.do", "name": "", "isMain": true,
        "loads": [
          { "loaderId": "91A2…", "url": null, "milestones": { "commit": -60.4, "DOMContentLoaded": -56.8, "load": -40.4, "networkIdle": -33.7 }, "beforeCapture": true },
          { "loaderId": "DA92…", "url": "https://acme.service-now.com/now/nav/ui/classic/params/target/incident.do", "navigationType": "Navigation", "milestones": { "init": 6.3, "DOMContentLoaded": 13.6, "firstPaint": 21.9, "firstContentfulPaint": 21.9, "load": 160.4, "networkAlmostIdle": 196.1, "networkIdle": 263.6 } }
        ]
      },
      {
        "frameId": "CE3D…", "parentFrameId": "58D5…", "url": "https://acme.service-now.com/incident.do?sys_id=abc", "name": "gsft_main", "isMain": false,
        "loads": [
          { "loaderId": "DC33…", "url": "https://acme.service-now.com/incident.do?sys_id=abc", "navigationType": "Navigation", "milestones": { "init": 15.6, "DOMContentLoaded": 158.1, "load": 159.7, "networkAlmostIdle": 177.7, "networkIdle": 196 } }
        ]
      }
    ],
    "events": [
      { "type": "frameStartedLoading", "frameId": "58D5…", "timeMs": 1063683844.4, "sinceStartMs": 4, "approximate": true },
      { "type": "lifecycle", "name": "init", "frameId": "58D5…", "loaderId": "DA92…", "timeMs": 1063683846.7, "sinceStartMs": 6.3 }
    ],
    "count": 31,
    "dropped": 0,
    "work": { "windowMs": 1032, "taskMs": 191.4, "scriptMs": 159.9, "v8CompileMs": 0.4, "layoutMs": 1.2, "recalcStyleMs": 1.1, "layoutCount": 7, "recalcStyleCount": 12, "jsHeapUsedDeltaBytes": 3842964, "domNodesDelta": 817 },
    "metrics": { "jsHeapUsedBytes": 5652512, "jsHeapTotalBytes": 8732672, "domNodes": 843, "documents": 12, "frames": 10, "jsEventListeners": 167 },
    "tabId": 42
  }
}
```

**Reading it:**
- `frames[].loads[]` is one entry per document a frame loaded during the capture, with `milestones` in milliseconds since the capture started (`sinceStartMs`). Start here; `events` is the full timeline behind it.
- Milestone names come from Chrome: `init` (the load starts), `commit`, `DOMContentLoaded`, `load`, `firstPaint`, `firstContentfulPaint`, `networkAlmostIdle`, `networkIdle`.
- `beforeCapture: true` marks a document that was already loaded when the capture started. Chrome replays its milestones with their original times, so they are negative. Ignore that load when you measure a navigation you triggered.
- `events` also holds frame events (`frameAttached`, `frameNavigated`, `frameStartedLoading`, `frameStoppedLoading`, `frameDetached`, `navigatedWithinDocument`). Chrome sends these without a time, so they are stamped on arrival and marked `approximate: true`: a few milliseconds late. `lifecycle` events carry the browser's exact time.
- `timeMs` is on the same clock as `startTimeMs` / `endTimeMs` of network capture entries, and `frameId` is the same id, so a request can be placed between the milestones of its frame.
- `work` is the main-thread work of the tab between start and stop (same fields as `get_page_metrics` with `sampleMs`); `metrics` are the counters at the end.
- `dropped` is the number of events left out because `maxEvents` was reached.

**Limits:** A frame from another site runs in its own process and is not reported. A navigation that changes the address without loading a new top document is reported as `navigatedWithinDocument`; only frames that really loaded a document get a new entry in `loads`.

**Error codes:** `E_PRO_REQUIRED`, `E_CDP_UNAVAILABLE`, `E_UNSUPPORTED_HELPER`, `E_INVALID_PARAMS`, `E_FILE_EXISTS`, `E_SECURITY`, `E_NO_TAB`, `E_BROWSER_DISCONNECTED`, `E_TIMEOUT`.
