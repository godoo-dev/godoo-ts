---
'@godoo-dev/client': minor
---

Fix the payment date in `accounting.calculateDaysToPay()`. It took the latest date in the invoice's full reconciliation, which could belong to another invoice settled by the same payment or to the exchange-difference entry booked with it. It now uses the entries matched with the invoice itself. An invoice that is settled without a `full_reconcile_id` now gets a result instead of `null`, so `reconcileId` is typed `number | null`. An invoice with an open instalment now returns `null`. Vendor bills are counted from their invoice date instead of their accounting date.
