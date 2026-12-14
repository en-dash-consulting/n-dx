---
id: "5dff8c9e-9397-4934-9d87-f7107283622a"
type: "task"
title: "Record that the vendor-cli profile's writable MDS cache is reachable from the agent's shell commands"
slug: "record-that-the-vendor-cli-profile-s"
description: "llm-client/src/sandbox.ts:593-598, 644 makes the per-user Security MDS cache writable to everything under the vendor-cli profile. In CLI mode the agent's Bash children inherit that profile, so this is a write channel from a confined process into a database unconfined processes read. SECURITY.md:222-231 and the code comment do not record it, and the changeset says 'writable to the Claude CLI only'. Whether tampering with mdsDirectory.db can make an unconfined process load attacker-chosen modules was not confirmed."
acceptanceCriteria:
  - "SECURITY.md and the code comment state that the MDS cache is writable to the CLI and every command it runs, and why"
  - "The changeset wording matches"
  - "Either the impact of writing mdsDirectory.db is assessed and recorded, or the write grant is narrowed to what the keychain lookup needs"
priority: "medium"
source: "ndx-adversarial-review"
---
