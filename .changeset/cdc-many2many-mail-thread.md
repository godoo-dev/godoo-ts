---
'@godoo-dev/client': patch
---

Fix two CDC results on Odoo 18. Changes to `many2many` fields now carry the display names Odoo stores; they used to resolve to `null`. `cdc.check()` reads `is_mail_thread` from `ir.model`, so `isMailThread` is no longer `true` for models that only have a `message_ids` field, such as `res.users` and `fetchmail.server`.
