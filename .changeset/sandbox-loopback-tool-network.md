---
"@n-dx/llm-client": patch
"@n-dx/hench": patch
"@n-dx/core": patch
---

Sandboxed agent commands (`ndx work`'s test gate, validation commands, typecheck and commit hooks) can now start and reach their own localhost servers, under the new default `sandbox.network: "loopback"`.

Action needed: to keep denying loopback on macOS, set `sandbox.network` to `none` with `ndx config sandbox.network none .` (or `NDX_SANDBOX_NETWORK=none`; local or user config only).

`loopback` allows binding, accepting and connecting on localhost and Unix sockets. Other hosts, DNS and the Docker and ssh-agent sockets stay denied. Before this, the default `none` also blocked localhost, so every test suite that starts a local server failed inside the sandbox.

On macOS Seatbelt limits Unix sockets to the project and scratch directories. On Linux `loopback` is a private per-run network namespace (IP and abstract Unix sockets), so nothing on the host's loopback is reachable, and `none` is the same namespace there; pathname Unix sockets are limited only by what the sandbox's mounts make writable: the project, scratch and the host validation slot. On macOS Seatbelt can name an exact port but not a range or the run's own ephemeral listeners, so `loopback` reaches every listener on the machine's loopback, including other worktrees' dev servers and the hub. That is the accepted trade-off; set `none` to deny loopback on macOS.

A repository still cannot set the value: a tracked `.n-dx.json` or a committed `.n-dx.local.json` is ignored. `ndx config sandbox.network` accepts `loopback`, and the run's posture line reads `tool network loopback` by default. The vendor CLI's network is unchanged.
