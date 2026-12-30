---
"@kilocode/cli": patch
---

Finish shutting down `kilo daemon -f` when it receives the stop signal more than once, so restarting the service no longer fails with a lock timeout.
