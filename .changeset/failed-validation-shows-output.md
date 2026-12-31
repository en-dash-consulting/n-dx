---
"@n-dx/hench": patch
---

When a task's own tests fail, `ndx work` now shows what the test command printed and how it ended, and names a timeout as a timeout.

The reason starts with one line naming the command and its exit code, time limit, output limit or signal. The end of stdout and of stderr follows, each labelled, cut to 4,000 characters and with credentials redacted. Before, failures printed to stdout were lost, and any text on stderr hid a timeout.

A failing test is also no longer reported as a vendor sign-in or rate-limit problem because of words in its output or command.
