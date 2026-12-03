---
"@n-dx/sourcevision": patch
---

`sv workspace` refuses a configured member that resolves outside the project, through `..` or a symlink, and names it, instead of copying that folder's analysis into this project's results.

Action needed: a `sourcevision.workspace.members` entry that points outside the project (for example a sibling checkout at `../other`) now stops aggregation; move that checkout inside the project or remove the entry. Sibling checkouts are not supported as members, with no local opt-in: to aggregate one, run  from a directory that contains both.

A member whose analysis directory (`.sourcevision`, or one inside a `.ndx` container) or analysis manifest resolves outside the project is refused the same way. Any other analysis file symlinked out of the project is not read, for configured and auto-detected members alike. `sv workspace --add` refuses such a member before saving the config, and `sv workspace --status` lists one as refused without reading it. Members inside the project aggregate as before.
