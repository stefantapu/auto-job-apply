# Privacy Policy

Auto Job Apply — LinkedIn MCP does not collect, sell, or share user data with the extension developer or any developer-controlled service.

The extension runs on LinkedIn Jobs pages and adds action buttons to the page. When a user clicks a copy button, the extension reads visible job information from the current page and writes it to the local clipboard.

When a user explicitly clicks `Send to ChatGPT`, the extension passes that visible job text directly between its local browser components, inserts it into the most recently used open ChatGPT tab, and submits it. The extension does not open a ChatGPT tab automatically and does not overwrite a non-empty ChatGPT draft.

The extension stores preferences, such as whether the optional post-apply popup auto-close toggle is enabled. If local MCP is enabled, its pairing key is stored only in the browser profile's local extension storage and is not synced.

When a user explicitly clicks `Save to Sheets`, the extension sends the same top-of-job text to the most recently used open Google Sheets spreadsheet in that browser profile. It activates that tab, writes the text to the clipboard, encodes the job text as one table cell and pastes into the selected cell and checks that the selection moved to the cell below. Existing content in the chosen cell is replaced. The extension uses Google Sheets site access and clipboard read/write permissions for this action only; it does not monitor or store clipboard contents. Google's handling of spreadsheet content is governed by Google's own terms and privacy policy.

The extension does not use analytics, remote code, or external servers controlled by the extension developer. OpenAI's terms and privacy policy govern data sent to its services.

## Manual page assessment

The Windows native helper authenticates with OpenAI through a temporary loopback callback. It stores registration identifiers, account information and renewable OAuth credentials under `%LOCALAPPDATA%\AutoJobApply\chatgpt.bin` using Windows DPAPI for the current Windows user. Browser profiles running the same unpacked extension under that user share this local account store. The popup receives account labels and connection state. Sign out in the popup to clear the selected session. Review or disconnect access in ChatGPT settings if remote revocation fails.

On **Оценить страницу**, the helper reads the local scoring profile and criteria. It sends these with uncached job IDs, titles, companies, locations and full descriptions to the OpenAI Responses API using the approved ChatGPT plan and `store: false`. Scores, reasons and run details stay in local extension storage and the project's `mcp/.local` cache. The helper does not retain full descriptions. Profile edits are saved in `profile/scoring-settings.json`. This workflow has no application submission, chat posting or spreadsheet actions.

Optional local MCP is disabled by default. When paired, the extension makes authenticated background requests only to `http://127.0.0.1:17373` on the user's computer. It receives commands from a local MCP client and returns requested tab metadata, visible vacancy text, and action results. The local bridge binds to the loopback interface, requires a pairing key, and writes no job content to disk. An MCP client may send tool results to its own model provider according to that client's configuration and policies. MCP actions can dismiss or restore the selected job, copy text and confirm an available application prompt, write to the selected Google Sheets cell, or submit job text in the most recently used open ChatGPT tab. Use the popup's Disconnect MCP button and stop the local bridge to disable access. An action already running may finish.

## Local review journal (0.5.0)

Optional MCP traversal stores job IDs and encounter order, agent decisions/reasons, LinkedIn observations, confirmation evidence, imported history and operation guards in the extension's local browser storage. Full descriptions are returned to the calling MCP client but are not stored in this journal. Data is not synced or sent to a new cloud service. Clearing extension storage or removing the extension removes the journal. Existing user-triggered Sheets and ChatGPT destinations retain their existing behavior.

## Native applications and company reading (0.6.0)

An enabled MCP client can read native Easy Apply fields and current answers, fill explicit answers, select an approved local document, navigate steps and submit the application after reviewing it. Answers and documents are sent to LinkedIn through its native application UI; LinkedIn controls their subsequent processing. The Node MCP server reads only the requested absolute PDF/DOC/DOCX path (up to 5 MiB) and transfers bytes over the authenticated loopback bridge. File bytes are not returned as model text and are not saved by this extension. Field values are returned to the calling MCP client for review; that client controls its transcript/provider retention. The extension does not automatically persist field answers or document contents. Existing journal reasons and confirmation evidence can contain text supplied by the agent.

Company research opens a temporary inactive LinkedIn company tab, reads displayed About text and optional loaded posts, returns bounded source text/URLs to the MCP client, then closes the tab. It does not follow companies, contact people or send messages. Company pages use the browser's existing LinkedIn session; no LinkedIn cookies are exported or stored by the bridge.
