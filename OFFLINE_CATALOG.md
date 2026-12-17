# Offline POS for Odoo 20

Upgrade ff_pos_receipt_manager before opening a new register. With all payments reconciled, enable **Load full POS catalog** on registers that need all saleable products. The default remains limited for devices with insufficient memory. The ordinary POS company, category and access filters still apply. Size the device and test the full catalog before rollout.

Open online first. The barcode icon confirms a point-in-time comparison of eligible variant IDs and standard barcodes with the POS index and IndexedDB. An unverified catalog may still contain saleable products. The indicator does not certify prices, lots, secondary identifiers, future changes, service-worker availability or payment delivery. Reload online after catalog changes only when pending orders have synchronized. Barcode rules still require a fresh successful fetch within 24 hours for offline restart.

Mobile Chrome uses a minimum 350 ms inter-key threshold. Use Enter or Tab suffixes to separate consecutive scans. A local miss while disconnected does not create a line. Remote product lookups have a 2.5 second wait limit. A late response can update the catalog but cannot append a sale. Use Odoo's usual cash payment flow. Keep the same register open and reconnect until pending paid orders clear. Never clear storage, uninstall, or change accounts to address a pending order. Reconcile the original UUID and payment before any manual action.

The addon checks authenticated /pos/ping while visible. Native navigation consults current-register pending and durability signals. Older servers fall back to cashier confirmation. Odoo owns IndexedDB and sync_from_ui. No alternate sales ledger or payment replay is introduced.

## Engineering log 2026-12-17

20.0.1.3.18 on local Odoo 20.0 (17ff827a). Fixed cold restart when PosDataPlugin receives no server delta by restoring cached templates only for the matching register and session. The original offline restart showed an ir.ui.view alert. A repeat recovered both UUIDs without the alert and added a third sale offline. Final revision also passed 12 cash sales over three radio and transport outages, including three rejected unknown scans. Verified payment amounts, line counts, quantity, product and UUIDs against PostgreSQL. Register-specific limit and company filter tested with small fixtures. No hardware, card, large-catalog or production rollout verification.

## 20.0.1.3.19 barcode diagnostics

Structured console traces report parser suffix, action start/return/warning/error,
lookup correlation ID, character length, local hit/miss, offline blocking,
remote start/timeout/connection loss, found/not found and elapsed milliseconds.
An action returning normally is not proof that a product was added or a sale paid.
Catalog verification logs only its outcome. Raw barcode/GS1 data, product names,
customer data and order content are deliberately excluded. No change to stock,
payment, parser or lookup behavior. Android 1.0.158 reads the allowlisted events.
