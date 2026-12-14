---
id: "87371cb7-d7fd-4f92-9501-2a64e7fad95a"
type: "change"
title: "Area scans offer proposals the Add endpoint rejects"
slug: "area-scans-offer-proposals-the-add"
summary: "Scan-generated titles and summaries can exceed the limits on the Add endpoint, making a reviewed batch impossible to confirm. Both scan modes should produce areas that can be saved."
intent: "Must fix. The default dashboard workflow forwards proposals verbatim and rejects the whole batch when a title exceeds 120 characters or a summary exceeds 2000. Normalize proposals to the shared limits before duplicate checks. Handle collisions created by shortening."
acceptanceCriteria:
  - "Both dashboard scan modes use proposals that fit the Add endpoint."
  - "A regression test confirms an oversized source description can be reviewed and saved alongside another area."
  - "Shortened titles are deduplicated before proposals are displayed."
touches:
  - "3f1ff1cf-7238-4bad-88ca-e1caf9360890"
priority: "medium"
discoveredFrom: {"item":"8fd69c84-eb33-4288-915c-07e679bd918d"}
tags:
  - "ndx-adversarial-review"
  - "severity:medium"
source: "ndx-adversarial-review"
---
