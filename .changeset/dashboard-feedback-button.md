---
"@n-dx/web": patch
---

The dashboard's bottom bar has a `Feedback` button: write a bug report or a change request and send it as a prefilled GitHub issue or a prefilled email.

The dialog takes a kind, a title and details, and can attach the n-dx version and the browser; it never attaches a path, a project name or code. Nothing is posted from the dashboard. `Open GitHub issue` opens a new issue on `en-dash-consulting/n-dx` in a new tab with the text and a `bug` or `enhancement` label filled in, and `Send by email` opens your mail app with a message to `n-dx@endash.us`; you send it from there. Text too long for a link is cut short with a note, and `Copy text` copies all of it. A static export (`ndx export`) does not show the button.
