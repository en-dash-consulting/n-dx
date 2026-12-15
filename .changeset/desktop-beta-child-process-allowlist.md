---
"@n-dx/core": patch
---

Internal: the child-process allowlist names the scripts of the new private `@n-dx/desktop` package, a macOS desktop beta run from a source checkout.

The desktop app is not published and no n-dx package depends on it, so `ndx` behaves as before and installs nothing new.
