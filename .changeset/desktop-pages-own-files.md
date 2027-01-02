---
"@n-dx/web": patch
---

The early preview at `/app/` now names your own unsaved files that a build changed, and lets you put them back or leave them as they are.

- "Your own files" is on the page of the build, the result and the request. While the build is still going on it only names them, and says when you can settle it.
- The page of a build that is going on here says that what you change in the folder meanwhile is saved with the build, or set aside with it when you stop it.
- When a build failed and left its work in the folder, "Set it aside" is there in place of "Build it", which would be refused. After that you can build it again.

You can now start, stop and carry on a build there.
