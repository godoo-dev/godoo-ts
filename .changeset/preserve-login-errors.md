---
"@godoo-dev/client": patch
---

Preserve `OdooNetworkError` and `OdooProtocolError` during sign-in so callers can distinguish connection and protocol failures from a rejected login.
