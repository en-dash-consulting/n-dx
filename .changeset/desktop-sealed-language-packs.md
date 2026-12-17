---
"@n-dx/sourcevision": patch
---

In n-dx Desktop for macOS, analysis no longer loads language packs from `~/.ndx/packs`, and `sv pack add` refuses.

The app runs only the code it ships with. Go is built in and works as before. Java, PHP, Python and Terraform files get inventory only, and analysis says so once per run instead of suggesting `ndx sv pack add`. To analyse those languages, start a hub from a terminal with an `ndx` you installed; the app joins it. The standalone `ndx` and npm installs are unchanged.
