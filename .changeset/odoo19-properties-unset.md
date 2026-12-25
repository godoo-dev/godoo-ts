---
'@godoo-dev/client': minor
---

Support Odoo 19 properties that were never set. Odoo 19 returns them without a `value`, which made `propertiesToWriteFormat()`, `client.properties.updateSafely()`, `updateSafelyBatch()`, `getCurrentWriteFormat()` and property bindings throw. The write format now uses `[]` for tags and many2many and `false` for every other type. Bindings read them as `[]` for tags and many2many and `null` for every other type, including boolean. `value` is now optional in the property read types.

Property bindings now clear integer and float properties with `null` instead of `false` when patching. Odoo 19 ignored the `false` when the stored value was `0`, although the write was acknowledged.
