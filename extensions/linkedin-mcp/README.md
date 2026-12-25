# Auto Job Apply — LinkedIn extension

This unpacked Chromium extension adds a job-review panel to LinkedIn Jobs. Use the panel directly for navigation and transfers, or connect a local MCP client for structured job review and native Easy Apply workflows. [Project overview](../../README.md)

## Install and open the panel

1. Open the extensions manager in Brave, Chrome, or Edge and enable **Developer mode**.
2. Click **Load unpacked** and select `extensions/linkedin-mcp` from this repository.
3. Open LinkedIn Jobs and select a vacancy. After updating the extension, reload it in the extensions manager, then refresh LinkedIn and any open ChatGPT or Sheets tabs you use with it.

## Job panel

| Control | What it does |
| --- | --- |
| **Previous / Next** | Move through the current results page, skipping filtered and dismissed jobs. |
| **Apply / Easy Apply** | Open the native LinkedIn application action. Review and submit in the application flow. |
| **Copy description** | Copy the job title, company, metadata, and full description. |
| **Send to ChatGPT** | Activate the most recently used open ChatGPT tab in the same browser profile and submit the full job text. Existing drafts are preserved. **Sent** appears after a matching new message appears in the chat. |
| **Save to Sheets** | Replace the selected cell in the most recently used open Google Sheets tab with job details and a clean URL, then move the selection down. After a confirmed transfer, the manual button handles any available LinkedIn Yes prompt for that job and advances to the next vacancy. |
| **Hide job / Restore job** | Use LinkedIn's native dismissal and restore controls for the selected vacancy. |
| **Hide all** | Dismiss jobs marked **Пропустить** on the current results page. |

For Sheets, select one writable cell and finish any active edit before sending. If **Check Sheets** or **Check ChatGPT** appears, inspect the destination before retrying.

## Assess the current results page

Manual assessment uses [Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source/) with permission to use an eligible ChatGPT plan. It works with MCP disconnected and the bridge stopped.

1. On Windows with Node.js 22+, run `powershell -NoProfile -File manual/install.ps1` once from this folder. The installer registers a native messaging host for this unpacked extension in the current Windows account. The browser starts and stops the helper automatically. Moving the folder changes its extension ID. Unregister the old installation with `manual/install.ps1 -Uninstall` before moving it. If needed, supply the ID displayed in the browser using `-ExtensionId`.
2. Reload the extension in Brave or Chrome, accept native messaging permission if prompted, and refresh LinkedIn Jobs. Keep your existing `profile/candidate-profile.md` or create one from the [sample](../../profile/candidate-profile.example.md).
3. Click **Войти через ChatGPT** in the extension and approve ChatGPT plan usage. The browser returns to a temporary loopback address. Close that tab after confirmation. Use **Профиль и критерии оценки** to review your settings. If the saved model is unavailable, select one from the account catalog and save.
4. Click **Оценить страницу** on LinkedIn. The extension collects full descriptions and shows progress, a Stop button and score badges. Only uncached jobs are sent to OpenAI. Usage counts toward your [ChatGPT plan limits](https://chatgpt.com/settings/usage).

**Выйти** revokes the selected session and clears its local tokens. To remove the helper, sign out of each account and run `powershell -NoProfile -File manual/install.ps1 -Uninstall`. This preserves profiles, registration identifiers and cached scores.

The eye button toggles score filtering. A crossed-out eye means the filter is active. Open the gear to set the threshold, choose whether to show unassessed jobs and errors, or view completed run totals and token counts. [Assessment setup and behavior](mcp/README.md#page-assessment)

## Connect an MCP client

On Windows, run `npm run bridge` from this folder to start the loopback bridge in a separate terminal. Pair the extension using its settings and configure your client to run `mcp/server.cjs`. Start with `list_job_tabs` and `get_current_job` to check the connection. Native Easy Apply tools can inspect fields, fill answers, attach a local document, and advance to review. Submission requires an explicit submit action. [MCP setup, tools, and limitations](mcp/README.md)

Pairing keys, real profiles, application documents, and run history stay outside Git. [Privacy notes](PRIVACY.md)

## Development checks

Run `npm test` from this folder. The suite covers job navigation, Easy Apply, assessment, and the ChatGPT and Sheets relays. Set `AJA_TEST_CHROMIUM` to select a Chromium executable for the Easy Apply DOM suite. [Browser acceptance checks](mcp/ACCEPTANCE.md)
