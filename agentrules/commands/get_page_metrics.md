### `get_page_metrics` ⚡ (Remote - Async · Pro)
Read the memory and DOM size of the connected ServiceNow tab through the Chrome debugger (CDP): JS heap, DOM nodes, documents, frames and event listeners for the tab, and element counts per frame. With `sampleMs` it also measures the main-thread work (tasks, script, layout, style) during that window. Numbers and addresses only; nothing from the page content is returned.

> Briefly attaches the Chrome debugger (banner flashes, then detaches; with `sampleMs` it stays for the length of the window). Requires SN Utils **Pro** and the Debug edition.

**Request:**
```json
{ "id": "gpm_1", "command": "get_page_metrics", "params": { "tabId": 42, "sampleMs": 2000 } }
```

**Parameters:**
- `sampleMs` (optional, 0 to 10000): Also report the work the tab did during this many milliseconds. Use it while the page is idle to find background work (polling, observers, timers), or start it right before the user repeats a sluggish action.
- `url` (optional): URL pattern to find the tab (default `https://*.service-now.com/*`).
- `tabId` (optional): Target a specific browser tab.

**Response (success):**
```json
{
  "status": "success",
  "result": {
    "metrics": { "jsHeapUsedBytes": 52000000, "jsHeapTotalBytes": 80000000, "domNodes": 5100, "documents": 3, "frames": 3, "jsEventListeners": 2400, "layoutObjects": 1900, "resources": 140 },
    "heapScope": "same-site-frames",
    "work": { "windowMs": 2003, "taskMs": 310.4, "scriptMs": 221.9, "v8CompileMs": 0.4, "layoutMs": 31.2, "recalcStyleMs": 18.1, "layoutCount": 7, "recalcStyleCount": 12, "jsHeapUsedDeltaBytes": 384296, "domNodesDelta": 17 },
    "frames": [
      { "frameId": "58D5…", "parentFrameId": null, "url": "https://acme.service-now.com/now/nav/ui/classic/params/target/incident.do", "name": "", "isMain": true, "reachable": true, "elements": 4200, "shadowRoots": 310, "iframes": 1, "scripts": 60, "styleSheets": 12 },
      { "frameId": "CE3D…", "parentFrameId": "58D5…", "url": "https://acme.service-now.com/incident.do?sys_id=abc", "name": "gsft_main", "isMain": false, "reachable": true, "elements": 900, "shadowRoots": 0, "iframes": 0, "scripts": 45, "styleSheets": 9 }
    ],
    "tabId": 42
  }
}
```

**Reading it:**
- `metrics` describe the whole tab. The shell and the classic content frame share one browser process and one JS heap (`heapScope: "same-site-frames"`), so the heap cannot be split per frame.
- `frames[].elements` counts every element of that frame, including those inside open shadow roots (where Next Experience keeps most of its DOM). `reachable: false` means the frame could not be read just now.
- `work` is only present with `sampleMs`. Chrome counts this work only while it is being observed, so it is always the work during the window, never a total since page load. `taskMs` near `windowMs` means the main thread was busy the whole time.
- Call it twice (for example before and after working on a page for a while) and compare `jsHeapUsedBytes`, `domNodes` and `jsEventListeners` to see growth.

**Limits:** A frame from another site runs in its own process and is not listed.

**Error codes:** `E_PRO_REQUIRED`, `E_CDP_UNAVAILABLE`, `E_UNSUPPORTED_HELPER` (the helper is older than this command: update the SN Utils Debug edition and reopen the helper tab), `E_INVALID_PARAMS`, `E_DEBUGGER_BUSY`, `E_NO_TAB`, `E_BROWSER_DISCONNECTED`, `E_TIMEOUT`.
