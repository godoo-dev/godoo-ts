---
'@godoo-dev/client': patch
---

Restore browser and Worker bundling for imports from `@godoo-dev/client` by removing the RPC error classifier's dependency on `node:util`.
