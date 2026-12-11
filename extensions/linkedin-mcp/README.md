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

With the bridge running and paired, sign in to the Codex CLI and create a local `profile/candidate-profile.md` from the [sample profile](../../profile/candidate-profile.example.md). Click **Оценить страницу** to collect full descriptions and score fit. The scan displays progress and a Stop button, and saved results appear as badges on job cards.

The eye button toggles score filtering. A crossed-out eye means the filter is active. Open the gear to set the threshold, choose whether to show unassessed jobs and errors, or view completed run totals and token counts. [Assessment setup and behavior](mcp/README.md#page-assessment)

## Connect an MCP client

On Windows, run `npm run bridge` from this folder to start the loopback bridge in a separate terminal. Pair the extension using its settings and configure your client to run `mcp/server.cjs`. Start with `list_job_tabs` and `get_current_job` to check the connection. Native Easy Apply tools can inspect fields, fill answers, attach a local document, and advance to review. Submission requires an explicit submit action. [MCP setup, tools, and limitations](mcp/README.md)

Pairing keys, real profiles, application documents, and run history stay outside Git. [Privacy notes](PRIVACY.md)

## Development checks

Run `npm test` from this folder. The suite covers job navigation, Easy Apply, assessment, and the ChatGPT and Sheets relays. Set `AJA_TEST_CHROMIUM` to select a Chromium executable for the Easy Apply DOM suite. [Browser acceptance checks](mcp/ACCEPTANCE.md)
