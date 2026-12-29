---
id: "e493a058-300a-4f2d-a60c-d59be33a7015"
type: "task"
title: "Accept a symlinked LICENSE in the README generator"
slug: "accept-a-symlinked-license-in-the"
description: "findLicenseFile (packages/core/readme-generator.js:267) now uses Dirent.isFile(), which is false for symlinks, so a package with LICENSE -> ../../LICENSE loses the link and, with no license field, the section disappears. Only reachable under --readme."
acceptanceCriteria:
  - "A LICENSE symlink that resolves to a file is linked"
  - "A test covers it"
priority: "low"
source: "ndx-adversarial-review"
---
