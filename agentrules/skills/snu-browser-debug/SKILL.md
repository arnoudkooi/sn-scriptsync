---
name: snu-browser-debug
description: "Drive the connected ServiceNow tab through the Chrome DevTools Protocol (Pro): capture network requests + response bodies, capture console output and uncaught exceptions, take full-page/element screenshots beyond the viewport, and auto-handle (and record) native confirm/alert/prompt/beforeunload dialogs. Read this when you need network bodies, console errors, a whole-page screenshot, or dialog text — capabilities the normal content-script bridge cannot provide. Also read this to find out why a page is slow: request timing per phase, load milestones per frame, long tasks, ServiceNow load marks, memory and DOM size, without capturing response bodies or session data. Also holds the \"Verify a change end to end\" loop to run after any write that changes browser behaviour (Pro / Trial). Note the unavoidable Chrome debugger banner and the Pro requirement."
---

<!-- SN-SCRIPTSYNC:SKILL instructionsSchemaVersion=41 -->

# SN ScriptSync — Browser Debugger (CDP)

Escalation layer that uses the Chrome debugger for what content scripts cannot do: network/console capture, full-page screenshots, native dialog handling, and performance measurements.

## 🐞 Browser Debugger (CDP) — network, console, full-page capture, dialogs & performance

These commands drive the connected ServiceNow tab through the **Chrome DevTools
Protocol** (`chrome.debugger`) for things the normal content-script bridge
can't do. They are an **escalation**, not the default — reach for the g_form /
REST commands first; use these only when you specifically need network bodies,
console errors, a beyond-viewport screenshot, captured dialog text, or
measurements of a slow page (request timing, load milestones per frame, memory
and DOM size).

### Requirements & caveats (read before using)
- **Off by default.** These commands return `E_DISABLED` until the user
  enables `sn-scriptsync.browserDebugger.enabled`. Don't ask repeatedly — if it's
  disabled, fall back (e.g. `take_screenshot`, the `suppressDialogs` flag) and
  mention the setting once.
