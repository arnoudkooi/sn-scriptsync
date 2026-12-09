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
