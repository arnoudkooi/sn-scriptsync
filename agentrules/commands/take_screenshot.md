### `take_screenshot` ⚡ (Remote - Async)
Take a screenshot of a ServiceNow page. The browser chooses the capture method automatically.

1. If the tab has a capture grant, the browser uses **activeTab**.
2. With **SN Utils Debug** and Pro, Trial or Enterprise, the debugger can capture an ungranted tab automatically when the instance allows it. Chrome briefly shows its debugger banner. The result includes `"capturedVia": "debugger"`.
3. If neither method works, the browser asks for a one-time click on the SN Utils icon on the target tab.

**Permission notes (regular build — most users):**
- **First screenshot**: user must click the SN Utils extension icon on the target tab to grant permission
- **Subsequent screenshots**: reuse the same tab without re-approval (when possible)

**Request:**
```json
{
  "id": "14",
  "command": "take_screenshot",
  "params": {
    "url": "https://instance.service-now.com/sp?id=my_widget"
  }
}
```

**Parameters:**
- `url` (required if no tabId): The full URL to capture
- `tabId` (optional): Specific browser tab ID to capture (alternative to url)
- `fileName` (optional): Custom filename (defaults to `screenshot_TIMESTAMP.png`)
- `exactUrl` (optional): When `true`, do not reuse the last-captured tab — target the given `tabId`/`url` strictly. Use when you must capture a precise page. (`navigate_and_screenshot` sets this automatically.)
- `focus` (optional, default `false`): Leave the captured tab in front afterwards. The capture has to bring the tab forward for a moment; by default it then switches back to the tab the user had open.

**Response (success):**
```json
{
  "id": "14",
  "command": "take_screenshot",
  "status": "success",
  "timestamp": 1733779200000,
  "result": {
    "saved": true,
    "filePath": "/workspace/screenshots/screenshot_2024-12-09T14-00-00.png",
    "fileName": "screenshot_2024-12-09T14-00-00.png",
    "url": "https://instance.service-now.com/sp?id=my_widget",
    "tabTitle": "My Widget - ServiceNow",
    "capturedVia": "activeTab"
  }
}
```

`capturedVia` is `"activeTab"` or `"debugger"` — which path actually produced the image.

**Response (permission needed):**
```json
{
  "id": "14",
  "command": "take_screenshot",
  "status": "error",
  "code": "E_SCREENSHOT_PERMISSION",
  "error": "Screenshot requires permission. Click the SN Utils extension icon on the tab you want to capture, then retry."
}
```

The extension auto-retries once (~10s) after a permission error before surfacing `E_SCREENSHOT_PERMISSION`, giving the user time to click the extension icon — so a "slow" screenshot call usually means the grant flow is in progress, not a hang. The retry stays pinned to the tab selected by the first attempt so a ServiceNow redirect cannot open duplicate tabs.

**Use cases:**
- Capture widget preview for visual verification
- Document UI state during development
- Debug visual issues

**Behavior:**
1. Screenshots are saved to `{workspace}/screenshots/` folder
2. The browser extension must be connected
3. Tab reuse: Requests prefer an open tab on the same ServiceNow instance; retries stay pinned to the selected tab, and later screenshots reuse the last captured tab when possible
4. If no matching tab is found, a new tab will be opened

**Handling permission errors:**
If `E_SCREENSHOT_PERMISSION` surfaces, ask the user to click the SN Utils icon on the target tab and retry once. The browser has already checked whether it can use the debugger.
