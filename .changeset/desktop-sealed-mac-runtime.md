---
"@n-dx/core": patch
---

The `ndx` inside n-dx Desktop for macOS runs only the runtime sealed in the signed app, never one unpacked into `~/Library/Caches/n-dx/runtime`.

The standalone launcher, inside `<name>.app/Contents/MacOS/` beside `Contents/Resources/ndx-runtime/`, uses only that runtime: it ignores `NDX_EXE_CACHE`, never unpacks, refuses a missing or mismatched runtime with "download n-dx Desktop again", and runs no script from outside the bundle, so n-dx extensions and a custom `graview.bin` need your own `ndx`. The plain standalone `ndx` behaves as before on every OS. `ndx --standalone-info` also reports `sealed`.
