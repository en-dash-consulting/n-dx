---
"@n-dx/web": patch
---

`ndx work --auto` no longer picks an idea saved in the early preview at `/app/` that nobody agreed to yet.

It is held until it has a way to tell it is finished and no question is open, and then it can be picked. In the plan it says "blocked" until then, and the preview goes on calling it an idea. Ideas saved before this update are not held.