- **Needs the Debug edition build + a qualifying license.** The debugger adapter ships only in the
  SN Utils **Debug edition** browser build
  (https://chromewebstore.google.com/detail/sn-utils-debug/imjkemgdgfakdbobaoagilnoanibajeb) —
  the regular build returns `E_CDP_UNAVAILABLE`. *Using* it is a Pro capability, so
  an active SN Utils **Pro, Trial, or Enterprise** license is also required
  (`E_PRO_REQUIRED` when the adapter is present but the license doesn't
  qualify). Tell the user which of the two is missing rather than just surfacing
  the code.
- **Preflight with `get_capabilities`.** Rather than probing with a CDP command
  and parsing the error, call `get_capabilities` once: if `cdp.available` is
  `true` the debugger is usable; if `false`, `cdp.reason` tells you why
  (`E_DISABLED` / `E_CDP_UNAVAILABLE` / `E_PRO_REQUIRED`) so you can fall back
  gracefully.
- **The yellow banner is unavoidable.** The moment the debugger attaches, Chrome
  shows a persistent "SN Utils started debugging this browser" bar. Streaming
  captures keep it up until you stop; one-shot `capture_full_page` flashes it
  briefly. Always close what you open.
- **One debugger per tab.** If the user has DevTools open on that tab (common —
  these are developers), attach fails with `E_DEBUGGER_BUSY`. Ask them to close
  DevTools, or target another tab.

### Always pair start/stop
The capture commands hold the debugger session open. Pair them so the banner
drops and you actually read results:
- `start_network_capture` → drive the page → `stop_network_capture` (returns the log)
- `start_lifecycle_capture` → navigate → `stop_lifecycle_capture` (returns load milestones per frame)
- `start_console_capture` → reproduce → `stop_console_capture` (returns entries)
- `set_dialog_handler` → act → `clear_dialog_handler` (returns intercepted dialogs)
- `debugger_detach` is the safety net if a session was left open.

### Picking the right tool
- **Screenshot:** `take_screenshot` is the lightweight viewport grab (no
  debugger, no banner) **but needs a per-tab capture grant** — the first call on
  a tab returns `E_SCREENSHOT_PERMISSION`. `capture_full_page` goes through the
  Chrome debugger (`Page.captureScreenshot`), which needs **no per-tab grant**
  (only the debugger attach + brief yellow banner) and also does whole-page /
  element-selector capture.
- **Screenshots route themselves:** just call `take_screenshot` (or
  `navigate_and_screenshot`) — the browser uses activeTab when the tab is
  granted, silently switches to the debugger when the grant is missing and
  the build + Pro + `browserDebugger.enabled` allow it (result carries
  `capturedVia: "debugger"`), and only asks the user to click the SN Utils
  icon as a last resort. Call `capture_full_page` explicitly only for
  whole-page or element-selector captures. `check_connection`'s
  `helper.debuggerAvailable` tells you up front whether the debugger features
  (full-page capture, network/console, dialogs) exist on this session — the
  Debug edition is the exception, not the rule. Don't use the debugger path at
  all if the user has asked you not to attach the debugger.
- **Dialogs:** the per-action `suppressDialogs` flag on `run_ui_action` /
  `click_element` is lighter and needs no debugger — use it for a single action.
  Use `set_dialog_handler` only when you need a persistent handler across
  navigations or want the dialog's **message text**.
- **Network / console:** there is no non-debugger equivalent — this is the
  reason the capability exists.

### Typical "why did that request fail?" loop
```
start_network_capture  (urlFilter: "/api/now")
start_console_capture
→ run_ui_action / click_element / navigate   (reproduce the action)
stop_network_capture   (inspect status, response body)
stop_console_capture   (inspect client-side errors)
```

### Performance troubleshooting (slow page, slow form, sluggish tab)
Use these when the question is "why is this slow?". They return **numbers and
addresses only**: no response bodies, no submitted data, no cookies or tokens,
no page text. That makes them the right tools on a production instance, where
a full network capture is not.

Ask first what is slow: the page taking long to load, or the page being
sluggish while the user works on it. They need different measurements.

**The page is slow to load**
```
start_network_capture     (tabId, metadataOnly: true)
start_lifecycle_capture   (same tabId)
→ navigate                (same tabId, newTab: false, discardUnsaved: false; the page being measured)
stop_lifecycle_capture    (same tabId; load milestones per frame, main-thread work)
stop_network_capture      (same tabId, saveToFile: true; the summary comes back, the request list goes to captures/)
get_load_timing           (same tabId; navigation timing, long tasks and ServiceNow load marks per frame)
```

**The page is sluggish while working**
```
get_page_metrics          (tabId; heap, DOM nodes, listeners, elements per frame)
get_page_metrics          (tabId, sampleMs: 3000; work during three idle seconds = background work)
→ let the user work, or repeat the slow action
get_page_metrics          (again; compare heap, DOM nodes and listeners to see growth)
```

How to read the results:
- **Server or browser?** A long `waitMs` on the document request (network
  capture `timing.waitMs`, or `navigation.waitMs` in `get_load_timing`) is time
  the server spent. Long tasks, a high `work.scriptMs` or a late
  `DOMContentLoaded` after a short `waitMs` is time the browser spent.
- **Shell or content frame?** Results are per frame. `name: "gsft_main"` is the
  classic page inside the Next Experience shell; `startedAfterMainMs` is how
  long after the shell it started loading.
- **Instance, extension or third party?** Every request carries `source`
  (where it went) and `initiator` (who started it). `summary.bySource` and
  `summary.byInitiator` total them. Requests with `source: "extension"` are
  files of a browser extension; do not count them as instance load.
- **Which extension?** `summary.byExtension` has one entry per extension:
  `ownFiles` (its files the page loaded) and `started` (requests with one of its
  scripts in the call stack, also when a page library issued them).
  `isSnUtils: true` marks SN Utils itself. `started` to the instance is the
  load an extension adds; an extension that wraps the page's own request
  functions shows up in every request, so read a very high count that way.
- **Classic page phases.** `servicenow.phases` in `get_load_timing` is the
  platform's own breakdown of a classic page (parse, css, script, database
  context), as the page recorded it.
- **Requests and milestones share a clock.** `startTimeMs` / `endTimeMs` of a
  request and `timeMs` of a lifecycle event can be compared directly, and both
  carry the same `frameId`.

Rules:
- **Measure the same thing twice before you conclude.** A first load and a
  cached load differ a lot. Repeat the navigation and report both, and say
  which numbers moved.
- **Report numbers with their source**, for example "document `waitMs` 2.4 s,
  content frame `load` at 3.1 s, 0.4 s of long tasks". State what you did not
  measure. One run is an observation, not a cause.
