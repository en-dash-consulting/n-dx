---
"@n-dx/core": patch
---

`ndx init` no longer slows down when the guidance it writes to CLAUDE.md or AGENTS.md contains a very long run of spaces.

It trims the end of its managed block without a regex. The text it writes is unchanged.
