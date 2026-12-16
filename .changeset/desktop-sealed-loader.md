---
"@n-dx/core": patch
---

The `ndx` inside n-dx Desktop for macOS now refuses every `import`, `require` and worker thread whose file is outside the signed app.

The standalone launcher installs Node module hooks in every n-dx process the app runs, and in each of its worker threads, before any n-dx code loads. A refused load fails with `ERR_NDX_SEALED_OUTSIDE_RUNTIME` and names the file. Only `file:` modules inside the app and Node builtins load. The app's `ndx` exits rather than run without the hooks on a Node.js older than 22.15. The plain standalone `ndx` and npm installs behave as before.
