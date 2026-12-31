---
id: "df58ae18-bcac-4581-9944-09b7c86406b8"
type: "task"
title: "Save points that never stand in the way, take little room and say it plainly"
slug: "save-points-that-never-stand-in-the"
shortTitle: "Save points stay out of the way and take little room"
summary: "One damaged save point no longer stops the others, copies of large files take little room, and every refusal is a sentence a newcomer understands."
description: "What two readers found in the save points (65076cdd) that costs nobody their work, but stops somebody or tells them the wrong thing. After the correction of setting aside, and after building works.\n\n1. One damaged list stops every command in every worktree: with `{}`, `null` or `[]` in a save point's `list.json`, `save`, `list`, `set-aside` and `delete` fail with \"Cannot read properties of undefined (reading 'localeCompare')\", and each refused `save` leaves a full copy behind. Such a save point is named once as damaged with where its files are, and the rest works. It is never deleted by itself. The same for an entry of a kind this version does not know.\n2. A lock whose process number belongs to another program by now says \"Wait until that has ended\" for as long as that program runs, and no build starts. A lock from before the computer was last started is a dead one. For the rest, say how old it is, and let a lock hold when its process began, so that another program with the same number is known.\n3. Every refused try leaves a full copy marked undone. When all of it was undone and each file was looked at and is as the copy has it, the copy goes. Anything in doubt stays.\n4. A save point takes as much room as the unsaved files: three with a 500 MB file took 1.5 GB, and up to 20 are kept. Node's `COPYFILE_FICLONE` makes a full copy on macOS (tried 2026-12-31 on Node 22: 400 MB used, and `COPYFILE_FICLONE_FORCE` answers ENOSYS), while `cp -c` takes no room there. Find a way that takes none for large files where the disk can do it, without a process for each small file. The option for unsaved files uses the same copying and gets it too. `list` says how large each one is.\n5. The sentences hold system words and n-dx's own paths (\"EACCES: permission denied, open ...\", \"ENOSPC: no space left on device, copyfile ...\"), git words (\"Something was staged meanwhile\") and options (\"Pass --yes\"). A full disk, a folder that can't be written and a missing git each get a plain sentence and a code. A folder that git can't read is not \"not in a git repository\". An unfinished `git am` is \"changes from somewhere else\", not \"a patch\".\n6. `delete --yes` of a step that is only half set aside says first that this is the only copy of those files.\n7. `set-aside` says when the folder is on another branch than before the step, and that the step's commits stay.\n8. A project that is not set up answers with JSON too when asked with `--format=json`, so the web side has a sentence for it. A project folder that is gone and a crash have one as well, without \"ENOENT\" or a Node version.\n9. A run record from another computer is not \"still running, stop it first\".\n10. 4,000 new files in one folder take 16 s to set aside, against 8 s in 40 folders: `clearBeside` reads the folder again for each file."
acceptanceCriteria:
  - "With one damaged list among the save points every command still works, names it, and keeps its files"
  - "A lock left from before the computer was started, or whose number is another program's by now, stops nothing"
  - "A try that was refused and fully undone leaves no copy behind; one in doubt keeps it"
  - "On a Mac a save point with a 500 MB unsaved file takes less than 10 MB of room, and is still right when that file is changed afterwards"
  - "No sentence holds a system error code, a path of n-dx's own, a command or an option"
  - "Each of the other numbered points has a test"
priority: "medium"
source: "ndx-capture"
blockedBy:
  - "65076cdd-b796-4f7f-8f3b-ce3dc1707d77"
---
