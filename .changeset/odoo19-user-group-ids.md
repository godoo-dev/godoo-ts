---
'@godoo-dev/testcontainers': patch
---

Detect `res.users` group membership field (`group_ids` on Odoo 19+, `groups_id` on Odoo 17–18) via `fields_get` in `provisionUsers()` instead of hardcoding `groups_id`.
