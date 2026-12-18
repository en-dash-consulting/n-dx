---
id: "715de7e2-fcd1-4189-a4c4-df61676c1aab"
type: "change"
title: "Guide repository trust and execution readiness before Hench starts work"
slug: "guide-repository-trust-and-execution"
shortTitle: "Guided trust and execution readiness"
summary: "Show people what is ready, which permissions are missing and what each approval would change before work begins. Keep unattended runs predictable."
intent: "An n-dx repository trust decision, vendor login, vendor project trust, sandbox availability and permission to call a project tool are independent. In the Codex parity effort an untrusted checkout selected a detected test command while an MCP read separately required approval. Neither symptom justifies automatic trust. Reuse the existing trust status, accept and revoke paths, init prompt and effective run resolution. #1184 owns validation mechanics and #1107 owns worktree binding. Change 454333c3 (spawned worktrees inherit repository trust) owns the trust model this change presents: the three-state decision (restricted, inherited, accepted), per-repository approvals, binding an accept to the reviewed digest, and the restricted test gate. This change is the operator's view of that model before a run and adds no trust rules of its own. Leave Git ownership, model selection changes and MCP enforcement in their respective lanes. Deliver one implementation draft per task through ndx work."
acceptanceCriteria:
  - "Before a task claim, show which capabilities are ready, restricted, inherited, missing, blocked or unknown and explain the effect on this specific run. Keep safe fallback available where already supported."
  - "Only an explicit, informed decision by the operator for the current checkout and reviewed settings can persist n-dx trust. No implication of vendor, parent, sibling, tool or browser trust, with one exception: a worktree n-dx spawned and registered may inherit an active repository approval under change 454333c3 (spawned worktrees inherit repository trust), and the report shows it as inherited, never as accepted."
  - "Interactive prompts, machine-readable output and unattended behavior use a common decision, the shared three-state trust decision from change 454333c3. Secrets stay private. A noninteractive run never waits on an approval, and unresolved required prerequisites stop before mutating task state."
touches:
  - "1bb0333a-d834-4e68-81d6-d728c2f8fcef"
  - "7e14ce05-95ad-4fa4-adc9-73d0c6742566"
priority: "high"
tags:
  - "hench"
  - "worktrees"
  - "trust"
source: "ndx-capture"
---
