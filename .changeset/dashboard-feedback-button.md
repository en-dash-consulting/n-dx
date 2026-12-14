---
"@n-dx/web": patch
---

The dashboard's bottom bar has a `Feedback` button: write a bug report or a change request and send it as a prefilled GitHub issue or a prefilled email.

The dialog takes a kind, a title and details, and can attach the n-dx version and the browser; it never attaches a path, a project name or code. The dashboard posts nothing itself, and the dialog says before you open it that the GitHub link carries your draft to GitHub, where the issue becomes public when you submit it. `Open GitHub issue` opens a new issue on `en-dash-consulting/n-dx` in a new tab with the text and a `bug` or `enhancement` label filled in, and `Send by email` opens your mail app with a message to `n-dx@endash.us`; you send it from there. Text too long for a link is cut short with a note, and `Copy text` copies all of it. A static export (`ndx export`) does not show the button.

To make room for the button, the bottom bar's uncommitted-files chip shows just the count at phone width, and its panel opens above the bar on screens up to 960px wide, so neither runs off the screen.
