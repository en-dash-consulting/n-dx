---
"@n-dx/graview": patch
"@n-dx/hench": patch
"@n-dx/llm-client": patch
"@n-dx/rex": patch
"@n-dx/sourcevision": patch
---

Test-only: every package e2e test that starts an n-dx CLI now builds the child's environment with the hermetic test harness.

The last files on the spawn policy's exemption list are converted and the list is gone, and llm-client's credential store test now starts the credentials CLI and its writer processes through the harness too. The policy test fails any package e2e file that starts one of our CLIs, by a path it recognizes, without `hermeticEnv` or `withHarnessEnv`; it now also recognizes a `"cli/<name>.js"` path joined onto a dist directory held in a variable.
