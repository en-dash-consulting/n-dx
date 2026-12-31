---
id: "a8f7ea89-bab3-4508-9d69-4a8e636ca205"
type: "change"
title: "Close the rare gaps left in undoing a quick review fix"
slug: "close-the-rare-gaps-left-in-undoing-a"
shortTitle: "Undo gaps in quick review fix"
summary: "In a few unusual situations, undoing a quick review fix can still leave a trace or take out a bit too much."
intent: "Found by the second Codex check of the quick review fix. The ordinary undo works and is tested. Each case below needs several unlikely things at once, so they were left out of that PR.\n\n- A Codex fix replaces a file with a folder, a later review pass adds another file inside that folder, and then the full test gate fails. The undo removes the whole folder, the new file included, and the saved patch does not hold it. Refuse the undo when the folder holds a file the fix did not touch.\n- Someone stages their own version of a file while the test gate runs, and Codex had staged the same file. The undo puts the older staged version back. Restore an entry only when it is still the one Codex left.\n- The patch of what the undo takes out cannot be saved, and someone edited one of those files in the meantime. The undo warns and goes on. Consider refusing instead.\n- A Codex fix fully stages a file the executor had added with git add -N. The undo stages it as an empty file.\n- The fix adds a test script that the automatic test command picks up. After the undo the gate still runs that command, which is gone, and the task fails."
priority: "low"
---
