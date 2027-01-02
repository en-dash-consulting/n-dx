---
"@n-dx/hench": patch
---

`hench unsaved save` commits the unsaved files you name, and nothing else, in your own name.

- `hench unsaved files` lists the unsaved files that can be saved, each with a fingerprint. `save` takes them as JSON on its standard input, and refuses when one changed since.
- The project's own commit hooks run. What a hook adds beside your files is left out of the commit. When a hook changes one of them, nothing is committed, and `hench unsaved put-mine-back` restores your version.
- What else is staged or unsaved stays as it was. A file with another version staged is committed only when that version is named too.
- Nothing is committed while a build runs in the folder, in the middle of a merge or a rebase, or when git has no name for you.
