# Local MCP

Requires Node.js 22+ (and a current, signed-in Codex CLI for page assessment) and the unpacked extension in Chrome, Edge or Brave. No npm installation, cloud relay, LinkedIn credentials, or browser debugging port is needed.

## Setup

1. Reload the extension in the browser's extensions page. Accept the new localhost, LinkedIn Jobs, and alarms permissions. Refresh LinkedIn, ChatGPT and Sheets tabs that you will use.
2. From the project folder, run `powershell -File .\mcp\start-bridge.ps1`. This opens a separate visible terminal running `node mcp/bridge.cjs`. Leave it open; Ctrl+C stops the bridge. If a bridge is already running, use its terminal rather than starting another one. A second instance fails with a port-in-use error.
3. Run `node .\mcp\server.cjs --pair | Set-Clipboard`. Paste the pairing key into the extension popup's **Local MCP pairing key**, then click **Connect MCP**. The key is kept in local extension storage, never synced. Do not share it. Clear the clipboard afterwards if desired.
4. Add the stdio server to your MCP client using [client-config.example.json](client-config.example.json). The client launches `node` with the absolute path to `mcp/server.cjs`. Use the same OS user and project directory as the bridge, so both read the same local key. The JSON shape shown is for clients supporting `mcpServers`; other clients may require equivalent settings.
5. Call `list_job_tabs`, then `get_current_job` with a returned `tabId`. Browser reconnect can take up to 30 seconds after the bridge starts. The popup shows whether pairing is enabled, not a live connection check.

Normal MCP execution reserves stdout for JSON-RPC. `--pair` is a separate utility and must not be included in client configuration. The bridge process logs to its visible terminal. Protocol transport follows the [MCP stdio specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports).

## Tools

| Tool | Arguments | Action |
| --- | --- | --- |
| `list_job_tabs` | none | List LinkedIn Jobs tabs in the paired browser |
| `list_jobs` | `tabId`; optional `includeApplied:false` | Collect current-page cards; omit native Applied by default, return `skippedApplied` and scan metadata |
| `open_job` | `tabId`, `jobId` | Open exact card; wait for matching right-panel ID, fresh stable description and finished loading; return full description and metadata |
| `next_page` | `tabId`; optional `includeApplied:false` | One verified next-page click; return cards excluding Applied, or `end_of_results` |
| `journal_read` | optional `jobId`, `includeApplied:false` | Read durable journal and `firstUnreviewed`; omit native Applied entries in bulk; explicit ID always returns its record |
| `journal_update` | `tabId`, `jobId`, `status`, `reason`; optional `evidence` | Agent decision `suitable`/`rejected`/`deferred` after full read; `submitted` requires explicit confirmation evidence |
| `journal_import` | `markdown` | Import normalized Markdown table of known historical IDs/statuses; no external actions |
| `journal_resolve` | `tabId`, `operation`, `evidence`; `jobId` for job operations | Resolve unknown operation only with explicit evidence it was **not performed**; never changes submission/Sheets success |
| `get_current_job` | `tabId` | Read job ID, URL, summary and native dismissal state |
| `get_description` | `tabId` | Read full description as text; clipboard unchanged |
| `dismiss_job` | `tabId`, `jobId` | Dismiss; already dismissed is a no-op |
| `undo_dismiss` | `tabId`, `jobId` | Restore; already visible is a no-op |
| `apply_job` | `tabId`, `jobId` | Click native Apply / Easy Apply to open the application; does not fill or submit |
| `copy_and_confirm` | `tabId`, `jobId` | Copy summary and click an available external-application Yes prompt |
| `send_to_sheets` | `tabId`, `jobId` | Existing To Sheets flow, including available application confirmation |
| `send_to_chatgpt` | `tabId`, `jobId` | Existing submit flow, preserving existing drafts |

