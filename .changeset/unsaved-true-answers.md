---
"@n-dx/hench": patch
---

`hench unsaved` and `hench save-points` say what they know and how to go on, and put nothing in the wrong folder when git gives no answer.

- A file you took out of git and ignored is never copied. `hench unsaved list` and `put-back` no longer call it "as it was": they say that there is no copy and that they can't tell. In JSON such files are under `notKept`, and no longer under `files` or `alreadySame`.
- When git does not say where a project is in its repository, `put-back`, `done` and `ndx work --keep-unsaved` stop. In a project that is a folder of its repository, `put-back` could write `pkg/file` to `pkg/pkg/file`.
- `hench unsaved ... --format=json` gives its refusals in JSON too, with exit code 1: `ok: false`, a `code`, a sentence in `said` and the `files`.
- The refusals name the right reason: a build in another project of the repository, with its folder; a save point of an earlier copy of the project that stood in the same folder; git that is missing or can't read the repository; and a project folder that can't be read.
