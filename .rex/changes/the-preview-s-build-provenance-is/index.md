---
id: "b35bdd5e-5273-4588-b3ab-baad5792404f"
type: "change"
title: "The preview's build provenance is signed by a job that runs no project code"
slug: "the-preview-s-build-provenance-is"
shortTitle: "Preview provenance signed by isolated job"
summary: "Keeps the preview's proof of origin trustworthy: the job that signs it installs and runs no project code, so a compromised dependency cannot sign files the workflow never built."
intent: "Follow-up to the unsigned preview change (d2a623f5), found in a review of its workflow task 1fc05640: the build job held the signing permissions while it installed and ran project code."
touches:
  - "d364ce64-0c5a-4c60-b99c-91094a43d2c1"
priority: "high"
discoveredFrom: {"item":"d2a623f5-9390-45c7-96fa-ffccd3ee40b4"}
---
