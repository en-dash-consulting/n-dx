---
id: "9262b7bf-02d5-43d4-81fc-ba9b5cc8624c"
type: "task"
title: "Say the loopback Unix-socket path limit is macOS-only in SECURITY, README and the changeset"
slug: "say-the-loopback-unix-socket-path"
shortTitle: "Qualify loopback Unix-socket limit as macOS-only"
summary: "Rewrites three short passages so the security notes describe what the default sandbox network allows on macOS and on Linux separately. Nothing about the sandbox's behaviour changes."
description: "See the parent change for the finding. SECURITY.md (around line 97), the README's OS sandbox \"Network\" bullet and .changeset/sandbox-loopback-tool-network.md say `loopback` allows Unix sockets only inside the project and scratch directories. Rewrite those three places so they distinguish: on macOS, Seatbelt limits Unix sockets to the project and scratch directories; on Linux, loopback is a private per-run IP and abstract-socket namespace, and pathname sockets are limited only by what the sandbox's mounts make writable (the project, scratch and the host validation slot). Keep the rest of the text, including the macOS host-wide loopback trade-off. Check packages/llm-client/src/sandbox.ts comments for the same claim and qualify them too. No code or test change."
acceptanceCriteria:
  - "SECURITY.md, the README's OS sandbox Network bullet and .changeset/sandbox-loopback-tool-network.md state that the project-and-scratch Unix-socket limit is enforced on macOS only, and describe Linux as a private IP and abstract-socket namespace with pathname sockets limited by the writable mounts."
  - "Any comment in packages/llm-client/src/sandbox.ts that makes the same claim is qualified the same way."
  - "No code, test or behaviour change; the changeset stays patch for @n-dx/llm-client, @n-dx/hench and @n-dx/core, written per .claude/skills/ndx-release-notes/SKILL.md."
  - "No test is skipped, excluded or weakened and no timeout is raised."
priority: "high"
tags:
  - "sandbox"
  - "docs"
  - "review-fix"
source: "ndx-capture"
---
