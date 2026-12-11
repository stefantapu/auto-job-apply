# Auto Job Apply

Auto Job Apply is a Chromium extension and local MCP server for reviewing LinkedIn Jobs and working through native Easy Apply. It adds a job-action panel to LinkedIn and exposes the same browser session to an MCP client through a paired loopback bridge.

## What it does

- **Review and navigate** the current search page, read full descriptions, and hide or restore vacancies. A local journal tracks decisions and confirmed actions so interrupted reviews can resume.
- **Assess fit** with an optional Codex CLI workflow that compares vacancies with a local candidate profile. Scores appear on job cards, and the eye button toggles the score filter. Run totals and token counts appear in settings.
- **Work through Easy Apply** by inspecting native fields, filling known answers, attaching an approved document, and reviewing the form. Submission is a separate, explicit action.
- **Transfer job text** through the clipboard, to an open ChatGPT conversation, or to the selected cell in an open Google Sheets tab.

## Quick start

1. In Brave, Chrome, or Edge, open the extensions manager, enable Developer mode, and load `extensions/linkedin-mcp` as an unpacked extension. Reload LinkedIn Jobs to see the action panel.
2. To enable MCP on Windows, install Node.js 22+ and run `npm run bridge` from `extensions/linkedin-mcp`. The bridge opens in a separate terminal and listens on `127.0.0.1:17373`.
3. Generate a local pairing key and connect the extension and MCP client using the [MCP setup guide](extensions/linkedin-mcp/mcp/README.md#setup). Start with `list_job_tabs` and `get_current_job` to confirm the connection.
4. For optional page assessment, sign in to the Codex CLI and copy the [sample profile](profile/candidate-profile.example.md) to `profile/candidate-profile.md`. Add relevant career facts and preferences there. The extension's eye button and settings control which scores appear in the results list.

## How it fits together

| Component | Responsibility |
| --- | --- |
| [Chromium extension](extensions/linkedin-mcp/README.md) | LinkedIn panel, native form interaction, journal and browser transfers |
| [Local bridge](extensions/linkedin-mcp/mcp/bridge.cjs) | Paired loopback connection and command delivery |
| [MCP server](extensions/linkedin-mcp/mcp/server.cjs) | Tool definitions and stdio transport for MCP clients |
| [Assessment controller](extensions/linkedin-mcp/mcp/assessment.cjs) | Collect full descriptions, evaluate batches and cache fit scores |

The extension reads visible LinkedIn pages and depends on their layout. A scan reports gaps it cannot verify. Page assessment sends vacancy text and the scoring profile to Codex through the signed-in CLI. ChatGPT and Sheets transfers send data to the open destination when invoked. Pairing keys, real profiles, application documents and private run history are kept outside the repository. See the [privacy notes](extensions/linkedin-mcp/PRIVACY.md).

## Development

Run `npm test` from `extensions/linkedin-mcp`. Most tests use local fixtures and mocks. An Easy Apply DOM suite requires a local Chromium executable and can use `AJA_TEST_CHROMIUM` to select one. The [acceptance notes](extensions/linkedin-mcp/mcp/ACCEPTANCE.md) cover browser verification.
