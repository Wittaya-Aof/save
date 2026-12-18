# Confirmed forwarder departures

The local Codex scheduled reader uses the existing Outlook Email connection, read-only. It does not send, move, delete, mark read, or edit mail. The web application has no mailbox token. The computer, Codex and its Outlook connection must be available for scheduled reads. The same local relay delivers to localhost:3002 and the public domain. It is separate from the 20-minute document scanner; it does not open PowerShell, Node or a browser window.

Configure `FORWARDER_EMAIL_SENDERS` privately on both servers with exact approved SMTP addresses, not display names or broad domains. Empty configuration disables ingestion. Add a new sender only after verifying its original message in Outlook. `MAIL_DISABLED=1` continues to disable outgoing mail; this feature does not use SMTP or the existing mailer's Graph credentials.

## Safety contract

- A complete, bounded mailbox window and all pagination cursors are required. A missing page never advances the checkpoint. Default first window: previous 7 days; later windows overlap the last success by 24 hours and catch up in bounded windows.
- Only sent, non-draft messages from an approved actual sender are considered. Reply/forward history and HTML quote containers are excluded. Truncated bodies, requests for confirmation, draft documents, ETD schedules and future/ambiguous/impossible dates do not prove departure. Date-without-year inference is limited to the prior 60 days, including year rollover. Ambiguous numeric day/month values are held.
- Require exactly one PO and an explicit B/L label whose exact identifier matches exactly one existing import shipment and the fresh Odoo company/order. Multiple PO references, unlabelled references, missing records and uncertain split rounds are held. Vessel/voyage contradictions, conflicting actual dates and later retractions are held. Attachments are not automatically read or used as proof.
- Write only actual departure (`atd`), a forward-only `etd` status and a minimal source reference/quote. Planned ETD/ETA, ATA, goods, allocation, amounts, costs, documents and notes are untouched. No shipments are created. Arrival and warehouse receipt are never inferred from departure mail.
- Manual ATD values, including manually cleared blanks, stay protected. A manual stage stays unchanged. Advanced stages never move backwards. Replaying the same message is a no-op. There is no automatic rollback after a retraction: hold for human review.
- The endpoint forces an Odoo API read, then evaluates and saves the latest tracking state synchronously. Upstream failure never uses a snapshot. Viewer writes are denied. The regular runtime tracking/audit backup includes all business evidence; operational cursor/pending files are private under `data/ops/forwarder-mail-watch` and must be preserved during maintenance.

## Reader handoff

Use `node tools/forwarder-mail-watch.cjs window --root PROJECT_ROOT`. A pending window must be retried with `retry` before fetching more mail. Otherwise use the returned exact Outlook filter and ordering; follow `next_from_index` while `has_more=true`. Preserve the unmodified connector message objects, including `body`, sender/from, `isDraft`, Internet Message ID, timestamps, subject and source link. Never turn previews or quoted statements into invented confirmation fields.

Save a private JSON envelope (never Git) with `version:1`, exact `from`/`to`, `complete:true`, `messages`, and `pages:[{skip,count,hasMore,next}]`. Every page must be represented, starting at skip 0 and ending with hasMore false. No more than 500 messages or 8 days per window. If the connector cannot return a complete message/window, stop and retain the prior checkpoint; do not guess or silently truncate. `preview FILE` validates both destinations without writes; `apply FILE` queues the full envelope, validates both, then delivers to both. A partial outage keeps the pending envelope and checkpoint for idempotent `retry`. Do not run the scanner's quarantine replay or general tracking upsert from the scheduled mail task.

`status` reports the last completed coverage and whether delivery is pending. An existing run lock is an error, not permission to delete it: verify the previous owner stopped before recovering it. A successful process exit or enabled schedule alone does not prove a later scheduled run happened. Record the actual last-run coverage and target responses.

## Verification

Run `node --test tests/forwarder-departures.cjs tests/forwarder-departures-http.cjs tests/forwarder-mail-watch.cjs`, `node tests/forwarder-departure-browser.cjs`, and the full project suite. Stage the exact CI-passed image with separate data and sender configuration; demonstrate an actual positive ingestion, manual protection, idempotency and both roles before release. Use [the backup and release procedure](BACKUP-AND-RELEASE.md). Production verification uses GET and the dedicated preview mode; never create fictitious mail or mutate business records to test production.

Outlook field semantics: [Microsoft Graph message resource](https://learn.microsoft.com/en-us/graph/api/resources/message?view=graph-rest-1.0). From and sender can differ for delegation; this conservative integration requires an approved actual sender matching from. `isDraft` must be explicitly false. Internet Message ID deduplicates copies; provider message IDs can change after moves.
