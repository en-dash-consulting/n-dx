---
"@n-dx/rex": patch
---

`rex add`, `ndx add`, MCP `add_item` and a title edit (`rex update --title`, `edit_item`) now have the light-tier model write a short title when the title runs past ten words.

Action needed: to keep these commands from calling a model, run `ndx config rex.generateShortTitles false .` (or pass `--no-short-title` on one `rex add` or `rex update`).

The call is made after the item is written, once per command: items created together share one call, and a title of ten words or fewer makes none. The command prints its result first and `rex` exits when the short title is stored; the MCP tools answer at once and write it in the background. Nothing fails or waits on the model: with no vendor configured, a failed or slow call (30 seconds at most), or an answer an open item already shows as its name, the item has no short title and lists show its title. A short title you supply is stored as given and no call is made.

A title edit that carries no `shortTitle` of its own now removes the stored short title, so it cannot describe the old title, and writes a new one under the same rules. `rex add "<description>" --format=json --summarize` drafts the short title in the call that drafts the summary and reports it as `shortTitle`; `--generated-short-title` passes it back on the accept.

With `rex.generateShortTitles` false, none of these calls is made, a retitle still removes the stale short title, and the `rex analyze` and `ndx plan` prompts stop asking for a short title.

Soft freeze: behaviour only. `add_item` and `edit_item` take the same arguments and return the same results; their `shortTitle` descriptions now say when one is generated, and `edit_item` lists `shortTitle` in `updatedFields` when a retitle removes it.
