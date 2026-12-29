---
"@n-dx/web": patch
"@n-dx/hench": patch
"@n-dx/rex": patch
"@n-dx/sourcevision": patch
"@n-dx/llm-client": patch
"@n-dx/graview": patch
"@n-dx/graview-face": patch
"@n-dx/lang-php": patch
"@n-dx/lang-runtime": patch
"@n-dx/desktop": patch
---

Test-only: tests that start processes retry their temp-directory removal, so a Windows `EBUSY` at teardown no longer fails a passing test.

One helper, `tests/temp-dir.mjs`, retries 10 times 100 ms apart, then throws on POSIX and warns on Windows; the package helpers delegate to it. The branch-health integration tests wait for the git commands they started before removing anything. `tests/e2e/temp-dir-removal-policy.test.js` fails a test file that starts a process and removes a directory recursively without retrying.
