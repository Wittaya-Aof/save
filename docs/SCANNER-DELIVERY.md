# Shipment document delivery

The scheduled Windows scanner previously posted to port 3000 and read a root-level
tracking file. The active app uses port 3002 and data/. Refreshing Odoo only refreshes
PO/SO data; it does not copy the separately extracted shipment documents.

Set the private SHIPMENT_TRACKING_URLS to a comma-separated list of destinations.
Local default is http://127.0.0.1:3002. The cloud destination is configured privately,
not inferred from a different running service. Each destination must accept the
configured APP_USER/APP_PASSWORD and return fresh Odoo company/order identities.

Extracted facts are first persisted to data/ops/shipment-delivery/queue.json. Each
destination is acknowledged independently. Pending events are retried at the start
of each scheduled scan, without another AI extraction. Keep this private directory
with scanner-state backups; it contains shipment facts, never credentials. Do not
run standalone replay while the scheduled scanner is running. Corrupt queues fail
closed and are never silently replaced with an empty queue.

Delivery resolves a unique Odoo PO and tracking shipment. It preserves manual or
unattributed nonempty fields. Older scanner fields may be refreshed only through
the server's same-shipment guard and an exact loaded revision. The API derives the
stage and preserves manual stages and later stages. Money/checklists are not copied.

For an audited repair, first stop scheduled scanning, take full runtime backups and
restore them into isolated directories. Run tools/replay-scanner.cjs --source PRIVATE
without --apply to inspect a plan. Replay into isolated staging first. Only apply
the reviewed plan to live destinations after tests/CI/staging pass. Keep the source,
plan, backup and result private. Inactive or ambiguous POs remain explicitly skipped;
they are not guessed from a PO prefix or merged into an arbitrary company.

The existing Windows Script Host launcher stays hidden. Its scheduled entry must
use this project's scanner. Verify target acknowledgements and queue depth after a
run. A persisted queue is durable acceptance, not proof of remote delivery.