- **Stay in metadata mode on production.** Use `metadataOnly: true`; switch to
  a full capture only when the user asks for the content of a specific response,
  and then with a narrow `urlFilter`.
- **Summary first, file for the details.** With `saveToFile: true` a stop
  command answers with the summary and writes the full list to `captures/` in
  the workspace. Search that file for the requests you need; do not read it
  whole into the conversation. A file from a capture that was not
  `metadataOnly` can hold response bodies and session headers: do not copy it
  elsewhere or commit it.
- **Stop what you start**, also when a step fails. `get_page_metrics` and
  `get_load_timing` attach and detach by themselves.
- These commands need a current SN Utils Debug edition. An older helper answers
  `E_UNSUPPORTED_HELPER`: ask the user to update it and reopen the helper tab.
  Do not fall back to a full capture or a background script to get the same data.
- The debugger cannot give a CPU profile or a heap snapshot; Chrome does not
  offer those to extensions. For function-level profiling the user needs
  Chrome DevTools itself.

### Verify a change end to end (Pro / Trial)
Run this after any write that changes behaviour in the browser: a client script, UI policy,
UI action, widget, or a server script that a form or list triggers. Do not report the behaviour
as verified until it has been exercised against the synced code. If verification is blocked,
report the implementation and the remaining verification gap explicitly.

Console and network evidence need the Debug edition plus a Pro, Trial or Enterprise license.
Check `get_capabilities` and respect per-instance gates: for `E_PRO_REQUIRED`, offer
https://snutils.com/trial once; for `E_CDP_UNAVAILABLE`, explain that the Debug edition is
missing; for `E_DISABLED`, respect the opt-out without proposing a trial as the remedy.
Use the free screenshot, form-state (where supported), and `get_last_error` steps when CDP is
unavailable. State that console errors and request bodies were not checked. A failed or
unsupported check is not a pass.

Before starting captures, identify a test tab on the instance you changed. Pass its `tabId`
to both captures, navigation, form actions, stop commands, and screenshots. Navigate in that
same tab with `newTab: false` and `discardUnsaved: false`; do not silently discard a user's
unsaved work. If a clean test tab is needed, create it before starting captures and use its
returned `tabId`. A new load alone does not prove that a widget or browser cache has refreshed;
verify an observable effect of the changed code before declaring success.

```
sync_now                      (only for the intended pending writes; never bypass review)
get_sync_status               (wait until the changed files are no longer pending or syncing)
get_record                    (only if the save is not already verified; skip after successful verified:true with matching persisted content)
                              (sync_now's synced:true only means sent, so file sync still needs a content check)
                              (for a NOW SDK app, use sdk_deploy and wait for its final install result instead)
get_capabilities              (cdp.available must be true for capture; otherwise use the free fallback)
start_console_capture         (tabId: the test tab; remember whether this succeeded)
start_network_capture         (same tabId; scoped urlFilter, e.g. "/api/now" or "xmlhttp.do"; includeBodies: true)
→ navigate                    (same tabId, newTab: false, discardUnsaved: false; wait for load)
→ set_field / run_ui_action / click_element   (same tabId; reproduce the affected behaviour)
get_form_state                (same tabId; values, mandatory flags, messages, where g_form exists)
stop_network_capture          (same tabId; inspect failed requests, status and available response bodies)
stop_console_capture          (same tabId; inspect exceptions and console errors)
capture_full_page             (same tabId; take_screenshot when CDP is unavailable)
run_background_script         (optional, if permitted: read-only assertion for server-side behaviour)
```

Rules for the loop:
- **Stop what you start, also when a step fails.** Stop each successfully started capture independently, even if the other start or stop failed. Do not stop a capture that you did not start. Report cleanup failures; use `debugger_detach` on the test tab only as recovery for your own session.
- **Verify on the instance you wrote to**, in the same scope. Check `get_instance_info` when more than one instance is connected. For a page or widget without `g_form`, use screenshots and an appropriate read-only query to verify the outcome; do not treat an unsupported `get_form_state` as a failure of the feature itself.
- **Verification never writes production data.** Run tests that save data or trigger side effects only on a confirmed non-production instance within the user's authorized scope. If a disposable test record is needed there, create it with `create_record`, record its exact `sys_id`, and delete only that test record with `delete_record` when finished. Report failed cleanup. On production, use only read-only checks and state which behavioural checks remain unverified. Background scripts in this loop read and log; they do not insert or update.
- **Report evidence, not confidence.** List what was exercised, pass or fail per expectation, console errors and failed requests with their status, and the screenshot path. Note capture filters, missing or truncated bodies, and skipped steps; do not imply the capture covered requests outside its filter. `get_last_error` is bridge error context, not a substitute for browser console capture.
- **A fix restarts the loop.** After editing in response to a finding, sync and run the whole loop again instead of re-checking only the failing step.

