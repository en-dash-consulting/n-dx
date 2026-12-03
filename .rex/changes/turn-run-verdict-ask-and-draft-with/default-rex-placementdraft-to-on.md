---
id: "e990995f-bad2-4b7c-80d2-41755cc3b24e"
type: "task"
title: "Default rex.placementDraft to on"
slug: "default-rex-placementdraft-to-on"
description: "Dropped from this change (review of #1141): web.sidecar is now on by default, and with the Sidecar on Place with Sidecar replaces Draft with the model (SP3, task 'Place with Sidecar replaces Draft with the model when the Sidecar is on'). Turning rex.placementDraft on by default would open the token-spending draft endpoint with no default UI that calls it, so the toggle stays off. Revisit only if SP3 changes. Original plan: set defaultValue to true in FEATURE_REGISTRY and the fallback in components/prd-tree/change-placement.ts; the draft endpoint's self-enforced gate in routes-rex/placement.ts stays."
acceptanceCriteria:
  - "With nothing stored, an Inbox change's placement form shows Draft with the model"
  - "Storing false hides the button and the draft endpoint refuses"
priority: "low"
tags:
  - "feature-flags"
source: "ndx-capture"
---
