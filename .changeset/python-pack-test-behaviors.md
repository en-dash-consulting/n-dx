---
"@n-dx/lang-python": patch
---

With the Python pack, `ndx analyze` lists a Python test's process spawns, port binds, network calls, real sleeps and clock reads under its `behaviors` in `tests.json`.

The pack now produces lang-kit `testBehaviors` facts. Callees resolve through import aliases the way outbound calls do (`import subprocess as sp`, `from time import sleep as nap`). Each fact's `module` is the module the call resolves to. Python facts carry no mock information, so their `behaviors` omit `mocked`. Not reported: an httpx client given `app=` or an in-process transport, a sleep of literal zero, and an `asyncio.sleep` that is not awaited.
