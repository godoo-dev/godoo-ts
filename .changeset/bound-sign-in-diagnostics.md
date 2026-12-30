---
"@godoo-dev/introspection": patch
---

`odoo-introspect generate` omits server tracebacks from sign-in errors. `odoo-introspect audience-manifest` now exits with status 1 instead of 4 for server-reported sign-in errors other than refused credentials or denied access.
