<img width="714" height="701" alt="Screenshot 2026-06-dasd03 214607" src="https://github.com/user-attachments/assets/b88a1666-4556-4e7d-b496-7b803f52f334" />
# Auto Job Apply — LinkedIn MCP

Private Chrome/Edge/Brave extension for this project. Local MCP controls job review, native Easy Apply, company reading and the existing manual transfer buttons. The standalone Chrome Store version lives in a separate repository.

## Page assessment — 0.8.0

On LinkedIn search results, click **Оценить страницу** in the job panel. The local bridge collects full descriptions sequentially and asks the signed-in Codex CLI for fit scores using GPT-6 Luna / medium, then displays saved card badges. The page shows progress and Stop during the scan. The eye button toggles the score filter. The settings gear opens the popup with the score threshold and reset controls.

Start with `Start Panel.cmd` (visible bridge terminal), existing one-time pairing, and a signed-in current Codex CLI. Detailed setup, storage and manual acceptance: [mcp/README.md](mcp/README.md#page-assessment).

## What it does

- `Hide job` clicks the native cross for the current job. For a dismissed job, it becomes `Restore job` and clicks LinkedIn's native undo button. If no unique matching control is found, shows `Cross not found`.

- `Hide all` uses LinkedIn's native dismiss controls for jobs marked `Пропустить` on the current results page. It skips jobs already hidden or applied to.
- `Save to Sheets` copies company, title, primary metadata, and the clean job URL into the selected single cell of the most recently used open Google Sheets spreadsheet, then selects the cell below and returns to LinkedIn. Embedded newlines stay inside that one cell. After a successful transfer, it also clicks an available Yes application confirmation for the same LinkedIn job, then advances to the next job.
- Before using `Save to Sheets`, select one cell in Sheets, finish any cell editing, and keep the formula bar visible. The selected cell's existing value is replaced. On `Check Sheets`, inspect the table before retrying; uncertain writes are never retried automatically.
- `Copy description` copies company, title, and primary metadata followed by the full `About the job` text. It appears in the expanded job header.
- `Send to ChatGPT` sends that same full job text to the most recently used open ChatGPT tab and submits it. It refuses to overwrite an existing draft.
- If the ChatGPT content script is missing, the button reconnects it automatically. Hover over an error label for details; if text was inserted but could not be submitted, send the draft from ChatGPT.
- Message-field detection supports known ChatGPT fields and a single visible textarea or semantic editor inside a main-page form. It waits up to three seconds for the field to appear, preserves drafts, and refuses ambiguous fields. Error tooltips show the selected ChatGPT tab URL.
- Auto-send recognizes the current `data-composer-submit` control, the submit-button ID, a plain submit button labelled `Send`, and legacy send markers. It supports localized labels and skips controls that are disabled or showing Stop instead of Send.
- Supports both classic LinkedIn Jobs pages and the newer AI/semantic search job details layout.
- Re-injects buttons when LinkedIn changes the selected job or navigates to Jobs without a full page reload.
- Includes a popup refresh button that can refresh buttons or reload the current LinkedIn Jobs tab.
- Optional popup toggle: auto-close LinkedIn's "Added to your applied jobs" / "Your application was sent" post-apply confirmation, including native dialogs.

## Install locally

1. Open `chrome://extensions`, `edge://extensions`, or `brave://extensions`.
2. Enable Developer mode.
3. Click `Load unpacked`.
4. Select this folder.
5. Open a LinkedIn jobs page and select a vacancy.

After updating these files, click Reload on this extension's card in your browser's extensions page, then refresh LinkedIn. ChatGPT must be open in the same browser profile, with site access enabled for this extension.

For `Save to Sheets`, also refresh the Sheets tab. Version 0.3.0 adds access to `docs.google.com/spreadsheets/*` and clipboard read/write permissions for native paste of a single table cell. Multiline text is encoded as one quoted TSV field without HTML formatting, preserving the cell background. After the paste, Arrow Down moves the grid selection one row and the name box is checked. Clipboard access is used only during a requested transfer; there is no clipboard monitoring. No Google API key or account authorization is needed.

## Optional local MCP

Bulk MCP results omit native Applied vacancies by default and report only `skippedApplied` for them. Use `includeApplied:true` for diagnostics. All scanned IDs/states remain in the local journal; unknown statuses are not filtered.

Version 0.6.0 adds structured native Easy Apply reading, batch filling, local document selection, next/review/back/submit, application-route reading and optional company About/posts reading. The agent chooses supported truthful answers; the extension does not invent or score them. Form writes require the observed job and latest state ID. Submission is recorded only after native confirmation. See [setup, tools and limitations](mcp/README.md). MCP is disabled until paired. No npm dependencies, cloud services, models or hidden LinkedIn APIs are used.

## Validation

Run `node --test tests/chatgpt-relay.test.cjs` to check missing-script recovery, single submission, draft protection, and error messages. These tests simulate the browser APIs and composer; a live browser check is still needed after loading the extension.

Run `node --test tests/*.test.cjs` for all local checks, including the Sheets relay and DOM simulation. For a live Sheets check: select an empty cell, click `Save to Sheets`, confirm all job text occupies that one cell and the selection moved down one row, then repeat with another vacancy. Also check range selection rejection and read-only sheets. Local simulations do not verify Google Sheets' current editor behavior.

For real DOM checks, run `node tests/composer-browser-server.cjs` and open `http://127.0.0.1:8765/`. This local fixture checks textarea and contenteditable variants, hidden fields, form-scoped submit buttons, drafts, ambiguous fields, and delayed rendering. It uses a mocked extension message receiver and sends no text to ChatGPT. Add `?baseline` to reproduce the old immediate, ID-based composer lookup.

## Files

- `manifest.json` - Manifest V3 config.
- `content.js` - DOM detection, button injection, and clipboard logic.
- `background.js` - relays a user-requested job text from LinkedIn to an open ChatGPT tab.
- `chatgpt.js` - fills and submits the ChatGPT composer.
- `sheets.js` - pastes into the selected Google Sheets cell and checks that the selection moved to the next row.
- `popup.html`, `popup.css`, `popup.js` - extension popup refresh control and optional post-apply popup toggle.
- `styles.css` - LinkedIn-like button styling.
- `icons/` - Extension icons.
- `PRIVACY.md` - Privacy policy text for publishing.

## Distribution

Load this folder unpacked for local automation. Publish the separate Store repository only. Pairing keys, document bytes and saved candidate answers are excluded from any release archive.
