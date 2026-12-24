---
"@n-dx/hench": patch
"@n-dx/core": patch
---

Test-only: every test worker now gets its own throwaway `CLAUDE_CONFIG_DIR`, so n-dx's suites no longer read the developer's or runner's real `~/.claude.json` or `~/.claude/`.

The hermetic harness used to clear the variable in the worker while keeping the real home, so in-process code resolved Claude Code's config through the home directory. The worker and the CLIs it spawns now share one directory under the worker's temp root. Tests that need the variable unset set it up themselves and restore it afterwards.
