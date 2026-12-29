---
id: "dec84c75-a9e1-4755-b7a9-ab65fceb5627"
type: "task"
title: "Start the credential store writer test through the hermetic harness, so every package e2e test does"
slug: "start-the-credential-store-writer-test"
shortTitle: "Credential store e2e test through the harness"
summary: "One llm-client test still starts a command with the developer's own environment, although this change says none do. This converts it and lets the policy check see that kind of path."
description: "Hal's stack review of #1247. packages/llm-client/tests/e2e/credential-store-writers.test.ts builds its child env from { ...process.env, NDX_HOME: home } in childEnv(), so the credentials CLI and the writer processes get the worker's HOME and PATH. The policy scan misses it because the path is join(DIST, \"cli/credentials.js\"), not a dist/cli/ literal. Build childEnv() through hermeticEnv, keeping NDX_HOME, and drop the hand-written TYPESAFE_API_KEY delete, which the harness now does. Teach CLI_PATH_RE in tests/e2e/hermetic-spawn-policy.test.js the shape join(<dir>, \"cli/<name>.js\") so a regression is caught. .changeset/package-e2e-hermetic-harness.md claims every package e2e test uses the harness and does not list @n-dx/llm-client."
acceptanceCriteria:
  - "credential-store-writers.test.ts starts every child with an env built by hermeticEnv, and its own NDX_HOME still reaches the child"
  - "The spawn policy scan flags an unharnessed spawn of join(DIST, \"cli/credentials.js\"), with a scanner test for that shape, and EXCEPTIONS stays empty"
  - ".changeset/package-e2e-hermetic-harness.md lists @n-dx/llm-client and describes only what the policy test can see"
  - "No assertion is dropped, no test is skipped, no timeout is raised, and no row is added to tests/unit-tier-register.md"
priority: "medium"
---
