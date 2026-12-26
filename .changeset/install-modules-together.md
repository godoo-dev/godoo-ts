---
'@godoo-dev/testcontainers': patch
---

`startOdoo()` installs all requested modules in one Odoo operation instead of one per module, so Odoo rebuilds its registry once. If that operation fails, it installs the modules one at a time as before.
