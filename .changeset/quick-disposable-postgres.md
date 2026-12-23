---
'@godoo-dev/testcontainers': patch
---

Start the disposable Postgres with `fsync`, `synchronous_commit` and `full_page_writes` off, so cold starts survive slow disks. Report it ready only once it accepts TCP connections, not while the image is still initialising it.
