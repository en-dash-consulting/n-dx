---
"@n-dx/web": patch
---

Test-only: web test files no longer leave a fake `setInterval` behind for later files, and a file that starts with one now fails at once.

Three viewer tests spied on `setInterval` under fake timers. Vitest restored the spy again when the file ended, which put the dead fake back, and `hub-update-restart.test.ts` then hung at "waiting for quiet". They count timers instead. The new setup file `tests/setup/real-interval-guard.ts` names the file that leaked.