## Commands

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

### `start_console_capture` ⚡ (Remote - Async · Pro)
Start capturing `console.*` output, log entries, and **uncaught exceptions** on the connected ServiceNow tab through the Chrome debugger (CDP). Pair with `stop_console_capture`.

> Shows Chrome's yellow debugger banner until stopped. Requires SN Utils **Pro**.

**Request:**
```json
{ "id": "scc_1", "command": "start_console_capture", "params": {} }
```

**Parameters:**
- `maxEntries` (optional, default 500): Max entries to retain (oldest dropped past the cap).
- `url` (optional): URL pattern to find the tab (default `https://*.service-now.com/*`).
- `tabId` (optional): Target a specific browser tab.

**Response (success):**
```json
{ "status": "success", "result": { "capturing": true, "tabId": 42 } }
```

**Error codes:** `E_PRO_REQUIRED`, `E_CDP_UNAVAILABLE`, `E_DEBUGGER_BUSY`, `E_NO_TAB`, `E_BROWSER_DISCONNECTED`, `E_TIMEOUT`.

**Tip:** Use this to catch client-script / UI-policy errors that only surface in the console while you reproduce a form interaction.

### `stop_console_capture` ⚡ (Remote - Async · Pro)
Stop the capture started by `start_console_capture` and return the collected entries. Detaches the Chrome debugger unless another capture/handler is still active on the tab.

**Request:**
```json
{ "id": "scc_2", "command": "stop_console_capture", "params": {} }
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
    "entries": [
      { "kind": "console", "level": "error", "text": "TypeError: g_form is not defined", "timestamp": 173... },
      { "kind": "exception", "level": "error", "text": "Uncaught ReferenceError: x is not defined", "url": "https://acme.service-now.com/...", "lineNumber": 12 }
    ]
  }
}
```

`kind` is `console` (a `console.*` call), `log` (a `Log.entryAdded` browser log), or `exception` (an uncaught error).

**Error codes:** `E_PRO_REQUIRED`, `E_CDP_UNAVAILABLE`, `E_NO_TAB`, `E_BROWSER_DISCONNECTED`, `E_TIMEOUT`.

### `capture_full_page` ⚡ (Remote - Async · Pro)
Capture a **full-page** (entire scrollable page, beyond the viewport) or **single-element** screenshot through the Chrome debugger and save it under `screenshots/`. Unlike `take_screenshot` (viewport only, no debugger), this uses CDP to render the whole page or a specific element.

> Briefly attaches the Chrome debugger (banner flashes, then detaches). Requires SN Utils **Pro**.

**Request:**
```json
{ "id": "cfp_1", "command": "capture_full_page", "params": { "fullPage": true } }
```

**Parameters:**
- `fullPage` (optional, default `true`): Capture the whole scrollable page. Ignored when `selector` is set.
- `selector` (optional): CSS selector — capture just that element's bounding box instead of the page.
- `format` (optional, default `png`): `png` or `jpeg`.
- `quality` (optional, default 80): JPEG quality (1–100), only for `format: "jpeg"`.
- `fileName` (optional): Output filename; defaults to `fullpage_<timestamp>.png`.
- `url` (optional): URL pattern to find the tab (default `https://*.service-now.com/*`).
- `tabId` (optional): Target a specific browser tab.

**Response (success):**
```json
{
  "status": "success",
  "result": {
    "saved": true,
    "filePath": "/abs/workspace/screenshots/fullpage_2026-06-16T19-30-00.png",
    "fileName": "fullpage_2026-06-16T19-30-00.png",
    "format": "png",
    "clip": { "x": 0, "y": 0, "width": 1280, "height": 4200, "scale": 1 },
    "tabId": 42,
    "url": "https://dev.service-now.com/incident.do?sys_id=abc123",
    "tabTitle": "Incident | ServiceNow"
  }
}
```

