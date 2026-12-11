---
"@n-dx/hench": patch
---

Git commands inside an `ndx work` run on macOS now work when `~/.gitconfig` or files in `~/.config/git` are symlinks into a dotfiles folder.

The sandbox matches the path a symlink resolves to, so a linked `config` or `ignore` was denied and git failed with "unable to access". The tool, Claude CLI and git-hook sandboxes now also grant read access to each linked file itself, never its folder. A link that is, or resolves to, a credential file (`credentials`, `.git-credentials`, `.netrc`, or anything under `~/.ssh` and the other denied home paths) stays blocked. Files named by `include.path` or `includeIf` inside the config are not followed yet.
