---
id: "f6e7d3e0-c489-4a6e-9a66-18637eea67e7"
type: "task"
title: "Keep, take out and put back, without ever losing work"
slug: "keep-take-out-and-put-back-without"
summary: "Keeping records a decision. Undo takes a change out and can bring it back, and anything not saved is safe throughout."
description: "Save points: before a build starts from the app, record the folder as it is, uncommitted and untracked files included, as a commit object under `refs/ndx/save-points/<request>/<n>`, without touching the index, the files or the branch (a temporary index). Never pushed; at most the newest 20 are kept per project; ignored files are not in it.\n\n`keep`: records the decision (who, when) in the plan's own state and applies the change's amendments the way today's apply step does.\n\n`put-back` (Undo, Take it out): works out the commits this request's runs made (recorded on the run, by id, never by message text), and adds one commit that reverts them, newest first. Refuse, with nothing changed, when: a run is active in the folder; uncommitted work touches the same files (say which, offer to wait); the revert conflicts because later changes build on it (name the later requests); a commit is a merge or is not on this branch. Do it in a temporary worktree or index first, so a conflict is found before the folder is touched. The request becomes `out` with `outWas`, and the plan records the revert commit.\n\n`bring-back`: reverts the revert under the same rules.\n\n`tick`: stores which agreed lines the person ticked, on the request.\n\nThis is where a mistake loses work, so write the failing tests first: committed, not committed, dirty in other files, dirty in the same file, staged and unstaged halves of one file, untracked files, two commits, a later change on the same lines, a rename, a file mode, a submodule and a linked worktree."
acceptanceCriteria:
  - "After put-back the tree equals the tree without that request's commits, and history only grew"
  - "Uncommitted, staged and untracked work is byte for byte the same after put-back, bring-back and every refusal"
  - "A conflict, an active run, or unsaved work in the same file is refused before anything in the folder changes, and the sentence names what is in the way"
  - "bring-back puts the request's change back on today's files and keeps everything committed since; with nothing committed since, every path outside the plan's own folder is as it was before put-back"
  - "A save point holds uncommitted and untracked files, changes nothing in the folder, and is never pushed"
  - "keep records the decision and the next answer says kept"
  - "Each case in the description has a test with a real git repository"
priority: "high"
source: "ndx-capture"
blockedBy:
  - "629baa69-f8e3-450a-b4c4-14ab0de3d256"
---