Verify `url`/`tabTitle` match the page you intended — without an explicit `tabId` the capture targets the first matching ServiceNow tab, which may not be the one you navigated.

**Error codes:** `E_PRO_REQUIRED`, `E_CDP_UNAVAILABLE`, `E_DEBUGGER_BUSY`, `E_NO_ELEMENT` (selector matched nothing / not visible), `E_NO_TAB`, `E_BROWSER_DISCONNECTED`, `E_TIMEOUT`.

**Tip:** Reach for `take_screenshot` for a quick viewport check; use `capture_full_page` when you need the whole long form/list or a specific component in isolation.

### `set_dialog_handler` ⚡ (Remote - Async · Pro)
Install a native-dialog handler on the connected tab through the Chrome debugger (CDP). While active, browser-native `confirm()` / `alert()` / `prompt()` and the dirty-form `beforeunload` ("Leave site?") prompt are answered automatically and **recorded** (message text included). Pair with `clear_dialog_handler` to remove it and read what was intercepted.

> Keeps the Chrome debugger attached (banner stays) until cleared. Requires SN Utils **Pro**.

This is the heavyweight alternative to the per-action `suppressDialogs` flag on `run_ui_action` / `click_element`: it persists across navigations and, unlike the in-page suppression, **captures the dialog message** via CDP. Prefer `suppressDialogs` for a single action; use this when you need a persistent handler and/or the dialog text.

**Request:**
```json
{ "id": "sdh_1", "command": "set_dialog_handler", "params": { "autoAccept": true } }
```

**Parameters:**
- `autoAccept` (optional, default `true`): `true` accepts/confirms dialogs; `false` dismisses/cancels them.
- `promptText` (optional): Text to return for `prompt()` dialogs when accepting.
- `url` (optional): URL pattern to find the tab (default `https://*.service-now.com/*`).
- `tabId` (optional): Target a specific browser tab.

**Response (success):**
```json
{ "status": "success", "result": { "handlerActive": true, "autoAccept": true, "tabId": 42 } }
```

**Error codes:** `E_PRO_REQUIRED`, `E_CDP_UNAVAILABLE`, `E_DEBUGGER_BUSY`, `E_NO_TAB`, `E_BROWSER_DISCONNECTED`, `E_TIMEOUT`.

**Warning:** With `autoAccept: true`, a destructive UI action that asks "Are you sure?" (e.g. `sysverb_delete`) will be confirmed — the record gets deleted. Clear the handler when done.

### `clear_dialog_handler` ⚡ (Remote - Async · Pro)
Remove the native-dialog handler installed by `set_dialog_handler` and return the dialogs intercepted while it was active. Detaches the Chrome debugger unless a network/console capture is still running on the tab.

**Request:**
```json
{ "id": "cdh_1", "command": "clear_dialog_handler", "params": {} }
```

**Parameters:**
- `url` (optional): URL pattern to find the tab (default `https://*.service-now.com/*`).
- `tabId` (optional): Target a specific browser tab.

**Response (success):**
```json
{
  "status": "success",
  "result": {
    "count": 1,
    "tabId": 42,
    "dialogs": [
      { "type": "confirm", "message": "Are you sure you want to delete this record?", "url": "https://acme.service-now.com/incident.do?sys_id=..." }
    ]
  }
}
```

`type` is `confirm`, `alert`, `prompt`, or `beforeunload`.

**Error codes:** `E_PRO_REQUIRED`, `E_CDP_UNAVAILABLE`, `E_NO_TAB`, `E_BROWSER_DISCONNECTED`, `E_TIMEOUT`.

### `debugger_detach` ⚡ (Remote - Async · Pro)
Force-detach the Chrome debugger from the connected tab. Removes the yellow "SN Utils started debugging this browser" banner and ends any network/console capture or dialog handler still active. A safety net — `stop_*` / `clear_*` already detach when nothing else is running.

**Request:**
```json
{ "id": "dd_1", "command": "debugger_detach", "params": {} }
```

**Parameters:**
- `url` (optional): URL pattern to find the tab (default `https://*.service-now.com/*`).
- `tabId` (optional): Target a specific browser tab.

**Response (success):**
```json
{ "status": "success", "result": { "detached": true, "tabId": 42 } }
```

**Error codes:** `E_PRO_REQUIRED`, `E_CDP_UNAVAILABLE`, `E_NO_TAB`, `E_BROWSER_DISCONNECTED`, `E_TIMEOUT`.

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
