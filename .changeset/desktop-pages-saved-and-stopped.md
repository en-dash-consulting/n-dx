---
"@n-dx/web": patch
---

The early preview at `/app/` now saves your answer only under the question you were answering, and keeps what you typed when that question changes meanwhile.

- The new question gets an empty field of its own, and "See the question" leads to it.
- When a request or a tweak is saved but its build can't start, its own page says why and what you can do. What you typed is no longer listed under "Not saved yet", and trying the build again makes no second request.
- When what a stopped build had done is still in the folder, the pages say that. They no longer say it was set aside. "Set it aside" is there when it can be tried again.
- A button that needs a word of warning has it beside it before you press it.

Your project's server can't start or stop a build yet, so for now you only see what changed about answering a question.
