# CHANGELOG.md

## 4.10.13 (2026-12-23)

- **Use SN Utils Debug without extra setup.** With Pro, Trial or Enterprise, ScriptSync can capture screenshots automatically when the tab has no capture grant. Your per-instance debugger permissions still apply.
- **Deploy the same app again without confirming each time.** In the ScriptSync helper tab, allow repeat updates of a NOW SDK app for 60 minutes, on any instance not tagged as production. New versions, forced overwrites and failed checks still ask. Requires the updated SN Utils extension. <!-- reported-by: Arnoud Kooi / chat 2026-12-23 -->
- **Trust the result of a background script.** A refused or empty answer from the instance is no longer reported as a completed run, and a script that prints "not authorized" is never run twice. <!-- reported-by: Arnoud Kooi / chat 2026-12-23 -->

## `@snutils/snu` 0.6.10 (2026-12-23)

- **Take screenshots without a separate debugger setting.** The standalone CLI and MCP bridge detect licensed SN Utils Debug sessions automatically and respect existing opt-outs.
- **See whether a deploy needs you.** `snu context` lists apps with a running repeat-update approval, and `snu sdk deploy` reports how the deploy was approved. An install whose outcome is unclear now ends with `E_TIMEOUT` instead of a failure.
- **`snu run` no longer reports a refused or empty answer as a completed script.** The error says whether the script never started or whether that is unknown.

## 4.10.12 (2026-12-15)

- **Security update** for the local ScriptSync bridge. Updated `ws` to 8.23.2 to address a memory exhaustion vulnerability.

## `@snutils/snu` 0.6.9 (2026-12-15)

- Updated `ws` to 8.23.2 and refreshed the MCP SDK dependency lockfile to use `cross-spawn` 7.1.2 for Windows command handling.
- `snu doctor` now explains when the calling environment blocks localhost access. The CLI can also recognize an existing standalone bridge when process details are unavailable.

## 4.10.11 (2026-12-15)

