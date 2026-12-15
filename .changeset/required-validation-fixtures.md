---
"@n-dx/hench": patch
---

`ndx work` now tells test launchers when a complete run is required.

Hench sets `NDX_TEST_GATE_REQUIRED=1` for the mandatory command and its retry. A launcher can stop with a clear failure if a required test needs an unavailable local socket.
