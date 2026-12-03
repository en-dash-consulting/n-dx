---
"@n-dx/core": patch
"@n-dx/llm-client": patch
"@n-dx/hench": patch
"@n-dx/rex": patch
"@n-dx/sourcevision": patch
"@n-dx/web": patch
"@n-dx/graview": patch
---

On Windows, `ndx`, the dashboard and the agent no longer run a `git`, `gh` or other program committed in the project in place of the one on PATH.

Action needed: on Windows, a project command run through `cmd.exe` that starts a script in the project root by bare name, such as `gradlew test` or `build.bat`, needs a `.\` prefix (`.\gradlew test`), as it already does in PowerShell.

Windows looks in the working directory before PATH when it runs a bare command name. Every n-dx entry point (`ndx`, `hench`, `rex`, `sourcevision`, the dashboard server and `ndx graview`) now sets `NoDefaultCurrentDirectoryInExePath` when it starts, so that lookup is off in the process and in every program it starts. The git helpers that answer for a working directory (HEAD, branch, worktree list and root, common git directory, tracked-file checks) also run git by the absolute path PATH gives, so they are covered when another program calls them.