- **Pending Saves** now ignores folder changes so saving a script no longer queues its table folder. [#170](https://github.com/arnoudkooi/sn-scriptsync/issues/170)

## 4.10.10 (2026-12-09)

- **Keep your editor focused after ScriptSync updates:** the Settings tab opens automatically only once after installation. Open it again with **sn-scriptsync: Settings** or **Info → Settings** in the sidebar. Updates and normal startup no longer open the tab. <!-- reported-by: IB / Slack 2026-12-10 --> <!-- web: skip -->
- **Find out why a ServiceNow page is slow, without capturing its data:** agents get `get_page_metrics` (memory, DOM size, main-thread work), `get_load_timing` (navigation timing, long tasks and ServiceNow load marks per frame) and `start_lifecycle_capture` / `stop_lifecycle_capture` (load milestones per frame). Network capture adds timing per request, the frame, source and starting extension of each request and a summary, plus `metadataOnly` and `headers: "safe"` to leave out bodies, cookies and tokens. With `saveToFile` the full request list goes to `captures/` in the workspace instead of the conversation. Requires the updated SN Utils Debug edition. <!-- reported-by: SNU0000010254 --> <!-- web: skip -->

## `@snutils/snu` 0.6.8 (2026-12-09)

- **Discovery knows the browser debugger performance commands:** `snu discover` and `snu_discover` list `get_page_metrics`, `get_load_timing` and the lifecycle capture commands with their permission, and report whether the connected SN Utils helper supports them. The commands run through the VS Code extension; the standalone bridge still uses the debugger for screenshots only. <!-- web: skip -->

## 4.10.9 (2026-12-03)

- **Discover agent capabilities in one call:** `get_discovery` combines the live command catalog, parameter schemas, session check, license/CDP status and command-specific permissions with next steps when unavailable. The quickstart and command index point agents here first. <!-- web: skip -->

## `@snutils/snu` 0.6.7 (2026-12-03)

- **Start agents with live discovery:** `snu discover` and `snu_discover` provide the same discovery snapshot through the CLI and MCP, on both VS Code and standalone bridges. Inspect one command with `--command` or request every schema with `--include-schemas`. <!-- web: skip -->

## 4.10.8 (2026-11-23)

- **Agents change a Lux app where its source lives:** the `snu-aix-experience` skill first tells an app built from a Lux project from one composed of records, then edits the project and deploys with `sdk_deploy` instead of writing to records the next deploy overwrites. It also covers where a built widget keeps its original source and how classic pages open in the Lux shell. <!-- reported-by: Arnoud Kooi / chat 2026-11-22 --> <!-- web: skip -->

## 4.10.7 (2026-11-16)

- **Load the current Global application directly:** Load Scope identifies the application of the current synced Global file and loads its scriptable artifacts without asking you to select the app. If its application cannot be determined, you can still choose one. ([#169](https://github.com/arnoudkooi/sn-scriptsync/issues/169)) <!-- reported-by: GitHub issue #169 / Arnoud Kooi follow-up --> <!-- web: skip -->

## 4.10.6 (2026-11-16)

- **Load a custom application built in the Global scope:** Load Scope on a file in the `global` folder asks which Global application to load. Agents can pull such an application by passing its sys_id to `pull_scope`. ([#169](https://github.com/arnoudkooi/sn-scriptsync/issues/169)) <!-- reported-by: GitHub issue #169 --> <!-- web: skip -->
- **Give agents smaller, clearer read results:** `query_records` reports the total and whether more records match and accepts `referenceLinks: false`; `code_search` accepts `compact: true` for table, count and record names only, and agent instructions say that inline flow scripts are not searched. <!-- reported-by: Still Learning episode 4 draft review 2026-11-14 --> <!-- web: skip -->
- **See every column of a table:** `get_table_metadata` adds a `fields` list with type, reference target, mandatory and read-only flags, inherited columns included; a missing value means unknown. <!-- reported-by: Still Learning episode 4 author follow-up email 2026-11-14 --> <!-- web: skip -->
- **Know whether `pull_scope` pulled the application:** it reports `outcome` (complete, partial, empty) and fails with `E_DISCOVERY_FAILED` when records were found but nothing could be pulled. A table whose dictionary cannot be read no longer stops the others, and Load Scope gains the same fix. <!-- reported-by: Still Learning episode 4 author follow-up email 2026-11-14 --> <!-- web: skip -->
- **See your usage data setting:** `get_capabilities` reports usage collection and sharing preference, updated when you change the setting. <!-- reported-by: Still Learning episode 4 draft review 2026-11-14 --> <!-- web: skip -->

## `@snutils/snu` 0.6.6 (2026-11-16)

- **See when a query left records out:** `snu query` reports the total and whether more records match, and says when the default fields or the default limit of 10 applied. <!-- reported-by: Still Learning episode 4 draft review 2026-11-14 --> <!-- web: skip -->
- **Get compact code search results:** `snu search --compact` returns table, match count and record names only, a fraction of the full output. The readable output shows table names and true totals. <!-- reported-by: Still Learning episode 4 draft review 2026-11-14 --> <!-- web: skip -->
- **Return references as sys_ids:** `snu query --no-links` drops the link objects, roughly halving reference-heavy results. <!-- reported-by: Still Learning episode 4 draft review 2026-11-14 --> <!-- web: skip -->
- **Keep instance scripts out of your code repository:** `snu serve` and `snu --mcp` warn when the bridge runs inside a git repository that is not a ScriptSync workspace, and `snu context` lists the warning. <!-- reported-by: Still Learning episode 4 draft review 2026-11-14 --> <!-- web: skip -->
- **See every column in `snu schema`:** Type is filled in, reference targets and mandatory and read-only flags come from the instance, inherited columns are included, and `?` marks a value the instance did not report instead of "No". `--choices` lists choice values. <!-- reported-by: Still Learning episode 4 author follow-up email 2026-11-14 --> <!-- web: skip -->
- **Trust what `snu pull-scope` reports:** it returns an `outcome` and exits 1 with `E_DISCOVERY_FAILED` when nothing could be pulled. Field definitions now ship with the package as a fallback, and one unreadable table no longer skips the rest. <!-- reported-by: Still Learning episode 4 author follow-up email 2026-11-14 --> <!-- web: skip -->
- **See your usage data setting:** `snu doctor` and `snu context` show usage collection and sharing preference, and the usage session identifier stays out of `snu context` output. <!-- reported-by: Still Learning episode 4 draft review 2026-11-14 --> <!-- web: skip -->
- **Pull a Global application by sys_id:** the `pull_scope` error for the Global scope explains how to pull one custom Global application instead. ([#169](https://github.com/arnoudkooi/sn-scriptsync/issues/169)) <!-- reported-by: GitHub issue #169 --> <!-- web: skip -->

## 4.10.5 (2026-11-03)

- **Run NOW SDK tasks safely across project paths:** builds and deploys pass paths and arguments directly to Node, so spaces and special characters are not interpreted as shell commands. <!-- reported-by: CodeQL / release review 2026-11-03 --> <!-- web: skip -->
- **Keep agent requests within supported wait limits:** invalid or excessive timeouts are bounded, including when a pending request receives more time to finish. <!-- reported-by: CodeQL / release review 2026-11-03 --> <!-- web: skip -->
- **Read background-script results cleanly:** incomplete markup is removed from plain-text output while printed text is preserved. <!-- reported-by: CodeQL / release review 2026-11-03 --> <!-- web: skip -->

## `@snutils/snu` 0.6.5 (2026-11-03)

- **Apply the same SDK and agent-response protections in the CLI and MCP server:** the standalone bridge includes the safe SDK execution, bounded request waits, and plain-text output handling described above. <!-- reported-by: CodeQL / release review 2026-11-03 --> <!-- web: skip -->
- **Understand CLI output and failures:** the CLI documentation clarifies JSON output streams and exit statuses, including how to inspect an acknowledged write that could not be verified before deciding whether to retry. <!-- reported-by: release documentation review / chat 2026-11-03 --> <!-- web: skip -->

## `@snutils/snu` 0.6.4 (2026-11-02)

- **Exit cleanly after CLI errors:** command failures set exit status 1 and let Node finish flushing output and shutting down, addressing the reported Windows libuv assertion after `E_VERIFY_FAILED`. The same handling applies to lifecycle commands and fatal launcher errors. ([#168](https://github.com/arnoudkooi/sn-scriptsync/issues/168)) <!-- reported-by: chrisp28103 / GitHub #168 --> <!-- web: skip -->
- Close partially started standalone bridges on startup failure so an open listener cannot keep the failed command alive.

## 4.10.4 (2026-11-02)

- **See which update parameters are missing:** agent `update_record` errors list only the required values that were not supplied. Empty content remains a deliberate clear, and multi-field requests point to `update_record_batch`. ([#166](https://github.com/arnoudkooi/sn-scriptsync/issues/166#issuecomment-6519879557)) <!-- reported-by: MarcoMoro / GitHub #166 --> <!-- web: skip -->
- **Keep agent guidance current:** refreshed instructions explain the standalone bridge's distinct persistence-verification error, including how to inspect an acknowledged write before deciding whether to retry. <!-- reported-by: MarcoMoro / GitHub #166 --> <!-- web: skip -->
- **See release notes on Linux:** the welcome panel shows the installed extension's changes on case-sensitive filesystems and continues to work from a development checkout. <!-- reported-by: release packaging review / chat 2026-11-02 --> <!-- web: skip -->

## `@snutils/snu` 0.6.3 (2026-11-02)

- **Distinguish unverified saves from failed writes:** an acknowledged write whose stored value cannot be confirmed returns `E_VERIFY_FAILED` (HTTP 422), preserving the reason and acknowledged-write details. Agents can inspect the saved state before retrying. A refused write remains a command error. ([#166](https://github.com/arnoudkooi/sn-scriptsync/issues/166#issuecomment-6519879557)) <!-- reported-by: MarcoMoro / GitHub #166 --> <!-- web: skip -->
- **See which update parameters are missing:** the standalone bridge lists only missing required values and accepts empty content as an explicit clear, matching the VS Code host. <!-- reported-by: MarcoMoro / GitHub #166 --> <!-- web: skip -->
- **Keep dependency installs patched:** the dependency lock uses the patched Hono HTTP adapter. The SNU MCP server uses stdio and does not use the affected static-file serving API. <!-- reported-by: Dependabot / GitHub alert #48 --> <!-- web: skip -->

## 4.10.3 (2026-10-30)

- **Limit agent code search to selected tables:** both bridge hosts and MCP accept table names as a comma-separated string or an array. Requires the updated SN Utils browser extension to apply the filter; an older helper can use `table:<name>` in the search term. ([#167](https://github.com/arnoudkooi/sn-scriptsync/issues/167)) <!-- reported-by: MarcoMoro / GitHub #167 --> <!-- web: skip -->

## `@snutils/snu` 0.6.2 (2026-10-30)

- **Keep the bridge running when an MCP session closes:** on macOS and Linux, `snu --mcp` now starts a shared background bridge when none is available. Other sessions keep their bridge connection when the session that started it exits. **Windows remains in-process by default**; set `SNU_MCP_BRIDGE=detached` to opt in. Set `SNU_MCP_BRIDGE=inprocess` on any platform to keep the previous behavior. <!-- reported-by: user report / chat 2026-10-30 --> <!-- web: skip -->
- **Start a background bridge explicitly:** `snu serve --detach` and `snu restart --detach` wait for the bridge to answer, report its PID and log file, and return. Use `snu status` and `snu stop` to manage it. The bridge retains the starting session's working directory. <!-- web: skip -->
- **Handle simultaneous starts and spawn failures:** startup rechecks a port holder before reclaiming it, giving a newly starting bridge time to answer. Failed background spawns are caught so MCP can fall back to an in-process bridge. <!-- web: skip -->
- **Recover MCP clients after a bridge replacement:** `@snutils/snu` refreshes cached bridge discovery after a rejected agent token or network failure. Commands rejected by the bridge token check or refused before connecting are retried once; ambiguous network failures are not replayed, avoiding duplicate writes. <!-- reported-by: user report / chat 2026-10-30 --> <!-- web: skip -->
- **Limit code search to selected tables in the standalone bridge:** `snu_code_search` and the standalone bridge accept table names as a comma-separated string or an array, as described above. <!-- reported-by: MarcoMoro / GitHub #167 --> <!-- web: skip -->
- **Validation:** process-lifetime checks passed on macOS and Linux; the repeatable Linux check is saved in `scripts/test-snu-linux-lifetime.sh`. Windows process lifetime and browser-backed ServiceNow execution were not validated by the Linux container checks. <!-- web: skip -->

## 4.10.2 (2026-10-30)

- **Know when an agent slash command has finished:** responses distinguish delivery, completion, cancellation and errors. Technical-name toggles, opened Background Scripts/XML tabs and token refreshes include their results with the updated SN Utils extension. <!-- reported-by: Arnoud Kooi / chat 2026-10-29 --> <!-- web: skip -->

- **Receive test-data fill results in your agent:** `/rnd` returns the original form, fill counts and completion, cancellation or error status with SN Utils 10.3.0.0. UI16 and Service Portal are Free; Workspace requires Pro or an active trial, with a clear license error before any fill when access is unavailable. <!-- reported-by: Arnoud Kooi / SNU0000010219 follow-up --> <!-- web: skip -->

## 4.10.1 (2026-10-28)

- **See how agents use ScriptSync:** with an updated SN Utils helper, completed agent commands contribute to daily usage totals by command, outcome and bridge. Internal retries and review polling do not add extra commands, and no request content is included. Collection follows the extension Usage Data setting. <!-- reported-by: Arnoud Kooi / chat 2026-10-27 --> <!-- web: skip -->

- **Know why a file is still in Pending Saves:** files now explain when they need Sync Now or contain newer changes after a save. Mixed queues distinguish files that will auto-sync from those waiting for approval or needing attention. Delayed notifications of recently confirmed content no longer add it back, and auto-sync settings clarify that Copilot's Keep button does not control syncing. <!-- reported-by: Michel Meyer / SNU0000010216 --> <!-- web: skip -->

- **Review batch requests consistently:** requests containing deletions require both REST write and Delete records permission, including equivalent Batch API URLs. With SN Utils 10.2.9.5, the review card lists each request and preserves accented text and other languages. <!-- reported-by: Dennis Donnelly / email 2026-10-27 --> <!-- web: skip -->
- **Preview deletions safely:** dry runs only read the target records and never delete or wait for approval. The delete permission must still be granted. <!-- reported-by: Dennis Donnelly / email 2026-10-27 --> <!-- web: skip -->
- **Honor every approval requirement:** commands with several permissions request review whenever any required permission is set to approve. <!-- reported-by: Dennis Donnelly / email 2026-10-27 --> <!-- web: skip -->
- **Get consistent deletion results:** bulk deletion reports an error with each record's outcome when any deletion fails, including when all fail. With SN Utils 10.2.9.5, approved single-record deletes read the target first and return its display value. <!-- reported-by: Dennis Donnelly / email 2026-10-27 --> <!-- web: skip -->

## `@snutils/snu` 0.6.1 (2026-10-28)

- **Delete records by query:** the CLI and MCP tools accept a query and limit, offer a read-only preview, and report an outcome for every record. Any failed deletion returns an error with the individual outcomes. Single-record deletes return the target's display value. <!-- reported-by: Dennis Donnelly / email 2026-10-27 --> <!-- web: skip -->
- **Apply the same deletion protections in both hosts:** the standalone bridge includes the batch permissions, safe dry runs and approval fixes described above. The expanded review preview and consistent approved-delete results require SN Utils 10.2.9.5. <!-- reported-by: Dennis Donnelly / email 2026-10-27 --> <!-- web: skip -->

## 4.10.0 (2026-10-26)

- **Agent API: download an attachment to a file.** `download_attachment` saves one attachment (up to 50 MB) in the workspace and returns its path, size, type and checksum, never the file itself, so a binary file stays out of the agent's context. A file appears only once it has arrived complete, and an existing file is replaced only with `overwrite: true`. Needs SN Utils 10.2.9.0; an older helper tab answers `E_UNSUPPORTED_HELPER`.
- **Agent API: delete an attachment** with `delete_attachment`, through the Attachment API. It uses the Delete records permission and its review; `dryRun` only shows what would be deleted.
- **Agent API: `query_records` checks field paths before it runs.** ServiceNow ignores a condition on a field that does not exist and returns unfiltered rows. Every path in the query, the requested fields and the sort order is now checked against the table, including dot-walks, `ref_` casts and related-list blocks. A wrong path fails with `E_INVALID_QUERY`, one that cannot be checked with `E_QUERY_UNVERIFIABLE`, and the query does not run. Pass `validate: false` to skip the check. A query that silently returned the wrong rows before now fails instead.
- **Agent API: clearer background script results.** `run_background_script` also returns `stdout` (your `gs.print` lines), `errors`, `warnings`, `logLines`, `status` and the `executionId` of the run. `output` is unchanged.
- **A background script no longer runs twice behind an "unauthorized" error.** After a session-token refresh it is run again only when the instance provably did not run it, and a timeout on that second run is reported as a timeout.
- Agent instructions v31: explicitly save the intended changes, use the save's verification result, and read back separately only when the save is not already verified. Respect queue/review boundaries and distinguish local saves from verified remote writes. Includes the new commands and guidance to keep binary files and large results out of the agent's context. MCP agents receive the same guidance to avoid duplicate reads. Open workspaces get the refreshed instructions on the next activation.

## `@snutils/snu` 0.6.0 (2026-10-26)

- **Hardened agent input handling:** updated validation and networking dependencies while preserving record field values and rejecting invalid or oversized batches before they reach your instance.

- **`snu_download_attachment` / `snu attachment download`** saves one attachment (up to 50 MB) to a workspace file and returns its path, size, type and checksum, never the contents. `--out <path>` picks the file, `--overwrite` replaces an existing one. Needs SN Utils 10.2.9.0.
- **`snu_delete_attachment` / `snu attachment delete`** removes an attachment through the Attachment API under the Delete records permission; `--dry-run` only shows what would be deleted, `--confirm` executes.
- **`query_records` checks field paths before it runs** (same rules as the VS Code host): an unknown path fails with `E_INVALID_QUERY`, one that cannot be checked with `E_QUERY_UNVERIFIABLE`; `validate: false` skips the check.
- **`run_background_script` returns structured results**: `stdout`, `errors`, `warnings`, `logLines`, `status` and `executionId` next to the unchanged `output`, and a script is never run twice behind an "unauthorized" error.
- **`update_record` verifies persistence** with a separate read after PATCH. Only matching content returns `updated: true` and `verified: true`; mismatches, unreadable fields and failed reads return `E_COMMAND_FAILED` with `details.writeAcknowledged: true`, so an agent inspects the saved state instead of blindly retrying. The MCP server instructions tell agents to reuse that verification instead of reading the record again.

## 4.9.21 (2026-10-22)

- **The What's New panel shows this release's notes again.** After updating to 4.9.20 it showed the `@snutils/snu` 0.5.1 entry instead of the 4.9.20 notes; the panel now picks the section of the installed version.

## 4.9.20 (2026-10-22)

- **Record history & compare** opens from the editor or Explorer context menu. Inspect saved versions and customer updates, see the recommended baseline, and compare in the native diff editor without changing your file or instance. History inspection and recommended comparison are free; selecting a baseline or comparing all synced record fields requires Pro or an active Trial.
- History loads metadata first, reads snapshot payloads on demand, and reuses them for panel actions. Permission failures explain which history source is unavailable.
- **Agent API: a "Verify a change end to end" loop in the browser-debug skill (Pro / Trial).** After a write that changes browser behaviour, the agent syncs, captures console and network, reproduces the behaviour in a test tab, reads the form, screenshots, and reports evidence instead of confidence; without Pro it states what was not checked. Open workspaces get the refreshed skill on the next activation.

## `@snutils/snu` 0.5.1 (2026-10-22)

- **`update_record` now rejects a `fields` object instead of reporting success and writing nothing** (#166). Use `update_record_batch` for several fields; `update_record` takes `field` and `content`.

## 4.9.19 (2026-10-19)

- **The generated `snu-*` skills now load in tools with a strict YAML frontmatter parser, such as Google Antigravity.** The `description` in each `agentrules/skills/*/SKILL.md` is quoted, so the colons in it no longer break the frontmatter. Open workspaces get the refreshed skills on the next activation.

## `@snutils/snu` 0.5.0 (2026-10-19)

- **Find and gracefully stop an editor-hosted bridge from another folder.** When the global connection file is missing, `snu` can recover the workspace connection from the running bridge. `snu stop` and `snu restart` then ask VS Code or Cursor to release or restart the bridge without closing the editor.
- **Create or update up to 200 records in one call** with `snu record create-many` / `snu record update-many` and the `snu_create_records` / `snu_update_records` MCP tools. One review covers the whole batch, every row reports `succeeded`, `failed`, `not_attempted` or `unknown`, and rows that succeed are not rolled back. `--dry-run` checks the rows without writing.
- **Collect a batch after a lost answer** with `snu batch result <batchId>` / `snu_get_batch_result`, also after the call timed out or was approved later.
- **MCP errors now include their details**, such as the per-row outcomes and `batchId` of a partly written batch, so an agent can retry only what did not succeed.
- **`snu query` and `snu record get` (and their MCP tools) return the same values as VS Code:** stored values, with dates in UTC instead of your display time zone and choices as their stored value (`state` is `2`, not `In Progress`). Deleting a record that is not there now fails with `E_NOT_FOUND`.
- **Learn how a table or catalog item is built before creating one** with `snu type analyze` / `snu_analyze_artifact_type`: a read-only profile of existing ones on the instance, saved and reused while fresh.

## 4.9.18 (2026-10-19)

- **Agent API: learn how tables and catalog items are built here before creating one.** `analyze_artifact_type` samples existing ones and reports what recurs, what the platform creates for you, what you must add yourself (a table created through the API gets no role or ACLs), which choices to ask about, and what its scan could not see. Read-only; the profile is saved in the workspace and reused while the instance has not changed.
- **Agent API: write many records with one review.** `create_records` and `update_records` take up to 200 rows for one table, raise one review in the helper tab instead of one per record, and return an outcome for every row; rows that succeed are not rolled back. `get_batch_result` collects a batch after a timeout or a dropped connection. In review mode the batch waits in Pending Saves as one rows file you can edit before syncing. Needs SN Utils 10.2.8.0 or later.

## `@snutils/snu` 0.4.1 (2026-10-16)

- Released with sn-scriptsync 4.9.17. No changes to the CLI or MCP tools.

## `@snutils/snu` 0.4.0 (2026-10-08)

- **`snu search` and the `snu_code_search` MCP tool find code again.** Every search failed with "Search term must be at least 2 characters", whatever the term (#164).
- **`snu negotiate` reports what the connected host supports**, with client, bridge and helper versions. Standalone health and negotiation now share a complete command list.
- **Update several fields on one record** with `snu record update-batch` / `snu_update_record_batch`, using one PATCH and returned field values. Read-only `sys_scope` is stripped with a warning.
- **Attach a workspace file** with `snu attachment upload` / `snu_upload_attachment`. MIME types are inferred from file extensions; file input rejects paths outside the workspace and symbolic links.
- **Collect approval outcomes** with `snu review result` / `snu_get_review_result`. Standalone reviews return immediately, report approved commands as running, and retain results for 10 minutes after completion. Direct API callers can keep blocking behavior with `params.awaitReview: true`.
- **Create artifacts from a JSON file or stdin**, with scope documentation matching the current session behavior. MCP accepts `fieldsFile` for artifact creation and batch updates.
- MCP now exposes the existing auth-status, pull-records and pull-scope tools as well, bringing the tool list to 26.
- Added CLI, MCP, review lifecycle and cross-host request/permission regression checks.

## 4.9.17 (2026-10-16)

- **Pending Saves keeps a file until the instance confirms the save.** A file now shows as syncing while the helper tab waits for the instance, and leaves the panel only on a confirmed save. A refused save (expired session, ACL, rejected in the helper tab) stays, held, with the reason; so does a save that gets no answer within 30 seconds or when the helper tab disconnects. An edit made while a save is in flight is never removed by that save's answer, and a second push of the same record waits for the first. Needs the SN Utils release after 10.2.7; an older helper tab cannot confirm saves and the panel says so once.
- `get_sync_status` also returns `syncingFiles` and `syncingCount`.

## 4.9.16 (2026-10-08)

- Attachment file input now checks directory boundaries and rejects symbolic links, matching the standalone host.
- `negotiate` also returns the ScriptSync extension version.

## 4.9.15 (2026-10-06)

- **Only Ctrl+S / Cmd+S with focus in the file editor syncs it to the instance.** Saves from Save All, a rename across files, VS Code auto save or another extension now wait in Pending Saves until you sync them there, and are never auto-synced or flushed by an agent. A rename touching files of several instances no longer pushes them all (SNU0000010184).
- **Keep Ctrl+S / Cmd+S local if you prefer:** turn off "Ctrl+S / Cmd+S syncs the file" in Settings to save locally and sync only from Pending Saves. Rebound your Save key or use a Vim extension? Bind it to **sn-scriptsync: Save & Sync**.

## `@snutils/snu` 0.3.10 (2026-10-01)

- **`snu sdk pull` and `snu sdk deploy` work on Windows when your user name contains a space.** The paths passed to the ServiceNow SDK are now quoted.
- Updated `ip-address` and `fast-uri` to versions without known vulnerabilities.

## 4.9.14 (2026-10-01)

- **Saving a synced file works again when a NOW SDK project sits above it.** A `now.config.json` in your workspace, instance or scope folder no longer makes ScriptSync skip your Script Includes, Business Rules and other synced files without a word (SNU0000010187).
- **Saving a NOW SDK source file tells you once that it is not synced field by field,** with a Deploy button, instead of doing nothing.
- **NOW SDK pull works on Windows when your user name contains a space.** The paths passed to the ServiceNow SDK are now quoted, so the pull no longer fails or splits the temp folder path.
- **The NOW SDK view checks the instance quietly:** a change check it starts by itself (view shown, reconnect) no longer shows as a failed download in the helper tab.

## 4.9.13 (2026-09-30)

- **Background scripts stop promptly when automatic token refresh is declined.** With SN Utils 10.2.5.5, an agent's token refresh follows the helper's per-instance setting and 20-hour window after a manual `/token`, and only ever targets the script's own instance.

## `@snutils/snu` 0.3.9 (2026-09-29)

- **An approved command gets its own 5 minutes to run,** counted from the approval, instead of what was left of the review window.

## `@snutils/snu` 0.3.8 (2026-09-28)

- `snu sdk pull` on Windows no longer empties the project's `node_modules` when it cleans up, also with `--dry-run` (#161).
- `snu sdk deploy` and `snu sdk pull` on Windows accept a project path whose drive letter differs in case from the workspace, like `C:\` versus `c:\`.

## 4.9.12 (2026-09-29)

- **`get_review_result` reports "approved, running" for every approved command,** such as a background script or record update, instead of still saying it awaits approval while the command runs (#163).
- **An approved command gets its own 5 minutes to run,** counted from the approval. A script approved near the end of the review window no longer times out while it runs.

## 4.9.11 (2026-09-28)

- **NOW SDK agent commands on Windows accept a project path with a differently cased drive letter.** `C:\Users\...` no longer fails with "projectPath must be inside c:\Users\...".

## 4.9.10 (2026-09-28)

- **Pulling a NOW SDK app on Windows no longer empties the project's `node_modules`,** also with a dry run. Before, the SDK could disappear until you ran `npm rebuild` or `npm install` (#161).

## `@snutils/snu` 0.3.7 (2026-09-28)

- `snu_sdk_deploy` under an **Approve** gate asks for confirmation once, in the helper's install modal, instead of showing a review card first (#162).

## 4.9.9 (2026-09-28)

- **`sdk_deploy` under an Approve gate asks once.** The helper's install modal is the only confirmation; the extra review card is gone. The gate still has to be granted (#162).
- **A long-running approved command no longer loses its result.** `get_review_result` keeps the result for 10 minutes after the command finishes, reports "approved, running" while it executes, and no longer tells the agent to re-issue a write it cannot find (#162).

## `@snutils/snu` 0.3.6 (2026-09-28)

- Detect platform choice additions, edits and removals when checking a NOW SDK deploy, including separately packaged choice lists, translations and dependent choices. Respect the SDK's replace versus merge behavior when deciding which changes a deploy would overwrite.
- Keep choice changes pending after a pull when their Table or ChoiceSet source disables synchronization, so the next deploy continues to warn about them.

## 4.9.8 (2026-09-28)

- Detect platform choice additions, edits and removals in NOW SDK apps, including choice lists packaged separately from other records. Comparisons ignore XML ordering and record history, preserve translations and dependent choices, and respect the SDK's replace versus merge behavior when checking a deploy. The standalone CLI and MCP bridge use the same check.
- Use **Keep local version** consistently in the NOW SDK sidebar and Fluent editor. A disconnected helper shows the last instance check as cached, without a green current-status indicator.
- Open a changed choice list on the instance from the sidebar. Accept uses the SDK's choice conversion and leaves changes pending when their source disables synchronization.

## `@snutils/snu` 0.3.5 (2026-09-26)

- **Deploy and pull NOW SDK (Fluent) apps from the command line and AI agents (Pro/Trial, beta).** `snu sdk deploy` builds the project with its own SDK and installs it with your browser session after you confirm in the helper tab; it stops when the app changed on the instance since the last deploy or pull, or when that check cannot run, unless you add `--force`. `snu sdk pull` brings instance changes into the source when git can show and undo them (`--dry-run` lists them). No separate SDK login or OAuth setup. MCP tools `snu_sdk_deploy` and `snu_sdk_pull`. Needs SN Utils 10.2.5.0.

## 4.9.7 (2026-09-26)

- **Deploy NOW SDK (Fluent) apps from VS Code (Pro/Trial, beta).** Right-click `now.config.json` and choose **Deploy NOW SDK app to instance**, or run it from the Command Palette. ScriptSync builds and packs the app with the project's own SDK (4.1 up to 4.x), and SN Utils installs it with your browser session after you confirm in the helper tab, flows included. No separate SDK login or OAuth setup for build and deploy. An app deploys to and pulls from one instance; **Change NOW SDK app instance** switches it. Scoped custom apps only: configuration projects, Store apps and global apps are refused with a pointer to `now-sdk install`. Requires SN Utils 10.2.5.0.
- **A deploy warns before it overwrites changes made on the instance.** When someone changed the app on the instance since your last deploy or pull, you see which records and fields and choose Pull first or Deploy anyway. When the check cannot run, you are asked before deploying without it.
- **New NOW SDK App view in the ScriptSync sidebar,** shown only in workspaces with a NOW SDK project: the linked instance, records changed there since your last sync (with Pull), files edited since the last deploy (with Deploy), when you last deployed and pulled, and everything in the app: click a record to open its definition in your source, or its globe to open it on the instance.
- **Accept a change made on the instance into your NOW SDK project (beta).** In the NOW SDK App view, click a changed record to see what changed, then Accept: converted records are pulled, content built from a source file (like a UI page from `src/client`) is patched into that file, and fields the SDK has no property for go into `$override`. Unsaved editor work is kept, and a change leaves the list only once a build produces the instance version. Dismiss keeps your source version.
- **Work with instance records from the Fluent source.** Right-click a definition in a `.now.ts` file to open its record on the instance, and a definition that changed there shows the change above it with Compare, Accept and Keep mine. Tables, columns, roles and UI pages resolve too.
- **NOW SDK apps in the status bar.** With a file of the project open, the status bar shows the app and its instance; click for Deploy, Pull, Change instance, docs and feedback; it spins while a deploy or pull runs. `Ctrl+Alt+U` (`Ctrl+Cmd+U` on macOS) deploys. The editor right-click menu offers Deploy and Pull there, and hides the classic sync commands that do not apply to NOW SDK files.
- **New `sdk_deploy` and `sdk_pull` Agent API commands** for the same deploy and pull from an agent. The user still confirms every install in the helper tab, and agent requests are blocked while agents are paused.
- **Pull instance changes into a NOW SDK app (Pro/Trial, beta).** Right-click `now.config.json` and choose **Pull instance changes into NOW SDK app**. SN Utils downloads the app with your browser session and the project's own SDK converts it into Fluent. In a git project the changes land straight away for review in Source Control, with Undo in the notification (which also lists the instance changes again); otherwise, or when the affected files have uncommitted edits, you pick the files to copy in after looking at their diffs.
- **Files of a NOW SDK project are never synced as single fields**, also when the project sits inside the sync folder.

## `@snutils/snu` 0.3.4 (2026-09-23)

- **New `snu permissions`.** Shows each standalone permission gate, its value and where it comes from (default, settings file, environment), and whether the running bridge still needs `snu restart`. `snu permissions set browserDebugger on` writes `~/.sn-scriptsync/settings.json` for you, so the Browser Debugger no longer needs a hand-made JSON file; `unset` removes a key again. CLI only, never an MCP tool. Error messages and the tool descriptions now point at the command.

## `@snutils/snu` 0.3.3 (2026-09-23)

- **`snu update` on Windows no longer prints Node's `DEP0190` deprecation warning.** The update runs as one fixed command line; nothing else changed. Same for `snu setup --client claude-code`.
- **A screenshot that needs the icon click now says how to avoid it.** When the connected SN Utils is the Debug edition with Pro, the `E_SCREENSHOT_PERMISSION` error explains that the Browser Debugger permission for snu (`SNU_ALLOW_BROWSER_DEBUGGER=1`, or `"browserDebugger": true` in `~/.sn-scriptsync/settings.json`) lets the capture go through the Chrome debugger without the click; the tool description says so too. The permission is separate from the VS Code setting and stays off by default.

## `@snutils/snu` 0.3.2 (2026-09-23)

- **The standalone bridge reports its version.** `snu doctor` shows a Bridge line with the `@snutils/snu` version that is serving, the health endpoint carries it as `bridgeVersion`, and the bridge tells the SN Utils helper tab in its hello. Lets a helper tab or agent tell an outdated bridge from an updated one.
- **`snu update` names the manual command when the automatic update cannot run.** A failure now ends with `npm install -g @snutils/snu@latest` instead of a bare error code.

## `@snutils/snu` 0.3.1 (2026-09-23)

- **Fixed: `snu update` failed on Windows with `spawn EINVAL`.** Node no longer runs npm's `.cmd` shim without a shell, so the updater (and `snu setup --client claude-code`) now go through one on Windows. Until you have 0.3.1, update by hand with `npm install -g @snutils/snu@latest`.

## 4.9.6 (2026-09-23)

**Standalone `snu`: screenshots work, the debugger is used when allowed, and update set or scope switching gets its own tool (`@snutils/snu` 0.3.0).**

- **Fixed: `snu_take_screenshot` and `snu screenshot` timed out in standalone mode.** The bridge sent the helper tab an action name it does not handle, so every capture waited 70 seconds and failed with `E_TIMEOUT`. The MCP server and CLI now capture through the same path as VS Code, save the PNG under `screenshots/` in the workspace and return its path. With the Browser Debugger permission on, a tab without a screenshot grant is captured through the Chrome debugger (SN Utils Debug edition + Pro) instead of asking for an extension-icon click.
- **Fixed: `snu_get_context` reported `E_PRO_REQUIRED` for the debugger on Pro licenses.** The standalone bridge showed a placeholder instead of the helper's real state. It now derives debugger availability from the connected build and license, so a regular build says the debugger is not in this build and a Debug edition without Pro says Pro is required.
- **New `snu_switch_context` MCP tool and `snu switch <updateset|application|domain> <sys_id>`.** Switches the session's update set, application scope or domain through the picker API the ServiceNow header uses, with no form driving, and reloads one open tab unless told not to. The VS Code host already had `switch_context`; the standalone bridge now matches it.
- **Agent-driven tabs stay in the background.** `navigate`, `set_field`, `run_ui_action`, `click_element`, `run_slash_command` and `take_screenshot` no longer bring the tab in front of what you are doing; pass `focus: true` to show the page. Screenshots come forward for the capture and switch back. Requires SN Utils 10.2.4.5.

## 4.9.5 (2026-09-19)

**Scope loads that adapt to the instance, and clearer CLI and session errors (`@snutils/snu` 0.2.12).**

- **Scope loads continue past short or empty pages caused by access controls (#160).** Paging follows ServiceNow response headers in the editor and CLI. Requires the updated SN Utils helper; older helpers now report unverified completion instead of claiming a complete load.
- **Scope loads discover fields on the connected instance.** Script fields and inherited fields on newer or custom tables come from the live dictionary. Bundled definitions remain a fallback with explicit warnings. Results distinguish unsupported tables, empty fields, unreadable fields and incomplete downloads.
- **Unreadable fields no longer clear existing local files.** The CLI and Agent API preserve local content when ServiceNow omits a field from its response.
- **Sessions come back on their own after a restart.** The bridge names itself to the SN Utils helper tab, which refreshes session tokens automatically when it reconnects to a bridge you already sent a `/token` to. Restarting an agent, reloading the helper tab or waking the laptop no longer needs a new `/token`. Requires SN Utils 10.2.3.5 and an open tab of the instance. Both hosts refuse WebSocket connections from web pages, including sandboxed pages. The shared bridge identity stays private and stable when hosts start simultaneously.
- **Two helper tabs no longer replace each other every second.** A helper tab that was just opened still takes over, and the replaced tab is told why. Its automatic reconnects are turned away while another helper tab is live, so tabs in separate Chrome profiles stop fighting over the connection. Requires SN Utils 10.2.3.5 for the standby behaviour.
- **`snu doctor` reports the bridge identity.** A missing, invalid or non-private identity file is explained with the step to fix it, since automatic session refresh stays off without one. The id itself never appears in the report.
- **Session checks say what is wrong instead of "retry".** A missing token, a hostname the helper tab has not approved, or an address the browser cannot reach now come back with the exact step to take, including when the OnPrem build is needed. An unknown instance name lists the instances that are connected, which helps when one instance is reached through two hostnames.
- **`snu serve`, `status`, `stop` and `restart` reject mistyped options.** `snu serve --p 1979` now stops with a hint for `--port` instead of starting on the default port. A non-default `--ws` port prints a warning, because the SN Utils helper tab only connects on 1978.

## 4.9.4 (2026-09-10)

**Complete large scope loads and keep helper reconnects reliable (`@snutils/snu` 0.2.11).**

- **Fixed: a reconnect could invalidate the new helper session.** The replaced socket's delayed close and messages can no longer clear the active helper's permissions, instance list, or pending requests. Requests belonging to the old session fail immediately on replacement; new requests go only to the current open helper.
- **Unresponsive helper connections are detected automatically.** Both the VS Code extension and standalone `snu` host send WebSocket pings every 30 seconds and disconnect a helper that does not answer by the next check. Timers are removed on replacement, disconnect and shutdown.
- **Fixed: the CLI repeated the API wording when several instances matched.** `E_INSTANCE_REQUIRED` told you to pass `"instance"` in the request, which is the HTTP contract, not the terminal; `snu` now says which instances are known or live and shows the runnable form, e.g. `snu -i ven08329 query incident`. A bare `instance:<name>` positional was never a flag and was sent as the query.
- **Fixed: Load Scope skipped entire tables in large applications (#160).** The initial application-file discovery now loads every page before building the scope tree and requesting scripts. Previously, a truncated discovery response could omit tables such as catalog client scripts while still reporting success.

## 4.9.3 (2026-09-08)

**Pull a whole application to disk in one call, and Load Scope no longer stops at 100 records per table (`@snutils/snu` 0.2.10).**

- **New `pull_scope` command (SNU0000010158).** One call pulls every scriptable artifact of an application scope into the canonical `<instance>/<scope>/<table>` layout with `_map.json` tracking, so an agent works from local files instead of fetching artifacts one by one. It discovers which tables the application uses, pages each one past the Table API limits, reports per-table counts and the tables it skipped, and can be re-run to refresh. Available on both hosts and in the CLI as `snu pull-scope <scope>`; MCP tool `snu_pull_scope`. Transport API v10, instructions schema v24.
- **Fixed: Load Scope silently stopped at 100 records per table.** The VS Code Load Scope button now pages through every table and the completion message reports how many records and tables were loaded.
- **Fixed: `snu pull <table>` never sent the table.** The CLI had no positional mapping for `pull`, so the documented `snu pull sys_script "query"` failed with `E_INVALID_PARAMS`. It now maps the table and query, and both `pull` and `pull-scope` are listed in `snu --help`.

**An error on one instance no longer fails every instance in the workspace.**

- **Fixed: a helper-tab error on one instance was relayed to every instance folder (#159).** A ServiceNow error reported through the helper tab (a rejected synced-file save, for example) wrote the same `_last_error.json` into every instance folder in the workspace and rejected every pending Agent API call, so a failure on `dev` surfaced as a failure on `test` and `prod` too. The helper tab now tags each error with the instance it came from, and the extension writes the error file and fails pending calls for that folder only; `get_last_error` also returns which instance the error belongs to. Requires SN Utils 10.2.2.5 or later in the browser; an older helper tab keeps the previous every-folder behaviour so no error is lost.

## 4.9.2 (2026-09-04)

**The newest helper tab always wins the bridge, and a `/token` refresh is confirmed when the snu daemon owns it (`@snutils/snu` 0.2.9).**

- **Fixed: a stale helper tab could lock out a new one.** Reconnecting, reloading the helper tab, or opening it in another window used to be refused with a "Max connection" close while the old socket lingered. The bridge now evicts earlier connections so the newest tab takes over.
- **Fixed: `/token` gave no confirmation against the snu daemon.** Pushing a session token from the slash palette refreshed the daemon silently; the helper tab now logs the refresh confirmation as it already did for the VS Code host.

## 4.9.1 (2026-09-01)

**Updating an existing record is now a gated write, and the two versions both called `apiVersion` now have their own names (`@snutils/snu` 0.2.8).**

- **Fixed: `update_record` and `update_record_batch` bypassed the per-instance security gates (#158).** `update_record` was classified as a write but carried no gate, and `update_record_batch` was missing from the policy switch entirely, so it was classified as a *read*. On an instance where creating a record was held for approval, an agent could still overwrite fields on every record that already existed — the larger blast radius of the two. Both commands now carry a new **`updateRecords`** gate (`sn-scriptsync.updateRecords.enabled`, `SNU_ALLOW_UPDATE_RECORDS`, or the per-instance grant in the SN Utils helper tab), on by default. Where nothing sets it — including every helper build that predates it — it follows `createArtifacts`, so an instance set to `approve` now holds updates for review exactly as it holds creates, and one set to `off` refuses them. Grant `updateRecords` explicitly to separate the two decisions.
- **Fixed: two more write paths ran on a locked-down instance.** `upload_attachment` and `run_ui_action` were both classified as ungated, so an instance that refused every other write still accepted a file onto any record, and still let `navigate` → `set_field` → `run_ui_action('sysverb_update')` commit the open form — a complete write path with nothing on it, and the one the agent instructions already tell agents not to use for data writes. An upload now carries `createArtifacts` (it inserts a `sys_attachment` row, so it is a create like the rest), and `run_ui_action` carries `updateRecords`. Every UI verb is gated, not just the ones whose names look like writes, because a custom action's name says nothing about its effect; the existing delete-verb escalation to `deleteRecords` still applies on top and is not satisfied by `updateRecords`.
- **Fixed: an agent could opt itself out of review mode.** `__review_bypass` is the host's own marker for replaying a write the user has already approved in the Pending Saves queue, but it was accepted from anyone: a caller that set it on `update_record` skipped the queue entirely. It is now stripped from every request that arrives over a transport and honoured only for the extension's own replay.

- **The agent connect snippet now points at the CLI instead of raw HTTP.** Copying the connect instructions used to hand an agent port-file discovery, a token header and a curl example — everything needed to hand-roll requests, and nothing that would validate them. It now names `@snutils/snu`, its one-line setup, and `snu context --json` as the first call, so an agent gets argument checking, review gating and structured errors by default. The raw HTTP contract is unchanged and still fully documented at `/api/instructions`.
- **The transport version and the instructions schema version no longer share a name.** One word, `apiVersion`, covered two unrelated numbers: the version of the HTTP/WebSocket contract reported by the bridge, and the schema version stamped into generated agent instructions. They are now `transportApiVersion` and `instructionsSchemaVersion`. **Nothing breaks:** `apiVersion` remains in the health response as an alias for older CLIs, and the extension keeps recognising instruction blocks written with the old marker permanently — a workspace whose `CLAUDE.md` carries `SN-SCRIPTSYNC:BEGIN apiVersion=N` is refreshed in place, never given a second block.
- **New `negotiate` command** answers what you are connected to in one response: transport version, host kind, extension version, connected SN Utils build and licence, and the authoritative list of commands that bridge supports. Checking that list beats discovering a missing command through an error mid-task.
- **An unsupported command now names what to upgrade.** `E_UNKNOWN_COMMAND` said the fix was to update either the extension or `@snutils/snu`, leaving the caller to work out which was serving. It now names the actual host and its version.

## 4.9.0 (2026-08-31)

**Accurate instance selection and honest post-approval failures (`@snutils/snu` 0.2.7).**

- **Fixed: `auth_status` confused remembered workspace folders with live helper instances (#156).** With several historical instance folders and one live helper session, the command now selects that single live match. If it still needs a target, `E_INSTANCE_REQUIRED` says whether the ambiguity is between helper-connected instances or merely known workspace folders and returns both lists in `details`. The VS Code and standalone `snu` hosts now use the same distinction.
- **Fixed: an approved command that failed during execution was reported as rejected by the developer (#157).** `E_USER_REJECTED` is now reserved for an actual Reject decision. A failure after approval returns `E_COMMAND_FAILED` with the available ServiceNow status, detail, and response attached, including for `delete_record` cross-scope failures.

## `@snutils/snu` 0.2.6 (2026-08-29)

**CLI-only release; the sn-scriptsync extension stays at 4.8.9.**
- **Fixed: `snu doctor` asked the browser about instances it was not connected to.** It listed every instance folder in the workspace and ran a session check against each, so instances you had synced in the past but were not currently connected to were probed anyway — each one making the SN Utils helper tab log "Unknown source ... please run /token from the instance to approve or block". The diagnostic produced the noise it was meant to report. It now checks only the instances the helper is actually connected to, lists the remaining folders as what they are, and no longer counts them as problems.

## 4.8.9 (2026-08-29)

**Six broken CLI commands fixed, one bridge owner per machine, honest session health, and creates that never guess an application scope (`@snutils/snu` 0.2.5).**
- **Fixed: six `snu` commands failed on every invocation in 0.2.3.** `record delete`, `browser form`, `browser set`, `browser action`, `browser nav` and `screenshot` all exited with `The "options.<name>.short" property must be of type string` before reading a single argument, whether or not you passed the flag. Any command whose options have no short form was affected.
- **Fixed: ScriptSync could throw `command 'extension.syncNow' already exists` and half-start.** Editor commands and views are now registered once when the extension activates rather than on every server start, so a status-bar double-click, the Enable command, a window reload, or a second editor window activating on the same workspace no longer aborts the start with listeners already bound while the status bar says "Running".
- **A start that cannot bind now reports failure instead of claiming success.** The WebSocket bind is awaited, so a port conflict or a partial startup where only one of the two ports comes up ends in a clear message rather than a bridge that looks running and is not.
- **Only one editor window hosts the bridge.** A window that finds a healthy bridge elsewhere stays a client and says so, with a "Take over here" action that asks the current owner to release the ports first. Ownership is pinned to the process identity and a heartbeat, so a stale registration left by a crashed or rebooted host no longer looks live — and a live one is never taken by accident.
- **`snu stop` and `snu restart` can now recover an editor-hosted bridge.** Previously they refused and left you to find and kill the extension-host process by hand. They now ask the owning window to release or cycle the bridge; no signal is ever sent to an editor process.
- **A wedged bridge no longer holds its registration forever.** Ownership is proven by the bridge answering its health endpoint, not by its process still existing, so a host whose listener has hung can be taken over instead of leaving the bridge unreachable but "owned".
- **Fixed: `snu artifact create` filed artifacts into Global regardless of the active application.** The create wrote `sys_scope: global` into the record, overriding whichever application was active. Omitting `--scope` now leaves the field alone so the instance applies your current application, exactly as creating the record in the UI does.
- **Fixed: an unknown `--scope` created the record anyway instead of failing.** A scope name that does not exist on the instance is now refused; it is resolved against `sys_scope` on the instance rather than from a local cache that is empty in a fresh workspace and cannot tell that an instance was cloned.
- **Creates now report where the record landed.** `requestedScope`, `effectiveScope` and the resolved scope sys_id come back with the result, plus a warning when no scope was given, so placement is verifiable at the call site instead of at commit time.
- **`snu context` no longer reports "Connected and ready" when ServiceNow has rejected the session.** Readiness used to be inferred entirely from local state — bridge up, listener up, helper tab attached — all of which stay true while every operation returns 401. A bounded read-only probe now answers the one question that matters, and the context report breaks out each link separately. A 403 is treated as authenticated: an ACL refusing a row is a different problem from an expired session.
- **New `snu auth status`** verifies the session for an instance, returning `AUTH_OK`, `AUTH_EXPIRED`, `AUTH_MISSING`, `HELPER_DISCONNECTED` or `INSTANCE_NOT_FOUND` instead of a generic 401. `snu auth refresh` explains the `/token` steps, since only you can refresh a session from the browser.
- **New `snu doctor`** collects versions, port descriptors, listeners, ownership, instance sessions and capabilities into one report, and names the actual problem — a stale descriptor, a healthy-but-unregistered bridge, a port held by something that is not serving, two workspaces claiming the bridge. It carries no tokens, session material or settings files.
- **MCP clients no longer stop each other's bridges.** Startup treated "discovery failed" as "no bridge exists", but discovery fails when the port descriptor is missing or stale — so a healthy bridge belonging to another MCP client was replaced. A running bridge is now proven by its health endpoint, and only a port that answers nothing may be reclaimed.
- **A wedged editor-hosted bridge can be taken over.** Holding the port was previously treated as owning it, so a window whose bridge had stopped answering blocked every other window with no way out but killing a process by hand. An owner that is demonstrably not serving now offers an explicit force-stop; a healthy one is still protected and still points you at the window that has it.
- **Fixed: a takeover left the bridge on a fallback port.** Port conflicts were resolved after the HTTP server had already bound, so a takeover lost port 1977 to the process being displaced and served on an ephemeral port until the next restart. Conflicts are now resolved before anything binds.
- **`snu status` reports the host again.** An editor-hosted bridge showed `Host: unknown`; health now carries `hostKind`, the extension version and the workspace root.
- **Standalone bridge port files are written owner-only (0600).** They carry the bridge auth token and were previously left at the default permissions.

## 4.8.7 (2026-08-28)

**Self-healing bridge discovery and a quieter helper tab (`@snutils/snu` 0.2.3).**
- **`snu artifact create --scope` now works without VS Code, and `snu record create` gains the same option:** pass a scope name or sys_id (names are resolved on the instance, and an unknown name errors instead of silently creating in global) and the insert runs in that application scope.
- **A bridge whose port registration is deleted now heals itself:** ScriptSync re-asserts `~/.sn-scriptsync/agent-port.json` and the workspace port file on every helper (re)connect and on a once-a-minute heartbeat. Older ScriptSync builds in a second editor window blindly delete the global file on their own start/stop, which left a perfectly healthy bridge undiscoverable (`E_BRIDGE_NOT_FOUND`) from any other directory; a port file owned by another live bridge is still left alone.
- **Quieter helper tab on connect:** the "New in ScriptSync ... Get the SN Utils Debug edition" promo row is gone (the debugger pointer now only appears when an agent actually needs it), and the version banner is a single concise line about the active Agent Bridge. Debug edition users keep their short connection confirmation.
- **`snu status` gives accurate advice for an editor-hosted bridge:** when ScriptSync inside VS Code/Cursor holds the bridge ports but the port file is missing, status now probes the token-free health endpoint and reports "healthy, but not discoverable" with the real fix (reload the SN Utils helper tab or toggle ScriptSync in that window, and update the extension in other windows) instead of suggesting `snu stop`, which by design never touches an editor-hosted bridge. JSON mode gains `orphanKind` and `bridgeHealthy` fields.

## 4.8.6 (2026-08-27)

**Reliable port takeover for ScriptSync and the `snu` CLI (`@snutils/snu` 0.2.2).**
- **Starting ScriptSync now takes over a busy port 1978 instead of failing:** if another process still holds the port after the usual graceful handover (typically an orphaned `snu --mcp` bridge started by an AI client like Claude Desktop), a dialog names the process and offers "Stop and Take Over". ScriptSync running in another VS Code/Cursor window is never killed; you are pointed at that window instead.
- **`snu stop` / `snu restart` now work from ground truth, not just port files:** a bridge whose port file was deleted or overwritten used to survive `snu stop` ("already stopped") and break `snu restart` with `EADDRINUSE`. Both commands now find the actual listener on ports 1978/1977, stop it when it is an snu bridge (graceful first, then hard), and `snu status` reports such an orphaned holder. A process that is not recognizably an snu bridge is only stopped with `--force`; a VS Code-hosted bridge is never touched.
- **ScriptSync no longer deletes another live bridge's port registration:** starting or stopping the extension used to remove `~/.sn-scriptsync/agent-port.json` even when a running standalone bridge owned it, which is what orphaned those bridges in the first place.
- **The graceful handover now also finds a standalone bridge on a fallback port:** when the bridge's HTTP API lost the race for port 1977 and sits on an ephemeral port, VS Code reads the actual port from the port files and still asks it to yield.
- **`snu --mcp` no longer crashes when port 1978 is taken:** it reclaims an orphaned snu bridge and takes over, or continues as an MCP server without the embedded bridge instead of dying on startup.

## 4.8.5 (2026-08-25)

**Agents can create ordinary records again (`@snutils/snu` 0.2.1).**
- **New `create_record` command, `snu record create`, and the `snu_create_record` MCP tool:** creates a plain data row (incident, task, `sys_user`, CMDB CI, anything whose display field is not `name`) and returns the inserted record, so the write needs no separate read-back. It shares the **Create Artifacts** permission with the other `create_*` commands and is therefore available by default. Until now neither the CLI nor the MCP surface had a record-creation tool at all, so agents that needed one fell back to filling in the browser form.
- **New `snu rest` / `snu_rest_request`:** call any ServiceNow endpoint through the authenticated browser session, for what the typed commands do not cover (Attachment, Aggregate, Import Set, scripted REST APIs).
- **`rest_request` now works without VS Code:** the standalone `snu` bridge implements it instead of answering `E_UNKNOWN_COMMAND`, so `SNU_ALLOW_REST_REQUEST` finally controls something in standalone mode.
- **Fixed: a blocked command named a setting that does not exist.** `E_DISABLED` suggested `--allow-rest-request` (never a flag) and `SNU_ALLOW_RESTREQUEST` (never read); it now names the real variable for each gate, points at the helper tab's Agent Access tab for per-instance gates, and tells the agent to ask rather than route around the gate.
- **MCP clients now receive routing instructions** covering which tool creates which kind of record and why the browser tools are not a write path.

## 4.8.4 (2026-08-25)

- **Fixed: extension failed to activate after updating to 4.8.3** (no sn-scriptsync indicator in the VS Code status bar) — the 4.8.3 package was missing its runtime dependencies.

## 4.8.3 (2026-08-24)

- **Renamed records are now detected on push:** when a record synced earlier is renamed on the instance and pushed again, a notification shows the old and new name and offers a one-click "Rename local files" that renames the files and updates `_map.json`. Local files keep their stable name until you choose to rename, and the rename is skipped with a warning if the affected files have unsaved changes.
- **Standalone `@snutils/snu` daemon now handles ServiceNow save-icon pushes:** clicking "push to sn-scriptsync" with only the standalone daemon running writes the field to the sync workspace (same canonical paths, `_map.json` and scope resolution as VS Code) instead of being silently dropped, and the helper tab logs the save as delivered. One-way: local edits still flow back via agent commands or VS Code.
- **`pull_records` now reports instance renames:** pulling a record that was renamed on the instance keeps its stable local file name and adds a warning naming both the new instance name and the kept file name.
- **Helper tab not open now guides instead of erroring:** CLI commands print connect steps (open the instance, `/token`, keep the tab open) as a friendly notice instead of a red error, and MCP tools return the same steps as a normal message so AI agents relay them to the user rather than failing or retry-looping. JSON mode and exit codes are unchanged for scripts.

## 4.8.2 (2026-08-21)

**Agent API v9 & `pull_records` (alias: `pull_artifacts`):**
- **Bulk & Single Artifact Pulling:** Added `pull_records` to fetch records by encoded query, single `sys_id`, or `sys_ids` array and write code fields to canonical local workspace files (`<instance>/<scope>/<table>/<name>.<field>.<ext>`).
- **Canonical Mapping & Collision Handling:** Automatically registers pulled records into `<instance>/<scope>/<table>/_map.json`, preserving existing mapped filenames and suffixing colliding names with `-XXXX` sys_id hashes.
- **Folder Record Tables:** Automatically organizes multi-field folder record tables (`sp_widget`, `sp_header_footer`, `sys_ui_page`) into dedicated subdirectories.
- **Awaited Writes & Loopback Protection:** Every written file is marked as a self-write to prevent watcher echo, and writes are properly awaited before responding.
- **Empty Field Management:** Clears stale local files when remote fields become empty (action: `cleared`), while cleanly reporting untouched empty fields as `skippedEmpty`.
- **Standalone `@snutils/snu` CLI & MCP Parity:** Added `snu pull <table> [query] [--sys-id <id>] [--fields <f1,f2>] [--limit <n>]` with full MCP tool support.

## 4.8.0 (2026-08-17)

**Agent API v8 & Standalone `@snutils/snu` CLI / MCP Server:**
- **Two-Phase Human Review Protocol:** High-risk operations (`run_background_script`, `delete_record`, destructive `run_ui_action`, `delete_application`) are approved interactively in the browser helper tab: Monaco review with SHA-256 payload integrity validation, server nonces, and structured rejection feedback (`E_USER_REJECTED`). By default the API answers `E_REVIEW_PENDING` (HTTP 202) right away and the agent collects the outcome via `get_review_result`; pass `awaitReview: true` to block instead.
- **Per-instance security gates (deny-wins):** A v8 SN Utils helper publishes tri-state gates (`off` / `auto` / `approve`) per instance and owns enforcement; anything it has not explicitly granted is refused. Connected to an older SN Utils build, the VS Code settings that gated 4.7.9 (`backgroundScripts`, `deleteRecords`, `createArtifacts`, `restRequest`, `browserDebugger`) keep working unchanged, so existing setups see no behavior change.
- **Standalone `@snutils/snu` Package:** Standalone CLI, HTTP bridge daemon, and Model Context Protocol (MCP) server for terminal agents (`claude`, `cursor`, etc.) without requiring VS Code to be open.
- **Graceful Port Handover:** Seamless cooperative handover (`POST /api`, command `yield`) between the Standalone daemon and VS Code on the fixed Agent API port 1977.
- **Fixed CLI requests being cancelled after upload:** HTTP commands that wait for a browser response, including `snu schema`, no longer treat the normally completed request body as a disconnected client.
- **Fixed standalone CLI instance authentication:** the standalone bridge now retains the live `/token` instance session in memory, exposes browser-authenticated instances in `snu context`, and automatically targets the most recently connected instance. Missing sessions now ask the user to run `/token` instead of surfacing a misleading helper authentication error.
- **Fixed standalone daemon shutdown:** Ctrl+C and SIGTERM now close the bridge and exit cleanly instead of only removing the port file while leaving an invisible process holding ports 1977 and 1978.
- **Corrected npm license metadata:** `@snutils/snu` now references the SN Utils Service Terms; the incorrect MIT declaration has been removed.
- **Removed: the legacy file-based Agent API** (`agent/requests/*.json`) and its `sn-scriptsync.agentApi.fileFallback` setting; all agent flows now use the HTTP Agent API. **Changed: `get_capabilities`** now reports `apiVersion`, helper `capabilities`, and per-instance `instanceGates` instead of the old VS Code `gates` block.

## 4.7.9 (2026-08-08)

**Connecting any AI agent is now a two-line instruction (Pro):** the Agent API prefers the fixed port **1977** (falling back to an ephemeral port only if it's taken) and, with a Pro/Trial/Enterprise license connected, publishes its port + token to a well-known per-user file, `~/.sn-scriptsync/agent-port.json` (written user-only, outside cloud-synced folders), alongside the existing workspace file. Terminal agents (Claude Code, Codex) then no longer need to run from the sync workspace to find ScriptSync. In-editor and workspace agent workflows stay free via the `.vscode/` port file.

**The server documents itself:** `GET /api/instructions` serves the connect guide and core agent instructions straight from the running install (with `GET /api/skills` and `/api/skills/<name>` for the on-demand skills), so what an agent reads always matches the version that's running.

**Copy the connect instructions with one click (Pro):** new command `sn-scriptsync: Copy agent connect instructions` puts a paste-anywhere snippet on the clipboard for any AI agent's config (global CLAUDE.md, AGENTS.md, a system prompt). The same block appears as a styled card in the SN Utils helper tab's sync log at connect time, and on demand via its "Connect an agent" link. Requires SN Utils Pro, Trial, or Enterprise; the shorter connect-time capability messages now fit on a glance.

## 4.7.8 (2026-08-08)

**The Info panel's "Welcome / What's New" is now just "Settings", and holds every setting:** the page already doubled as the settings screen, but only 8 of the 13 `sn-scriptsync` settings were on it. All 13 are there now, grouped into Workspace and syncing, Agent capabilities, and Troubleshooting, including the sync folder name, external-change monitoring, the auto-sync delay, the editor context menu and debug logging. Text and number settings save when you leave the field or press Enter. What's new still appears underneath.

**Screenshots pick the best capture path themselves:** `take_screenshot` / `navigate_and_screenshot` capture via activeTab as before, but when the tab grant is missing the browser now checks concretely whether it can use the Chrome debugger instead (Debug edition + Pro + `browserDebugger.enabled`) and does so silently — the result says `capturedVia: "debugger"`. Only when neither path works is the user asked to click the SN Utils icon, and the retry window for that grant is now ~10s instead of 1.5s.

**Agents learn the connected SN Utils build at connect time:** `check_connection` now reports whether the browser side is the Debug edition (`helper.debuggerAvailable`, plus tier and the `browserDebugger.enabled` setting), so an agent knows up front whether the debugger features (full-page capture, network/console, dialogs) exist on this session.

**Debugger commands report which tab they acted on:** `capture_full_page` (and the other CDP command responses) now include the tab's `url` and `tabTitle`, so an agent can verify it captured the intended page without rendering the image.

**New `E_PAUSED` error code:** when the user pauses agent access in the SN Utils helper tab, agent commands return a clear structured refusal (HTTP 423) telling the agent to stop and ask the user to resume.

## 4.7.7 (2026-08-05)

**Hardened how ScriptSync handles incoming messages and file writes**

**A save whose application scope can't be resolved no longer disappears:** If the scope's `sys_scope` record is gone (uninstalled app, rebuilt instance) or isn't readable with your roles, ScriptSync asks the record itself for its scope and — when that comes up empty too — files it under `unknown_scope` and warns you, naming the scope sys_id. Previously the file was dropped without a word after a few retries. Applies to widgets as well.

**A message that isn't valid JSON is now reported instead of ignored:** A malformed frame from the browser helper tab used to vanish into the extension host log, making a broken sender look like a no-op.

## 4.7.6 (2026-07-29)

**Fix: Load Scope no longer floods the Pending Saves queue:** Re-fetching a scope marked every downloaded file (hundreds in a large scope) as an external pending save. Files written by ScriptSync itself are now reliably ignored by the external-changes monitor; only genuinely external edits (AI agents, git, other tools) are queued.

**Screenshots reuse open ServiceNow tabs instead of creating duplicates:** URL redirects and the automatic permission retry stay on the tab selected by the first capture attempt, opening a new tab only when that instance is not already open.

**The Debug edition gets a personal connection message:** users see the right setup status, a direct next step when needed, and an invitation to share how agent debugging works in their ServiceNow workflow.

## 4.7.5 (2026-07-01)

**Fix: saving a widget's ng-template back to ServiceNow now works (#151):** Editing a `sp_ng_template` file synced under a widget silently failed to sync (the file path wasn't recognised as a save target), so template changes never reached the instance. ScriptSync now parses these files correctly and pushes your edits back to SN.

## 4.7.4 (2026-06-26)

**Review Agent API writes before they hit the instance:** New setting `sn-scriptsync.agentApi.reviewWrites` (default **off**). When you turn it on, `update_record`, `update_record_batch` and `create_artifact` no longer push straight to ServiceNow — the proposed change is written to its real local file (`\instance\scope\table\name.field.ext`) and parked in the "Pending Saves" panel, exactly like a monitored file edit. Open it, see the diff, tweak it if you want, then approve it with the per-file ✓ (or push everything with **Sync Now**). Reject with ✕ (or "Clear All Pending") and ScriptSync undoes the staged write — it deletes a proposed new file and restores an overwritten one to its previous content, so a rejected agent change never lingers on disk or leaves the local file out of step with the instance. While review is on it holds *every* agent route, not just the API writes: a file an agent edits directly on disk is parked for approval too (instead of auto-syncing), and the agent's own `sync_now` is disabled so it can't flush the queue itself — only you approve, in VS Code. This closes the gap where AI agents (e.g. Windsurf/Devin) synced changes immediately with no chance to review. Off by default, so current setups are unchanged.

**See what an agent changed before you approve it (review mode):** Staged Agent API writes now show native diff gutter bars in the editor — open a pending file and the proposed-but-unapproved lines are flagged against the value still on the instance, with VS Code's inline "peek changes" a click away. Previously the staged write overwrote the file in place, so an open tab looked unchanged and there was nothing to diff against. Only appears while you have `sn-scriptsync.agentApi.reviewWrites` on and something staged.

**New agent skill — AI Experience (AIX):** Added an on-demand `snu-aix-experience` skill so AI agents can build and edit ServiceNow AI Experience apps on the `sys_aix_*` tables end-to-end — experiences, pages, containers, custom Lit widgets with server data scripts, left-nav menus, and record click-through. It captures the field-tested recipe and the non-obvious framework behavior: the `/aiux/<suffix>` routing and config-cache rules, why records must be created via a background script (REST returns `E_ACL`), the widget compile-metadata pattern, and the OOTB-widget / app-shell dead ends. Read on demand like the other skills. Agent instructions bumped to v15.

**Find the Debug edition build for the browser debugger:** The Welcome / What's New tab, the `sn-scriptsync.browserDebugger.enabled` setting, the `E_CDP_UNAVAILABLE` error, and the agent docs now link straight to the [SN Utils Debug edition browser build](https://chromewebstore.google.com/detail/sn-utils-debug/imjkemgdgfakdbobaoagilnoanibajeb) and spell out the two prerequisites: the debugger adapter ships only in that build (regular builds report `E_CDP_UNAVAILABLE`), and *using* it also needs active Pro, Trial, or Enterprise access (`E_PRO_REQUIRED`). Agent instructions bumped to v17.

**Capabilities highlight in the browser sync log:** When the SN Utils helper tab connects, ScriptSync now adds a highlighted row to the sync log summarising the newer Agent API capabilities (build/edit artifacts, live-form control, code search, and the Pro browser debugger) with a link to the Debug edition build, and the connect banner was refreshed from the old v4.3.0 copy to reflect them.

**Don't mistake a regular repo for the ScriptSync folder in multi-root workspaces:** Folder auto-detection now recognises a sync folder by an actual synced instance (a subfolder with `_settings.json`), not by the presence of `autocomplete/server.d.ts` — so a project that merely tracks that file is no longer picked over your real (empty/dedicated) sync folder.

## 4.6.2 (2026-06-23)

**Picks the right folder in a multi-root workspace:** ScriptSync no longer always syncs into the first workspace folder. It now targets the folder that's already a ScriptSync folder, matches your configured sync path, or is empty/dedicated — and when more than one folder qualifies it prompts you once to pick and remembers your choice (run `sn-scriptsync: Select Sync Folder (multi-root)` to change it). Single-folder and unambiguous workspaces are never prompted and behave as before.

**New Welcome / What's New tab:** On first install and after each update, sn-scriptsync opens a tab that summarizes what changed and surfaces the key agent-capability settings as inline toggles — instruction-file writes (`CLAUDE.md` / `AGENTS.md` / `.cursorrules`), the Agent API create / write / delete / run-scripts / browser-debugger gates, and the legacy file API — so you can review and control what AI agents are allowed to do. Reopen it anytime from the **Info** side panel ("Welcome / What's New") or the `sn-scriptsync: Show Welcome / What's New` command.

**Opt out of injecting instructions into your own files (#150):** New setting `sn-scriptsync.agentInstructions.autoUpdate` (default on). Turn it off and sn-scriptsync stops adding/refreshing its managed reference block inside *your* `CLAUDE.md` / `AGENTS.md` / `.cursorrules` / etc. `agentinstructions.md` and the `agentrules/skills` folder are still kept current either way, so you can reference them on demand (e.g. `@agentinstructions.md`). The header now documents how the docs/skills stay up to date.

**`get_capabilities` now reports a `gates` block:** Alongside `tier`/`proFeatures`/`cdp`, it returns which Agent API permissions are on (`createArtifacts`, `restRequest`, `deleteRecords`, `backgroundScripts`, `browserDebugger`, `fileFallback`) so an agent can preflight `E_DISABLED` from the API alone instead of discovering it mid-operation. Additive — older clients that ignore the new field are unaffected.

**New Agent API command — `create_table`:** Creates a custom table (`sys_db_object`); ServiceNow auto-creates the physical table and base `sys_*` fields. Prefixes the name to `x_<scope>_<name>` for a scoped app and supports `extends`, mirroring `create_application` / `add_column` ergonomics. Gated by the existing `sn-scriptsync.createArtifacts.enabled`.

**`add_column` can set column attributes in one call:** New optional params `display`, `mandatory`, `default`, `read_only`, `reference_qual`, `choice`, and `choices[]` (creates the `sys_choice` values too) — no follow-up `update_record` needed just to make a column the display field or mandatory.

**Docs:** Documented the table-creation recipe (`create_table` → `add_column` → seed rows with `rest_request`), recommended `curl -d @body.json` for large/multi-field payloads like widget code, blessed `rest_request` POST as the seeding path for data tables whose display field isn't `name`, and added the `activate_tab` → `capture_full_page(selector)` widget-preview verify recipe. Agent instructions bumped to v13.

**Fix: stopping the server from the status bar then starting it again now works.** Clicking sn-scriptsync to stop left the helper-tab connection open, which kept port 1978 bound and made the next start silently fail; the connection is now closed on stop (and a port-in-use error is surfaced instead of failing quietly).

**Browser debugger (CDP) is opt-in:** The Chrome DevTools Protocol commands (network/console capture, full-page screenshots, dialog handling) are off by default behind `sn-scriptsync.browserDebugger.enabled` and return `E_DISABLED` until you turn them on — so existing setups are never disrupted by an unexpected debugger attach.

**New Agent API command — `get_capabilities`:** Asks the connected SN Utils helper tab what it can do right now — license tier and whether the browser debugger is usable (`cdp.available`, with a `reason` of `E_DISABLED` / `E_PRO_REQUIRED` / `E_CDP_UNAVAILABLE` when not). Lets an agent preflight the `snu-browser-debug` skill instead of firing a CDP command and parsing the error. Agent API protocol bumped to v6.

## 4.5.0 (2026-06-05)

**New Agent API command — `code_search` (SN Utils Pro):**
- Runs the SN Utils GraphQL field-index code search across ServiceNow script tables and returns structured matches, so AI agents can discover existing code before writing new artifacts (far better than a `query_records` `LIKE`). Matches come back as excerpts (context + matching lines); follow up with `get_record` to pull a full script.
- Requires an active SN Utils **Pro / Trial / Enterprise** license in the connected browser helper tab — otherwise the command returns `E_DISABLED`. Round-trips through the helper tab over WebSocket like the other agent commands. Returns structured matches with line-level detail (`lineMatches`), `matchingWords`, per-search `words`/`stats`, and `parentRef`/`sysClassName` per hit. Agent API protocol bumped to v5; agent instructions bumped to v10 (full response shape documented + surfaced in the everyday cheat-sheet).

## 4.4.1 (2026-06-04)

**Fix: no longer overwrites your `CLAUDE.md` / `AGENTS.md` / `.cursorrules`.** Sorry — earlier builds (4.3.0–4.4.0) treated an existing one of these as the extension's own file and replaced it with the full instruction document. Now your file is never overwritten: sn-scriptsync only appends a small `@agentinstructions.md` reference inside `SN-SCRIPTSYNC` markers, so the bulk stays in `agentinstructions.md` and loads on demand. If your original was replaced and its `.bak` still exists it's restored automatically; otherwise recover it from version control or your editor's local history. Agent instructions bumped to v8.

## 4.4.0 (2026-06-03)

**Token-efficient agent instructions — slim core + on-demand skills (#148):**
- The monolithic `agentinstructions.md` (~3,700 lines) is now a **slim always-loaded core (~390 lines)**: overview, workflow, critical AI guidelines, an Agent API quickstart, an everyday-command cheat-sheet, a full command index, and a routing table.
- Deep detail moved into discoverable skills under `agentrules/skills/<name>/SKILL.md` (`snu-agent-api`, `snu-form-automation`, `snu-artifacts`, `snu-coding-standards`, `snu-reference`) that an agent opens only when a task needs them — so the full command catalog and form-automation docs aren't force-loaded into every prompt.
- The extension mirrors the skills into the workspace on start and **reconciles against a build manifest (`_skills.json`)**: renamed/removed skills are cleaned up automatically (marker-stamped files only — your own files are never touched), and the legacy `.bak` left by older instruction migrations is removed once the file is on the managed-block format. Agent instructions bumped to v7.

**Live form / page control (Agent API):**
- New browser commands that drive the live ServiceNow form through `g_form` (so client scripts, onChange handlers, and UI policies actually fire — unlike a REST write):
  - **`set_field`:** set a field value on the active form (`g_form.setValue`, with optional `displayValue` for references).
  - **`get_form_state`:** read the live form — table, sys_id, new-record flag, and field values (optionally a named subset), including unsaved edits.
  - **`run_ui_action`:** trigger `save`, `submit`, or a named UI action (`sysverb_*`) on the active form.
  - **`click_element`:** click a CSS selector in the content document (light DOM, best-effort).
  - **`navigate`:** point a connected ServiceNow tab at a URL (opening one if needed) and resolve once it finishes loading.
- All five round-trip through the SN Utils helper tab over WebSocket and return structured error codes (`E_NO_FORM`, `E_NOT_FOUND`, `E_INVALID_PARAMS`, `E_BROWSER_DISCONNECTED`, `E_TIMEOUT`). Agent instructions bumped to v6.
- **Native dialogs no longer freeze automation:** `run_ui_action` / `click_element` auto-handle `confirm()` (accepted), `alert()`/`prompt()` (swallowed), and `navigate` drops the dirty-form "Leave site?" guard — so a `sysverb_delete` confirmation or an unsaved-changes prompt can't hang the tab with no user to answer it. Opt out per call with `suppressDialogs:false` / `discardUnsaved:false`.
- **`run_ui_action` delete verbs are now gated:** because the confirm is auto-accepted, `sysverb_delete` (and any custom verb whose name contains `delete`) returns `E_DISABLED` unless `sn-scriptsync.deleteRecords.enabled` is on — the same guard as `delete_record`/`rest_request DELETE`. Prefer `delete_record`.

## 4.3.0 (2026-05-30)

**New HTTP Agent API (event-driven):**
- Added a local HTTP server bound to `127.0.0.1` on a random port. The extension publishes `{ port, token, pid, apiVersion, startedAt }` to `.vscode/sn-agent-port.json` so AI agents can discover the endpoint without configuration.
- All Agent API commands now accept `POST /api` with `X-Agent-Token` header and return JSON responses with structured error codes. `GET /api/health` is available for capability discovery without auth.
- The legacy file-based transport (`{instance}/agent/requests/*.json`) still works and can be toggled with the new setting `sn-scriptsync.agentApi.fileFallback` (default `true`). The HTTP path avoids the iCloud/OneDrive/file-watcher latency that made the file transport unreliable on macOS.

**New Agent API commands:**
- **`delete_record` (guarded):** delete by `table`+`sys_id`, or bulk-delete by query with `confirm:true`+`limit`; `dryRun:true` previews matches first. Off unless `sn-scriptsync.deleteRecords.enabled`. <!-- web: **Agent API can now delete records** — single by sys_id or bulk by query, gated behind a new opt-in setting and a confirm/limit/dry-run guard. -->
- **`get_record`:** fetch one record by `table`+`sys_id` (+ optional `fields`) — cheaper than `query_records` when you know the sys_id. <!-- web: same -->
- **`create_application` + `add_column`:** create a scoped app (`sys_app`, scope set at insert time) and add `sys_dictionary` columns keyed by `table.element` — no more `_map.json` name collisions. <!-- web: **New scoped-app helpers for AI agents** — create an application and add columns directly via the Agent API. -->
- **`await:true` write confirmation:** `update_record`, `update_record_batch`, and `create_artifact` can now read the value back and return `persisted` + a `warnings[]` list of fields that silently dropped (e.g. read-only `sys_scope`). <!-- web: **Agent writes can now be confirmed synchronously** — opt-in `await` re-reads the record and warns about fields that didn't stick. -->
- **`navigate_and_screenshot` + `get_served_url`:** open/await a URL then screenshot that exact tab in one call, and resolve an artifact's real served URL (UI page `.do`, portal page, widget preview). Screenshots now support strict-tab `exactUrl` targeting, return a structured `E_SCREENSHOT_PERMISSION` code, and auto-retry once after a permission prompt. <!-- web: **One-call navigate-and-screenshot** for AI agents, plus a helper that resolves an artifact's served URL and more reliable tab targeting. -->
- **`rest_request` (guarded passthrough):** generic ServiceNow REST call through the browser session — `GET` always; writes need `sn-scriptsync.restRequest.enabled`; `DELETE` needs `deleteRecords.enabled`. <!-- web: **Generic REST passthrough** for the Agent API, gated by new write/delete opt-in settings. -->
- **`run_background_script` + `delete_application` (guarded):** run a server-side background script and get its output back, and cascade-delete a scoped app (its scoped metadata + the `sys_app`). Both off unless `sn-scriptsync.backgroundScripts.enabled` (delete also needs `deleteRecords.enabled` + `confirm:true`). <!-- web: **Background-script escape hatch + scoped-app deletion** for the Agent API, behind new opt-in settings and a confirm guard. -->

**Structured errors:**
- Introduced `AgentErrorCode` (`E_ACL`, `E_TOKEN_EXPIRED`, `E_TIMEOUT`, `E_BROWSER_DISCONNECTED`, `E_DISABLED`, `E_INSTANCE_NOT_FOUND`, ...) with a mapping to HTTP status codes. Replaces ad-hoc `.includes("ACL")` / `.includes("Required to provide Auth information")` string sniffing in the WebSocket error path. Added `E_NOT_FOUND`, `E_CONFIRM_REQUIRED`, `E_REFERENCE_INTEGRITY`, `E_PARTIAL_FAILURE`, and `E_SCREENSHOT_PERMISSION` for the new commands.

**Modular architecture:**
- Split the monolithic Agent API out of `src/extension.ts` into `src/agent/`: a dispatcher, a `pendingRegistry` (promise-based, with per-request timeouts), an instance resolver, a runtime shim, and per-domain command handlers (`connection`, `records`, `query`, `files`, `browser`). Transports (`http`, `file`) sit on top.
- `extension.ts` now only wires host dependencies (WebSocket broadcast, queue state, logger) into the agent module.

**Versioned agent instructions:**
- `agentrules/agentinstructions.md` is now generated at build time from fragments in `agentrules/sections/*.md` and `agentrules/commands/*.md` via `scripts/build-agent-docs.ts`. The generated file is wrapped in a `<!-- SN-SCRIPTSYNC:BEGIN apiVersion=N -->` / `<!-- SN-SCRIPTSYNC:END -->` managed block.
- On start, the extension now refreshes **whichever instruction file you actually use** — `agentinstructions.md`, `.cursorrules`, `.windsurfrules`, `.clinerules`, `CLAUDE.md`, `AGENTS.md`, or `.github/copilot-instructions.md` — not just `agentinstructions.md`. Only files that already exist are touched (a fresh `agentinstructions.md` is created only when you have no instruction file at all, so no stray duplicate appears next to a renamed file).
- Added `ExtensionUtils.upsertManagedBlock()`: when the bundled docs are newer, only the content **inside** the managed block is replaced, so your own additions outside the markers are preserved. Legacy files without markers fall back to a version-gated whole-file replace that backs up the previous copy as `<file>.bak`.

**Banner:**
- On-connection banner now advertises the HTTP Agent API and points to `.vscode/sn-agent-port.json`.
- The status bar tooltip shows the live `127.0.0.1:<port>` Agent API endpoint while the server is running.

**Fixes:**
- Scheduled Jobs and other records whose form omits `sys_scope` no longer sync into the catch-all `no_scope` folder. When a save arrives without a usable scope, the extension now queries the instance for the record's real `sys_scope` and files it under the correct scope, falling back to `no_scope` only if the instance can't be reached. (`#143`)
- Corrected the ServiceNow Client Script table name in the agent instructions: `sys_client_script` -> `sys_script_client`. (`#141`)

**Dependencies:**
- Bumped `ws` from 8.19.0 to 8.21.0. Supersedes Dependabot's 8.20.1 (`#144`) and additionally picks up the 8.21.0 fix for a remote memory-exhaustion DoS (a peer flooding tiny fragments/chunks could OOM the WebSocket server/client). Exposure is limited here since the server binds to `127.0.0.1`, is origin-restricted, and caps at one client.

**Migration notes (read if you used the file-based Agent API):**
- Both transports run for now. HTTP is the recommended path; the file transport stays **on by default** (`sn-scriptsync.agentApi.fileFallback: true`) so existing agents keep working with zero changes.
- New recommendation — **import instead of rename.** Keep `agentinstructions.md` as the single source of truth and reference it from your tool: `@agentinstructions.md` in a Cursor rule (or `AGENTS.md`) and in `CLAUDE.md`. For tools without an import mechanism (GitHub Copilot, Windsurf) copy it once; sn-scriptsync keeps the managed block in those copies refreshed.
- Renamed-file gotcha: if you previously renamed `agentinstructions.md` (to `.cursorrules`, `CLAUDE.md`, etc.) on an older release, that file is now refreshed in place on next start so your agent learns the HTTP endpoint. A pre-managed-block copy is backed up as `<file>.bak` the first time — diff it if you had local tweaks.
- Discovery must be done every session: read `.vscode/sn-agent-port.json`, call `GET /api/health`, and only trust the endpoint when `health.pid` matches the file's `pid` (guards against stale port files synced by iCloud/OneDrive/git). Never cache the port/token.
- `.vscode/sn-agent-port.json` and `**/agent/` are now gitignored to avoid committing the per-session token and the file-transport queue.
- Deprecation timeline: the file transport is considered legacy and is planned to default **off** in a future major release (5.0). Move tooling to HTTP when you can; until then nothing breaks.

## 4.2.2 (2026-03-09)

**Branding:**
- Updated extension icon to new SN Utils logo (256, 128, SVG).
- Replaced `arnoudkooi.com` references with `snutils.com` / SN Utils B.V.

## 4.2.1 (2026-03-09)

**Security hardening:**
- Rewrote HTML sanitizer to escape-then-restore approach (eliminates XSS taint flow).
- Reconstructed fetch URLs from validated allowlist origins (eliminates SSRF taint flow).
- Updated TypeScript build target to ES2020 for compatibility with newer dev dependencies.

## 4.2.0 (2026-03-09)

**Bug fix:**
- Fixed duplicate record creation when using Agent API `create_artifact` command. File watcher was firing both `create` and `change` events for the same request file, causing the command to execute twice. Added request ID deduplication with a 5-second TTL window. (`#137`)

**Dependencies:**
- Bumped `immutable` from 5.1.3 to 5.1.5 (prototype pollution fix).
- Bumped `ws` from 8.18.3 to 8.19.0 (added `closeTimeout` option).
- Fixed broken README links (`#129`).

**Browser helper (scriptsync.js):**
- Updated helper tab script with latest Agent API handlers.


## 4.1.5 (2026-02-27)

**Sync hardening / safer defaults:**
- Changed `externalChanges.syncDelay` default from `30` to `0` (monitor-only by default).
- Clarified setting descriptions and README guidance for monitor-only vs auto-sync behavior.
- Tightened instance folder validation in watcher/save paths (valid `_settings.json` shape required, stricter root checks).
- Added create guardrails to block record creation when file/path/instance preconditions are not met.
- Added `createArtifacts.enabled` setting to globally block create-record operations when disabled.
- Hardened parser behavior to fail closed when file metadata parsing is ambiguous.

**Forensic audit logging:**
- Added structured NDJSON audit logging to workspace `audit.log` (when `sn-scriptsync.debugLogging` is enabled).
- Added correlation `runId` traces across watcher, queue decisions, dispatch, create checks, map resolution, and remote responses.
- Added data sanitization in audit payloads to avoid logging sensitive fields.

**Issue coverage:**
- Hardening addresses reported concerns around unexpected sync/create behavior and false-positive folder detection (`#132`, `#133`, `#134`).
- Follow-up fixes for queue consistency in monitor-only mode and create-precondition queue timing were included in the same release batch.


## 4.1.1 (2025-12-12)

**External change monitoring / auto-sync (AI agents / git / tools):**
- New `externalChanges.monitorFileChanges` toggle (default: on). Turn off to fully disable monitoring.
- New `externalChanges.syncDelay` auto-sync timer:
  - `= 0`: monitor-only (queue updates, manual Sync Now)
  - `> 0`: auto-sync after N seconds
- **Breaking**: settings renamed under `externalChanges.*` (old `syncDelay` / `monitorFileChanges` keys are no longer read)
- Fix: when the queue is paused, new external file changes no longer re-arm the auto-sync timer

**Pending Saves Queue:**
- Added a "Clear All Pending" header button (with confirmation)
- Clicking a pending file now opens/activates it in the editor

**Documentation:**
- Added "Get single record by sys_id" example to Agent API query_records documentation
- Added Service Portal widget client script patterns (Angular DI vs IIFE)

## 4.0.5 (2025-12-10)

**Packaging fixes:**
- Minor fixes for missing artefacts in the published package

## 4.0.0 (2025-12-10)

### AI Agent & External Change Support (Issue #119)
This release adds comprehensive support for AI coding assistants and external file changes:

- **Automatic sync of external changes**: Files modified by AI agents (Cursor, GitHub Copilot, Windsurf, etc.), git operations, or external editors are now automatically synced to ServiceNow
- **New `syncDelay` setting**: Controls how often external changes are synced (default: 30 seconds)
  - Set to `0` to disable external change syncing
  - Changes are batched and deduplicated for efficiency
- **Pending Saves Queue**: New tree view showing files waiting to be synced
  - Pause/Resume queue functionality
  - "Sync Now" button for immediate sync
  - Remove individual files from queue
- **Multi-field batching**: When multiple fields of the same record change, they're combined into a single API call
- **New artifact creation**: AI agents can create new Script Includes and other artifacts by simply creating files in the correct folder structure

### File-based Agent API
AI agents can interact with scriptsync programmatically via folder-based event queue or legacy `_requests.json` files in the instance folder. The file-based approach was designed to be **simple and dependency-free** - no npm packages, no HTTP servers, just JSON files that any AI agent can read and write.

**Event-Driven Queue (Recommended):**
- New `agent/requests/` and `agent/responses/` folder structure
- Instant, event-driven processing (no polling on extension side)
- Parallel request support with unique file names (`req_<id>.json`, `res_<id>.json`)
- Adds `appName` property to all responses (e.g., "Cursor", "VS Code")

### Security Enhancements
Added comprehensive security validations for Agent API:

- **Request ID validation**: IDs must be alphanumeric with underscores/hyphens only (`^[a-zA-Z0-9_-]+$`)
- **Workspace boundary enforcement**: All file operations restricted to VS Code workspace
- **Path traversal protection**: File paths are normalized and validated to prevent directory escapes
- **Upload security**: `upload_attachment` command validates file paths are within workspace
- **Agent folder isolation**: `agent/` folders excluded from ServiceNow sync and git tracking
- Security violations return descriptive error responses

**Request format:**
```json
{
    "id": "unique-request-id",
    "command": "command_name",
    "params": { ... }
}
```

#### Agent Commands

| Command | Description | Parameters |
|---------|-------------|------------|
| `check_connection` | Check if scriptsync server is running and browser is connected | - |
| `get_sync_status` | Get current sync queue status (pending files, paused state) | - |
| `sync_now` | Immediately sync all pending files | - |
| `get_last_error` | Get the most recent sync error | - |
| `clear_last_error` | Clear the last error | - |
| `get_instance_info` | Get instance name and connection status | - |
| `list_tables` | List all table folders (scopes) in the instance | - |
| `list_artifacts` | List artifacts in a table folder | `table` |
| `check_name_exists` | Check if artifact name exists locally in `_map.json` | `table`, `name` |
| `get_file_structure` | Get expected file naming conventions | - |
| `validate_path` | Validate a proposed file path | `path` |
| `update_record` | Update a single field on a record | `sys_id`, `table`, `field`, `content` |
| `update_record_batch` | Update multiple fields on a record | `sys_id`, `table`, `fields` (object) |
| `open_in_browser` | Open an artifact in the browser | `sys_id` or (`name`, `table`, `scope`) |
| `refresh_preview` | Refresh widget preview in browser | `sys_id` or (`name`, `table`, `scope`) |
| `get_table_metadata` | Fetch table schema/fields from ServiceNow | `table` |
| `check_name_exists_remote` | Check if artifact exists in ServiceNow | `table`, `name` |
| `query_records` | Query records from any ServiceNow table | `table`, `query`, `fields`, `limit`, `orderBy` |
| `get_parent_options` | Get available parent records for references | `table`, `scope`, `nameField`, `limit` |
| `create_artifact` | Create a new record in ServiceNow | `table`, `scope`, `fields` (object with `name` required) |

**Example: Check connection**
```json
// Write to _requests.json
{ "id": "1", "command": "check_connection" }

// Response in _responses.json
{
    "id": "1",
    "command": "check_connection",
    "status": "success",
    "result": {
        "ready": true,
        "serverRunning": true,
        "browserConnected": true,
        "message": "Connected and ready"
    }
}
```

**Example: Query incidents**
```json
// Write to _requests.json
{
    "id": "2",
    "command": "query_records",
    "params": {
        "table": "incident",
        "query": "active=true^priority=1",
        "fields": "number,short_description,state",
        "limit": 5
    }
}
```

**Example: Create script include**
```json
// Write to _requests.json
{
    "id": "3",
    "command": "create_artifact",
    "params": {
        "table": "sys_script_include",
        "scope": "global",
        "fields": {
            "name": "MyNewUtils",
            "script": "var MyNewUtils = Class.create();\nMyNewUtils.prototype = {\n    initialize: function() {},\n    type: 'MyNewUtils'\n};",
            "api_name": "global.MyNewUtils",
            "active": true,
            "client_callable": false
        }
    }
}
```

### Context Menu Improvements (Issues #115, #116)
The right-click context menu has been significantly improved to reduce clutter:

- **New `showContextMenu` setting**: Hide/show sn-scriptsync commands in the context menu
  - Supports **language-specific overrides** - configure per file type (e.g., hide for markdown)
  - Can be set globally or per-workspace
- **Server-aware visibility**: Context menu only appears when scriptsync server is running
- **Smart filtering**: 
  - Commands hidden for internal files (`_map.json`, `_settings.json`, etc.)
  - "Load IntelliSense" command only shows for JavaScript files
  - Background script commands restricted to JavaScript files

Example settings.json configuration:
```json
{
    "sn-scriptsync.showContextMenu": true,
    "[markdown]": {
        "sn-scriptsync.showContextMenu": false
    },
    "[plaintext]": {
        "sn-scriptsync.showContextMenu": false
    }
}
```

### Other Improvements
- Files saved with "Save without formatting" (Ctrl+K, S) are now synced to the instance
- Manual saves always sync immediately, bypassing the debounce queue
- Improved duplicate detection for file changes


## 3.3.8 (2025-09-02)
Fixes / changes:
 - Update dependencies
 - Preparation for createArtifact command

## 3.3.6 (2025-02-08)
Fixes / changes:
 - Prevent scriptsync trigger when document is autosaved (Issue #105)

## 3.3.5 (2024-10-05)
Fixes / changes:
 - Fix for loading scope artefacts (Issue #101)

## 3.3.4 (2024-04-18)
Fixes / changes:
 - Improve error handling with SN Utils helper tab
 - Added CONTRIBUTING.md

## 3.3.3 (2024-04-18)
Fixes / changes:
 - Misspelling fix (PR #95)

## 3.3.2 (2024-04-15)
Fixes / changes:
 - Support for Inline PowerShell script from Flow Designer Actions (Discussion #492)

## 3.3.1 (2024-03-25)
Fixes / changes:
 - Improvements to the BG script execution.

## 3.3.0 (2024-03-23)
Features:
  - Improved BG Script execution, you can now select to run it in current or global scope.

## 3.2.1 (2024-03-09)
Features:
  - Execute Background Scripts in VS Code (SN Utils discussion #480, credit abhishekg999)

## 3.1.2 (2024-01-30)
Fixes / changes:
  - Backgroundscript matching. (#issue 91)
  - Fix not being able to save _test_urls.txt for Widgets.

## 3.1.0 (2023-10-21)
Fixes / changes:
  - Fix mixing up scope name and label in Link VS COde function in Studio

## 3.1.0 (2023-09-12)
Fixes / changes:
  - Fix for Miiror in sn-scriptsync

## 3.0.9 (2023-08-23)
Fixes / changes:
  - Allow filename change, that updates the _map.json file (Issue #85 PR #90 Blenderpics )
  - Moved initializing of treeview to startServers method, so that it loads more consistent.

## 3.0.8 (2023-08-22)
Fixes / changes:
  - Fix support for saving variables back to instance in the 3.x series

## 3.0.7 (2023-08-22)
Fixes / changes:
  - Fix to allow non scoped files again (will be stored in folder no_scope)

## 3.0.4 (2023-08-15)
Features:
  - Fixe to allow duplicate filename
  - Minor fixes for the 3.x update

## 3.0.0 (2023-08-15)
Features:
  - Check https://youtu.be/cpyasfe93kQ for intro to version 3.0
  - New way of storing files in the structure instamce/scope/table/name.fieldtype.extension
  - Option to pull in all artefacts from current scope
  - Behind the scenes magic to determine all code fields in current instance as well as mapping files to map names to sys_id
Fixes / changes:
  - Add /esc (Employee Center) to test_urls for widget development (Issue: #80)

## 2.7.3 (2023-06-15)
Fixes / changes:
  - Explicit bind websocket to 127.0,0.1 (SN Utils Issue #405)

## 2.7.2 (2023-04-08)
Fixes / changes:
  - Upgrade Node dependencies
  - Remove mkdirp package use in favor of fs.mdir recursive option
  - Remove /dist directory
  - Activated CodeQL repository scanning and applied fixes

## 2.7.0 (2023-04-07)
Features:
  - Save files when instances has a diffrent scope selected, requires SN Utils >= 6.4.0.0

## 2.6.1 and 2.6.2 (2023-02-13)
Fixes / changes:
  - bugfix new intellisense function
  
## 2.6.0 (2023-02-13)
Features:
  - generate types with tablenames and properties to support intellisense for those (Issue #77)
  - added CHANGELOG.md to maintain a changelog 
  - support to manual add content to the .ts file, in additoion to auto generated ones
  - added info.md with instructions how to generate .md file (only for maintenance of sn-scriptsync)

Fixes / changes:
  - updated d.ts files
  - added TemplatePrinter intellisense based on PR #75
