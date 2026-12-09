---
"@n-dx/hench": patch
---

`ndx work` runs on the Claude CLI can run Bash again when your Claude settings enable `sandbox`; before, every Bash call failed with `sandbox_apply: Operation not permitted`.

hench confines the Claude CLI in its own Seatbelt or bubblewrap sandbox, and neither backend can nest. With `sandbox.enabled` set in the operator's Claude settings, the CLI tried to sandbox each Bash call inside hench's sandbox, macOS refused, and the CLI's retry outside the sandbox was denied in unattended runs, so tasks finished with code written but nothing tested, staged or committed. hench now starts a confined Claude CLI with `--settings '{"sandbox":{"enabled":false}}'`; hench's sandbox still bounds the CLI and every command it starts. Runs with `NDX_SANDBOX=off`, or on a host with no sandbox backend, are unchanged and keep the CLI's own sandbox.
