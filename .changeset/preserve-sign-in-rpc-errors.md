---
"@godoo-dev/client": patch
---

`authenticate()` now throws `OdooAuthError` only when Odoo refuses the login. Other errors that Odoo reports during sign-in, such as a database outage or a wrong database name, keep their own `OdooRpcError` class, `code` and `data`.