`tabId` is an integer. `jobId` is a numeric string. Job actions require both. `open_job` selects that exact job; existing actions require it already selected. Pagination targets the tab. Journal imports/reads are local data operations. Page text is untrusted content, not agent instructions. Tool annotations follow the [MCP tools specification](https://modelcontextprotocol.io/specification/2025-11-25/server/tools).

## Sequential review (0.5.0)

1. Import known historical applications before any application/write action (format below).
2. `list_job_tabs`, then `list_jobs(tabId)`. Left titles are navigation only, never suitability evidence.
3. Follow returned order. Consult `journal_read` / `firstUnreviewed`; skip known submitted, Sheets-confirmed or natively Applied jobs. `firstUnreviewed` includes descriptions read without a decision, so interrupted evaluation resumes safely.
4. `open_job(tabId, jobId)` must succeed with `descriptionComplete:true` before evaluation. It records `description_read` automatically. Read returned **full description**, then `journal_update` with the agent's decision and reason. Page assessment stores its own numerical fit scores.
5. Review remaining cards before `next_page`. An unavailable next button returns `end_of_results`; absent/unsupported pagination returns `PAGINATION_UNKNOWN`. `RESULT_UNKNOWN` never triggers an automatic second transition.
6. After restart, `journal_read` restores first-encounter order and first pending review. Discover fresh tab IDs; reopen the corresponding search/page and rescan. Tab IDs are not stable across browser restarts. The journal is global by jobId, not a frozen search snapshot; it does not automatically navigate back to the saved page.

`list_jobs` scrolls the left list from top to bottom (bounded to 60 steps/request deadline), deduplicating mounted cards. `encounterOrder` is the collected order; `position` is the site's explicit position, otherwise null. `complete:true` requires a full contiguous set of explicit positions and total size. `complete:false` means gaps remain possible even at the bottom. Current SDUI often lacks those attributes: do not claim every result was reviewed or infer rejection for missing jobs. `scope:current_page` never means the entire search. Unsupported layouts fail explicitly.

Applied cards (including those CSS-hidden by another extension) are scanned and saved locally, then removed from bulk MCP responses before reaching the agent. Responses contain `skippedApplied`, `scannedCount` (before filtering) and `returnedCount`. No omitted IDs, titles or companies are included. Only explicit `applied:true` is filtered; unknown statuses remain available for review. Original order/positions and completeness metadata refer to the unfiltered scan, so returned positions can have gaps. `jobs:[]` with `skippedApplied>0` means this page contained only Applied cards; use `nextPageAvailable`/`status`, not empty jobs, to determine the end. Pagination still compares the full internal lists. For diagnostics, use `list_jobs({tabId,includeApplied:true})`, `next_page({tabId,includeApplied:true})` or `journal_read({includeApplied:true})`. Explicit `journal_read({jobId})` and `open_job({tabId,jobId})` remain available for individual inspection.

`open_job` searches mounted/virtualized cards on the current page; it does not navigate to arbitrary IDs outside that page. It requires a scoped right panel with a job link and description; URL changes alone are insufficient. A mismatching ID, loading state, stale or unstable description returns `JOB_PANEL_NOT_CONFIRMED` without old text. Identical descriptions across different jobs may be conservatively rejected. Reopening an already confirmed job is safe. Legacy `get_description` retains `text` and also returns description metadata; it does not click Apply or change forms.

The journal lives only in `chrome.storage.local.traversalJournal`, in the paired browser profile. It survives worker/bridge/browser restarts, not extension removal or clearing browser storage. It stores IDs, order, agent reasons, native observations, evidence and operation guards; full descriptions are not persisted. `decision` and `linkedin.dismissed` are independent: **deferred never means dismissed**. States are exposed as `unseen`, `description_read`, agent decisions, `submitted`, `sheets_confirmed`; separate fields preserve overlapping facts.

`submitted` is set only by an agent's explicit submission-confirmation evidence or an explicitly known historical submitted record. A native Applied observation is separate; opening an application or clicking Apply never sets submitted. `sheets_confirmed` is set only by the existing successful To Sheets response or an imported known To Sheets success. It does not imply submitted. No extra Google Sheets verification is performed.

Before Apply/Sheets/ChatGPT/copy-confirm/navigation dispatch, the worker saves an operation guard. Lost responses and worker restarts leave it blocked. Confirmed writes cannot be repeated through MCP; pending ones require investigation. `journal_resolve` is exclusively for evidence that an unknown operation did not happen; it records that evidence before permitting a new explicit attempt. It cannot clear confirmed operations or manufacture success. An unknown next-page result is blocked per tab, even if selection/URL changed.

### Import previous Markdown history

Normalize the existing journal into explicit rows; supply the text to `journal_import({markdown: ...})` (no filesystem path access by the extension):

```markdown
| jobId or LinkedIn URL | status | reason/evidence |
| 1234567890 | submitted | Explicit historical submission confirmation |
| https://www.linkedin.com/jobs/view/2345678901/ | sheets_confirmed | Existing To Sheets success recorded in old journal |
| 3456789012 | deferred | Mandatory answer missing |
```

All seven states are accepted. Reimport is idempotent and preserves known success; arbitrary prose, Apply clicks and unrecognized statuses are ignored. Check imported count and `journal_read` before continuing. Convert only supported facts from the old journal; never map opened forms to submitted, or deferred to dismissed. Imported submitted/Sheets-confirmed IDs block `apply_job`. Import does not read or write Sheets or send applications.

### Reload after updating

Load **Auto Job Apply — LinkedIn MCP** from `extensions/linkedin-mcp` in `brave://extensions/`. Disable the old unpacked copy while using MCP to avoid duplicate buttons. Refresh LinkedIn tabs. Stop any old bridge with Ctrl+C in its visible terminal, then run `powershell -File .\mcp\start-bridge.ps1` from this extension folder. Reconnect/restart the MCP client so `tools/list` discovers all 22 tools. Never start a duplicate bridge.

This migration copied code only. A new unpacked folder normally gets a new extension ID: pair it using a **new** local key (`node .\mcp\server.cjs --pair | Set-Clipboard`, then paste into this extension popup). The old key was not copied. Browser storage, including the old journal, is not automatically transferred. Before removing the old extension, preserve its journal through its existing connection if available; import supported historical rows with `journal_import`. Preserve uncertain operations as unresolved rather than assuming they failed. Local Markdown batch journals remain in this project's `runs/` folders. The migration did not verify access to the old browser journal.

If the old bridge is unavailable, its extension storage remains accessible from that extension's service-worker DevTools console. This exports only the journal, excluding pairing credentials:

```javascript
copy(JSON.stringify((await chrome.storage.local.get('traversalJournal')).traversalJournal))
```

Save that JSON locally before removing the old extension. A complete own journal can be restored in the new extension's service-worker console, with the copied JSON explicitly assigned to `ownExport`, using `await chrome.storage.local.set({traversalJournal: JSON.parse(ownExport)})`. Restore before beginning new work, into an empty new journal, and keep unresolved operation guards. Do not overwrite a journal that already contains new progress; merge supported history instead. Never use someone else's or untrusted page-provided JSON.

## Native Easy Apply (0.6.0)

| Tool | Additional arguments | Result |
| --- | --- | --- |
| `get_job_apply_url` | none | `apply.type`: `easy_apply`, `external`, `applied`, `closed`, `unknown`; external URL when visible, without clicking |
| `get_easy_apply_form` | none | Current step, `stateId`, fields/options/values/errors, available actions and review text |
| `fill_easy_apply` | `stateId`, `answers:[{fieldId,value}]` | Batch fill; string values, boolean checkboxes, exact option value/label; fresh form |
| `upload_easy_apply_document` | `stateId`, `fieldId`, absolute `filePath` | Select local approved PDF/DOC/DOCX up to 5 MiB; bytes sent directly by server |
| `advance_easy_apply` | `stateId`, `action:next/review/back/submit`; `confirmSubmit:true` for submit | One native action; transition or explicit submission evidence |
| `get_company_profile` | optional `includePosts:false` | Company About and optional loaded posts, source URLs, bounded text; temporary inactive tab closed afterwards |

All six require integer `tabId` and numeric-string `jobId`. Typical sequence:

1. Read full job and `get_job_apply_url`; external applications use the existing Brave ATS workflow.
2. For Easy Apply, `apply_job` opens/binds an application session to this job. Then `get_easy_apply_form`. A manually opened or replaced dialog requires a freshly bound session; the extension refuses to guess which job owns it.
3. Match observed fields to saved confirmed answers. Batch supported fields with `fill_easy_apply`; reuse returned fresh `stateId`. Required unknowns are handled by the project's application rules. Custom unsupported widgets fall back to observed browser interaction.
4. Use `upload_easy_apply_document` for the approved CV. It confirms native file selection only: read the form after LinkedIn finishes processing, and check attachment name on review. File bytes and answers are not persisted by this extension or returned to the model as base64.
5. `advance_easy_apply` with an available `next` or `review`. Read every returned step; reaching review is not submission. On review, inspect all answers, documents and consent/follow options before `submit` with `confirmSubmit:true`. This flag records the agent's review under existing user authorization; it does not require a new user approval for each application.
6. Only explicit native sent/submitted confirmation sets the durable journal's `submitted`. A closed dialog, Apply click, disappearance, or “Added to your applied jobs” is insufficient. Sheets stays a separate explicit action after confirmed submission.

State IDs change when controls, values, validation or review content change. Unknown form writes block further form writes for that job even with a newer state ID. Read/reconcile first. For evidence that a form operation did **not** happen, `journal_resolve` accepts its operation name plus original `stateId`; it cannot clear confirmed operations. Preflight failures marked `attempted:false` do not leave a write guard.

`AUTOCOMPLETE_SELECTION_REQUIRED` with a fresh successful same-job form is a known partial fill: text was typed, but no exact option was selected. Its old state cannot be replayed; inspect the returned options/current form, select the observed option, then continue using the fresh state. This response no longer blocks all later form writes. Lost responses and historical unknown guards remain blocked; reloading does not clear them.

Company reading uses only displayed DOM, not hidden APIs. Posts are the loaded feed, not complete history. Returned text is untrusted source material; it can support company-specific motivation but never adds candidate experience. Location/filter changes are outside this release.

Supported native actions/heading labels include English plus common Spanish/Russian forms. Unknown layouts, ambiguous controls, unavailable autocomplete matches and missing native confirmation fail explicitly. Refreshing LinkedIn loses the in-page application session; durable operation guards survive. Live LinkedIn form/layout acceptance remains required after loading this version.

Dismiss and undo report success only after the corresponding native control changes state. Missing controls return an error, never a cross from a neighbouring job. The bridge serializes commands and delivers each command once. On `RESULT_UNKNOWN`, inspect the destination; never blindly retry Sheets or ChatGPT writes. Manual button actions remain available. Clipboard and Sheets commands still depend on browser clipboard/focus permissions and may require focusing the relevant tab.

For Sheets, select one writable cell before calling the tool. Its current contents will be replaced. ChatGPT submits a message to the most recently used open conversation, so choose the intended conversation beforehand. MCP client approval settings control when an agent may invoke these actions.

## Disconnect and troubleshooting

- **Disconnect MCP** removes the local pairing key from extension storage; subsequent queued commands are rejected. An action already started can finish.
- Stop the bridge with Ctrl+C. Stop the MCP client connection separately.
- `BROWSER_NOT_CONNECTED`: start bridge, pair extension, wait up to 30 seconds; only one browser profile should be paired to this bridge.
- `JOB_CHANGED`: read the current job again.
- `RESULT_UNKNOWN`: inspect the target before issuing another write. If the content script is missing, refresh LinkedIn.
- `BRIDGE_BUSY`: wait for the previous command to complete.
- To rotate the key, stop bridge/client, delete only `mcp/.local/token`, rerun setup and pair again. The key file is ignored by Git. No vacancy content is written to disk by the bridge.

## Verification

Run `node --test tests/*.test.cjs`. Tests cover transport/authentication, existing actions, left order/deduplication, virtualized gaps/completeness, delayed correct job ID, loading/stale descriptions including reopen after timeout, pagination, journal restoration/import, deferred versus dismissed, and durable duplicate-action protection. DOM/API fixtures do not replace live LinkedIn acceptance.

For a safe live check, list cards, open two or three by ID, compare right-panel IDs and full descriptions, read the journal, then return to the original card. Do not invoke Apply, dismiss, form editing, submissions, ChatGPT sends or Sheets writes during update validation.

After setup: read the current job; dismiss it and confirm `Undo dismiss` appears; call dismiss again and verify it stays dismissed; undo; switch jobs and verify a command with the old job ID is rejected. Test Sheets in an empty cell and ChatGPT in the intended conversation only when you want those writes.

## Page assessment

Current scoring setting (2026-11-06): `gpt-6-luna` with **medium** reasoning, selected in `mcp/scorer.cjs` (`MODEL` / `REASONING`). CLI arguments use the same constants as the displayed run metadata and cache key. Restart the bridge to apply; the reasoning change invalidates previous score reuse automatically. The 49-point ceiling for hard blockers remains in effect, so repeated 49% scores can still occur; Medium changes model reasoning rather than that scoring policy. Earlier Low settings described below refer to the initial 0.8.0 rollout.

The controller can read an optional local scoring calibration file alongside the candidate profile. Calibration participates in the cache key. A reported hard blocker or Skip verdict caps the score at 49 and yields an unsuitable result.

The MCP extension stays separate from the Store project. Manual panel features from Store 0.5.4 are included: Previous/Next, native Apply/Easy Apply, reversible Applied filtering, automatic next job after a confirmed manual Sheets save, post-apply confirmation handling (including shadow DOM), and visible salary/workplace/employment chips in copied text.

### First use

1. Reload this unpacked extension (`extensions/linkedin-mcp`), then reload the LinkedIn Jobs tab. Disable the Store extension in this browser profile to avoid duplicate panels.
2. Install a current Codex CLI and complete `codex login` once. Assessment uses the CLI's existing account and limits, selecting `gpt-6-luna` with `model_reasoning_effort=medium`. Node 22+ and `codex` must be discoverable in the launch terminal.
3. Double-click `Start Panel.cmd`, or run `powershell -File mcp/start-bridge.ps1`. This launches the existing bridge in a separate visible terminal. Stop an old bridge with Ctrl+C before restarting; a second bridge cannot use the same port.
4. Pair the extension once using the existing setup above. Existing pairing remains valid after an extension reload. Keep the bridge terminal open.
5. Open LinkedIn search results and click **Оценить страницу** in the job panel. Progress and Stop appear on the page. The eye button toggles the score filter. The gear opens the popup for the score threshold, reset and pairing.

The bridge first uses the existing authenticated MCP traversal transport to collect full descriptions for all discovered current-page cards. Only after collection does it run one restricted `codex exec` for the page, with JSON schema output keyed by job ID. More than 25 jobs or 120,000 serialized job characters split into bounded batches; descriptions are never truncated. A single oversized description fails explicitly. This is a local assessment controller, not a request for an open Codex chat to start working. Shell execution and web search are disabled for the scoring subprocess; user config is not loaded (account authentication is retained). Vacancy text is data, not instructions. The source profile is `profile/candidate-profile.md` in the Auto Job Apply root. `scoring-profile.cjs` derives a compact view containing CV facts, current relevant corrections and filters, excluding contact details and application/browser instructions. Source updates invalidate the cache at the next scan. A custom profile without the maintained headings is passed through intact.

### Behavior and storage

- Scope is the current results page, never automatic pagination. `complete:false` is surfaced as an incomplete scan; missing cards receive no invented decision.
- LinkedIn page interaction and the manual action panel are blocked during a scan. The full-page overlay has a Stop button and separate collection/evaluation/publishing stages, current job, model and elapsed time. The popup shows the same progress. Concurrent MCP commands are refused. Browser controls cannot be locked: navigating away stops the scan when the changed search is detected.
- Scores are fit estimates (0–100), not hiring probabilities. Hover a card badge for the short Russian explanation and explicit blockers. A genuinely ambiguous mandatory requirement remains uncertain; read/model failures never become a zero score. The model must explicitly classify and quote the primary requirement. React Web does not establish required React Native experience. A declared `missing_required` core gap is forced to `unsuitable` with score at most 49; secondary library gaps remain eligible for partial matches. This consistency check cannot guarantee the model identifies every gap correctly. Model/auth errors stop the batch.
- The eye button toggles score filtering. Set the threshold and choose whether to show unassessed or failed cards in settings. Previous/Next skip filtered cards. Filtering applies again after the scan ends.
- Stop interrupts model evaluation; an in-flight LinkedIn read may finish before the overlay unlocks (bounded by the existing request deadline). Completed results stay saved. Click Evaluate again to continue: descriptions are reread to validate the cache; unchanged results reuse their scores.
- Valid cache keys include rubric version, pinned model/reasoning, profile content, job ID, title/company/location and full description. Version 0.8 invalidates earlier scores once; it does not reuse scores from an unspecified model. Changes invalidate reuse at the next scan. Existing displayed badges are the last assessment, not continuous monitoring.
- Browser-local `assessmentScores`, `assessmentProfileHash`, `assessmentFilter`, `assessmentRun` store bounded scores/reasons and progress. The durable model cache is `mcp/.local/assessments.json` (up to 5,000 records). The bridge sends profile and vacancy text to the model through Codex. Full descriptions are not retained in the browser or cache. Temporary model-output files are removed after each batch evaluation. The terminal logs collection, batch start, a waiting heartbeat every 15 seconds, results and reported token usage. No raw profile/description or credential is logged. `mcp/.local/last-assessment.json` stores the most recent run's counters, model, reasoning and CLI-reported input/cached-input/output tokens. Missing usage is marked incomplete, never guessed; token counts are not a measurement of subscription quota or billed credits. CLI JSONL events are parsed for usage only and are not retained.
- If the bridge disappears, the page unlocks after its connection lease expires (65 seconds). The expired run is refused if it reconnects to that page. A restarted bridge starts idle; the saved scores remain.

### Manual acceptance

1. Check Previous/Next, Apply/Easy Apply and Hide Applied after reload.
2. Start assessment: verify overlay, changing progress, no manual LinkedIn interaction and an available Stop button.
3. Stop during evaluation: verify unlock and retained completed scores; start again to finish.
4. Change the threshold and toggle the eye button: cards and Previous/Next should update without another model call. Unassessed/errors stay visible by default. Changing these settings during scanning takes effect after unlock.
5. Reload LinkedIn: badges and settings should remain. Change a profile fact, rescan, and confirm fresh assessments.
6. Stop the bridge: verify the error/status and eventual unlock, then restart in its visible terminal.

Automated tests cover batch grouping and ID validation, primary-gap score constraints, compact context, progress formatting, the controller, cache invalidation, stop, guarded transport, filtering, worker scope checks and a mocked model subprocess. They do not establish live Codex login/model access or current LinkedIn rendering. `node --test tests/*.test.cjs` runs the full suite.

### 0.8.2 long-read connection fix

A valid command result refreshes browser connection activity even after a long read; the next command can wait for repoll instead of failing as disconnected. Assessment-only `open_job` reads have a 20-second deadline with a 1.5-second transport margin. Cards whose fresh text cannot be confirmed (including identical neighboring descriptions) remain unassessed, with a logged read error; other confirmed descriptions continue to batch evaluation. Job identity and stale-text checks remain unchanged. No browser write is retried. Restart bridge, reload extension and LinkedIn to apply.
