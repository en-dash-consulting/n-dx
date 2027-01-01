---
"@n-dx/hench": patch
---

The copy `ndx work --keep-unsaved` makes of your unsaved files can no longer be deleted while the build is starting or cleaning up.

- `hench unsaved put-back` and `done` are refused until it has ended, also from another project in the same repository.
- Such a build now counts toward the limit on builds at the same time (three by default) from the moment it starts, also while it waits for free memory.
- In a folder that is not in a git repository, where no copy can be made, the build does not start and no file changes. `--resolve` answers `unsaved-no-git`.
- A build that is stopped with Ctrl-C, or ends early, gives its place back at once.
