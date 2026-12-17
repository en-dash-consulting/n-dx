---
id: "82b839be-15a3-4a8e-baf2-081310dfe42f"
type: "task"
title: "Record files whose sites were skipped over the capture limit"
slug: "record-files-whose-sites-were-skipped"
description: "A file skipped over MAX_DYNAMIC_CAPTURES loses all its sites, including include sites the resolver did notice, and sites.json does not say the file was skipped."
acceptanceCriteria:
  - "sites.json names each file whose sites were skipped and why"
  - "A test covers a file over MAX_DYNAMIC_CAPTURES"
priority: "low"
source: "ndx-adversarial-review"
---
