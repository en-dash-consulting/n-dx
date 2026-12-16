---
id: "e68869fa-0338-40ce-85d7-19de1e4c1bfa"
type: "change"
title: "A fresh ndx init reports its own generated config as NOT TRUSTED"
slug: "a-fresh-ndx-init-reports-its-own"
shortTitle: "Fresh init flags its own config as untrusted"
summary: "Every new project starts with an \"untrusted\" warning about a file n-dx itself just wrote, which teaches people to click through the warning."
intent: "`ndx init --provider=claude --git .` in an empty folder ends with \"Repository execution config: NOT TRUSTED … Ships assistant hooks or policy an assistant runs from the checkout: .codex/config.toml\", and the dashboard shows the untrusted strip. With --claude-only the same init reports \"matches the defaults (nothing to trust)\", so the finding comes from the Codex config init itself generated. Files init writes with their default content should not be findings; a widened one must still be."
acceptanceCriteria:
  - "After ndx init with Codex surfaces, ndx trust status does not flag files init generated with their default content"
  - "A .codex/config.toml widened beyond what init writes is still flagged"
  - "A test covers both cases"
touches:
  - "1bb0333a-d834-4e68-81d6-d728c2f8fcef"
priority: "medium"
tags:
  - "demo-walkthrough"
  - "bug"
source: "ndx-capture"
---
