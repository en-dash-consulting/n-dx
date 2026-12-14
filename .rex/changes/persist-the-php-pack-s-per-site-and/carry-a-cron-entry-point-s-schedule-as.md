---
id: "8d49a2a6-38c9-439e-85fb-536f6988090b"
type: "task"
title: "Carry a cron entry point's schedule as a structured field"
slug: "carry-a-cron-entry-point-s-schedule-as"
summary: "Save when each scheduled script runs as data, not buried in a sentence."
description: "php-entry-points.ts adds cron entry points with `schedule: job.schedule` (from php-cron.ts), but in the written analysis the schedule only appears inside a classifications.json evidence `detail` string. Add an optional structured field (for example `schedule` on the entry-point evidence, or on the file's entrypoint classification) to the schema in packages/sourcevision/src/schema/v1.ts, written as the crontab spells it, plus the crontab file and line it came from. CLI entry points get no schedule. Keep the detail text as it is.\n\n**Operator note (re-run 2026-11-30).** An earlier run implemented this task on a base from before main merged the PHP review fixes: commit cdd200b2f (git show cdd200b2f; local branch backup/php-pack-site-facts-pre-digest). Main has since reworked the PHP pack, notably packages/lang-php/src/php-dynamic-code.ts, which now digests each file's captures as it is parsed (digestDynamicCode, DynamicCodeDigest, MAX_DYNAMIC_CAPTURES) so captures do not outlive the file. Re-implement the task on the current code: reuse that commit's design, schema and tests where they still fit, but build on main's structures and keep its per-file capture release, skip limits and other review fixes; never revert main's code to the old shape. Add a patch changeset."
acceptanceCriteria:
  - "A fixture with a crontab line `*/5 * * * * php /app/bin/sync.php` gives bin/sync.php an entrypoint classification whose structured schedule is `*/5 * * * *` with the crontab path and line"
  - "A PHP CLI script with no crontab line has no schedule"
  - "The evidence detail text is unchanged"
  - "Schema and validator accept the field and older files without it"
priority: "low"
tags:
  - "lang-php"
  - "sourcevision"
source: "ndx-capture"
---
