---
"@n-dx/lang-runtime": patch
---

Test-only: the toolchain-cache test builds its `.tar.gz` fixture in-process instead of running the first `tar` on PATH.

On Windows, Git for Windows' GNU tar can come before `System32` on PATH and fails to write the fixture, so the test failed there before reaching the code under test. The archive is now a gzipped ustar built with `node:zlib`; `installToolchain` still extracts it with the system `tar`.
