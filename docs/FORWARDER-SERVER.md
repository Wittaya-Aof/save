# Server-owned forwarder mail reader

This is a separately configured reader inside the domain's existing application process. The VPS/Docker restart policy starts the application; a bounded in-process timer reads Microsoft Graph and uses the same `applyForwarderMail` function as the authenticated relay. There is no localhost target, browser login, Codex execution or Windows subprocess. Code presence or a successful fixture is not evidence of a live mailbox connection.

## Configuration and permission

Use a single-tenant Microsoft Entra application with its own client credential. Assign only `Application Mail.Read` in Exchange **Application RBAC**, restricted to the one configured mailbox. Verify that mailbox is in scope and another administrator-owned mailbox is out of scope using `Test-ServicePrincipalAuthorization`; do not read another mailbox to test scope. Do not add unscoped Graph application Mail.Read/Mail.ReadWrite/Mail.Send alongside the scoped assignment: those grants are additive. Mail.ReadBasic is insufficient because actual-departure confirmation needs the message body.

Provision these values privately outside Git and Docker build inputs:

- `FORWARDER_SERVER_ENABLED=0` until live preflight/staging gates pass.
- `FORWARDER_SERVER_INTERVAL_SECONDS=3600` (valid range 300–86400).
- `FORWARDER_GRAPH_TENANT_ID`, `FORWARDER_GRAPH_CLIENT_ID`, `FORWARDER_GRAPH_CLIENT_SECRET`.
- `FORWARDER_GRAPH_SECRET_EXPIRES_ON=YYYY-MM-DD`; stop using the secret at the beginning of that UTC date, rather than implying an expired credential works.
- `FORWARDER_GRAPH_MAILBOX=owner@example.com` and the existing exact `FORWARDER_EMAIL_SENDERS` list.

Only the token endpoint receives a POST, using client credentials for the Graph `.default` resource. The mailbox reader issues GET requests to the fixed Microsoft Graph host and the configured mailbox's messages path. It follows all opaque `@odata.nextLink` URLs while rejecting another host/mailbox, redirects, loops, malformed pages and excessive windows. It requests uniqueBody where available, with body as fallback. It does not fetch attachments. An expired/rejected secret, read failure or incomplete window never advances the mail checkpoint.

## Operation

The server begins after 60 seconds when enabled. Scheduled mutations must also be allowed; staging explicitly forces `FORWARDER_SERVER_ENABLED=0`, and its global `DISABLE_SCHEDULED_MUTATIONS=1` independently prevents timer startup. Use separate staging data/configuration. Timer calls never overlap and schedule the next run after the previous one ends. Fresh Odoo orders are required before any business update; each write revalidates the latest tracking state synchronously.

`GET /api/forwarder-mail/status` exposes only operational counters, coverage, enabled/configured/healthy flags and sanitized error codes. Viewer can read status. It does not expose app IDs, secret/token values, addresses, message bodies or source URLs. `POST /api/forwarder-mail/preflight` is admin-only and always read-only: it reads the real provider and calculates matches without writing business data or changing checkpoint/health history. It remains available for staging while its timer is disabled.

The first bounded window looks back seven days; its initial start is pinned before provider reads and retained across failure/restart until success. Later windows overlap successful coverage by 24 hours. Successful coverage is persisted in `forwarder_mail_state.json`. No message bodies, tokens or credentials enter that file. A restart replays from the successful watermark. If the process stops after the business write but before saving the watermark, the existing idempotency/manual protections make replay safe. Corrupt state fails closed; it is not reset to an invented current checkpoint.

Runtime backups now use `import-export-runtime-v2` with this state file in the flat allowlist and explicit missing-file records. The new verifier/restorer also accepts genuine v1 backups with their original 13-file contract. Restore v2 with the current tooling; old tooling does not know the new file. Credentials stay outside runtime backups under separate private retention.

## Gates before cutover

1. Run the isolated Graph, server timer, real HTTP fixture, manual-field and backup tests, plus the complete project/CI suite for the exact commit.
2. Build a source-only immutable image. Configure only a separate staging environment with the credential and keep its timer disabled.
3. Run the real Graph preflight, confirming body access, all pages, target mailbox and exact sender filter. This cannot pass without the organization's actual application permission. `node tools/verify-forwarder-graph.cjs` performs provider-only reads; `--credentials PRIVATE_FILE --root PROJECT_ROOT` supports private setup from an ignored entry file.
4. On isolated fixtures, prove automatic positive updates, no overlap, manual protection, page/upstream/disk failure, restart/idempotency and v1/v2 backup restore. Preserve the exact staged image identity.
5. Back up/freeze production as described in [BACKUP-AND-RELEASE.md](BACKUP-AND-RELEASE.md). Enable only the domain after the connection gates pass. Confirm an actual completed server-owned run and repeat after restart, checking fresh Odoo and preserving unrelated data. Do not put fictitious mail or test writes in production.
6. Pause the old device-only Codex heartbeat only after those server checks pass. A paused/absent credential leaves the old working reader in place. Local tracking does not automatically mirror future domain-only email updates.

Sources: [Exchange Application RBAC](https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac), [Graph client credentials](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-client-creds-grant-flow), [List messages/pagination](https://learn.microsoft.com/en-us/graph/api/user-list-messages?view=graph-rest-1.0).
