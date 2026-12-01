---
"@n-dx/web": patch
---

The dashboard's Run queue now takes drags: drop tasks or open changes in, drag rows into order or out again, and press `Run` to start the queue in order and open Live.

A dropped change lines up its ready tasks. A queued row comes off the queue when dropped on the drop zone under the list, on Work's Up next, or on Assign and schedule. The ↑, ↓ and ✕ buttons and the add picker stay as keyboard alternatives.

`Run` appears only while the queue holds an item. It starts `ndx work` on the first runnable item for as many tasks as the queue holds (at most 25), and later iterations take the queue's next items first. The dashboard does not clear the queue; `ndx work` takes each item off as it runs it.
