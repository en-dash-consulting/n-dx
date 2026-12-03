---
id: "13c61379-55cd-4431-98a0-f2e01f4d49fd"
type: "change"
title: "Saving run settings from the dashboard no longer leaves the repository restricted, and a trust refusal brings back the Trust banner"
slug: "saving-run-settings-from-the-dashboard"
shortTitle: "Dashboard saves keep repository trust; refusals show the Trust banner"
summary: "Starting a task from the dashboard could quietly switch the project back to \"not trusted\", and the next start was refused with a message pointing at the terminal while the Trust banner stayed hidden. The dashboard's own save now keeps trust, and a refusal brings the banner back with its button."
intent: "Saved `run` blocks on PRD items are part of the repository trust digest (`collectRepoExecutionConfig` in llm-client), and a block with posture keys is a finding. Start Working's one-click `saveRun` and the Prepare task Save both write such a block through `writeTaskRun`, which moved the digest: a baseline repository became `untrusted`, a trusted one `changed`. `RepoTrustStrip` reads `/api/trust` once on mount, so it did not reappear, and the 403 said only \"Review it with 'ndx trust .'\". Reported by the user after trusting in the UI."
acceptanceCriteria:
  - "A repository that is unrestricted before the dashboard saves run settings on a task is still unrestricted after the save."
  - "A repository that was restricted before the save stays restricted after it."
  - "Config outside the saved run blocks that changes while the save is in flight is not trusted by the save."
  - "When a start is refused because the repository is restricted, the Trust banner is shown with current findings and its Trust button, even after 'Not now' or when the state changed after the page loaded."
  - "The refusal message names the banner and its button, and the two terminal commands that review and accept."
touches:
  - "1bb0333a-d834-4e68-81d6-d728c2f8fcef"
priority: "high"
tags:
  - "web"
  - "trust"
source: "ndx-work"
---
