---
"@n-dx/hench": patch
---

The rollback prompt after a failed `ndx work` run no longer lists or deletes a source file the agent moved into the PRD tree with plain `mv`; it is kept like a staged rename.

A plain move shows up as a deleted path and an untracked one. Hench now asks git's rename detection to pair them (on a scratch copy of the index, so the real index is untouched), classifies the pair as the agent's work, and leaves both ends alone. The prompt now says that renames made with plain `mv` are preserved too, as long as git still pairs the moved file with its source; a file edited past recognition after the move is listed like a new one. The check works however many paths are dirty (no path goes on the command line, which Windows caps), and if git cannot be asked the prompt says the moves went unchecked instead of promising they are kept.
