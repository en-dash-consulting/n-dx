---
"@n-dx/web": patch
---

The early preview at `/app/` now shows why a build ended within a few seconds, and "Your first change" keeps its place when you stop the build.

- After a build ends, and after you open the page, it asks for news three more times in quick succession. An offer to save a file the build needs used to come about 15 seconds late.
- When your only request was stopped, "Your first change" stays at "Build", says that it was stopped and leads back to it. Before, it went back to the first step.
