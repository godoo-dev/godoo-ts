---
'@godoo-dev/client': patch
---

Return `null` when Odoo omits the JSON-RPC `result` because the called method returned `None`. The client used to throw `OdooProtocolError` although the call had succeeded. Error responses and malformed envelopes still throw.
