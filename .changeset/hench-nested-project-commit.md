---
"@n-dx/hench": patch
---

`ndx work` now commits a finished task's files when the project is a folder of a larger repository, and the commands it prints there work from the project folder.

Before, with `hench.autoCommit` off, one file the agent forgot to stage failed such a run: the `git add` looked for the file in the wrong folder, and the refusal called existing files deleted and suggested `git rm --cached` for them. A review repair or quick review fix to a file beside the project was refused too, and fail-forward could not commit leftover work.

The refusal still lists files by their path in the repository. Its commands now say which folder to run them in and name the files from there. Nothing changes for a project at the root of its repository.
