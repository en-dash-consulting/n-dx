---
"@n-dx/web": patch
---

The early preview at `/app/` now lets you ask for something in your own words, check what was understood and save it as a request.

- What you type is read once. You get a draft whose lines and part you can change, one question to answer, an answer, or the request that is the same thing already.
- You are asked at most two questions, and each answer stays under its own. After that the draft says in one sentence what was taken for granted.
- What you typed or changed is still there after an error, a reload or going back, also while something is being saved or when the request changed meanwhile.
- What you typed and didn't save is listed under "Not saved yet" on the page for asking, with a way back to it. You can discard it there, and bring it back while the page is open. Home and the note after a save lead there.
- When you add to words you already asked, they go on from the first ones. Other words you cancel can be brought back.
- The page you are on stays as it is when the same words are saved or removed somewhere else.
- Where your AI may not read requests, you save your words as they are and agree on the details later.
- A saved request that still needs an answer, a way to tell it is finished or a part has a page that asks for just that. Its own page and Pending work lead there.
- A request that was agreed on and is in no part now says it still has to be sorted.

It can't start a build yet.
