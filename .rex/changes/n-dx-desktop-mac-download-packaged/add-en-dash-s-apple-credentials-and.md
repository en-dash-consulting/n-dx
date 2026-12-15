---
id: "7eb6ba91-2efc-43d0-9c70-227d1cd62eca"
type: "task"
title: "Add En Dash's Apple credentials and make the first signed Mac build"
slug: "add-en-dash-s-apple-credentials-and"
shortTitle: "First signed Mac build"
summary: "Connects the company's Apple account to the release step and proves that a downloaded app opens without a security warning."
description: "For a person, not an agent: it needs a paid Apple Developer Program membership and someone who may create certificates and repository secrets.\n\nFollow `packages/desktop/RELEASING.md`: create the Developer ID Application certificate and App Store Connect API key, set up the protected `desktop-release` environment with a reviewer, add the secrets, and run the workflow. Then check the result on a Mac, including that an update signed by someone else is refused."
acceptanceCriteria:
  - "The workflow produces a signed, notarized build that opens on a Mac that has never had n-dx with no security override"
  - "An update that is unsigned or signed by someone else is refused by the installed app"
  - "The credentials exist only in the protected environment"
priority: "high"
tags:
  - "desktop"
  - "release"
  - "security"
blockedBy:
  - "8e7a20c8-8843-401a-af76-a40a8efc9051"
  - "39fb8b0e-2b88-4d86-8f0c-953c8f562bf2"
---
