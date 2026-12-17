---
"@n-dx/llm-client": patch
"@n-dx/hench": patch
"@n-dx/core": patch
---

Sandboxed agent commands (`ndx work`'s test gate, validation commands, typecheck and commit hooks) can now start and reach their own localhost servers, under the new default `sandbox.network: "loopback"`.

Action needed: to keep denying loopback on macOS, set `sandbox.network` to `none` with `ndx config sandbox.network none .` (or `NDX_SANDBOX_NETWORK=none`; local or user config only).

`loopback` allows binding, accepting and connecting on localhost and Unix sockets inside the project and scratch directories. Other hosts, DNS and the Docker and ssh-agent sockets stay denied. Before this, the default `none` also blocked localhost, so every test suite that starts a local server failed inside the sandbox.

On macOS Seatbelt cannot filter loopback by port or peer, so `loopback` reaches every listener on the machine's loopback, including other worktrees' dev servers and the hub. This is an interim grant until confined loopback validation moves required network tests onto fixtures the run owns. On Linux `loopback` is a private network namespace, so nothing on the host's loopback is reachable, and `none` is the same namespace there.

A repository still cannot set the value: a tracked `.n-dx.json` or a committed `.n-dx.local.json` is ignored. `ndx config sandbox.network` accepts `loopback`, and the run's posture line reads `tool network loopback` by default. The vendor CLI's network is unchanged.
