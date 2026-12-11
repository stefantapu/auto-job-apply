# Verification record and remaining coverage

## Live activation — 2026-11-03

- Moved extension loaded/paired, client reconnected; `list_job_tabs` and `journal_read` succeeded. Refreshing LinkedIn restored the content script after an initial read timeout.
- Job/description reads, company About, native Applied routing and an Easy Apply first-page read were checked. Company posts were not checked live. Scans remained `complete:false`; exhaustive search coverage was not established.
- Historical import restored 13 submitted, 13 Sheets-confirmed, 18 rejected and 9 deferred entries. [Source rows](../../../runs/history/history-import.md) and [read-response snapshot](../../../runs/history/journal-after-restore.json) remain available. Original operation guards were not recovered.
- At migration, the local suite passed 101/101, including native DOM cases. Old output dumps were removed during cleanup; run `npm test` for current automated results.

## Subsequent application runs

- [Real run](../../../runs/mcp-real-run-2026-11-03/journal.md): confirmed applications; SDUI radio labels, success alerts treated as validation errors, submit-confirmation timeouts and saved-form resume limitations observed. Browser evidence reconciled specific submissions; uncertain write guards were preserved.
- [Subagent run](../../../runs/mcp-subagent-run-2026-11-03/journal.md) and [issues](../../../runs/mcp-subagent-run-2026-11-03/mcp-issues.md): confirmed external submissions; partial autocomplete guard and DDB privacy/reCAPTCHA blockers remain recorded.

These are dated observations, not proof of the current browser connection or fixes for outstanding issues. No new live application is required for a documentation cleanup.

## Cleanup verification — 2026-11-03

- Full existing suite passed 101/101 with host access. Sandbox-only execution blocked localhost networking and isolated Chromium; the host rerun passed both scenarios.
- JSON syntax and local Markdown links validated after moving profile/run records. No extension runtime code or live browser state changed by cleanup.
