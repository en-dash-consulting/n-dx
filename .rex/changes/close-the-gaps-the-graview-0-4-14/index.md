---
id: "cfcfc84a-ecf5-49f6-a77d-53a38c0e2eac"
type: "change"
title: "Close the gaps the Graview 0.4.14 upgrade left in the lockfile check, the browser check and the value-flag list"
slug: "close-the-gaps-the-graview-0-4-14"
shortTitle: "Fix three gaps in the Graview upgrade"
summary: "Finishes the Graview upgrade: the supply-chain check no longer misses a blanket exemption written without indentation, and the browser check reports a crashed page at once instead of waiting on it."
intent: "Testing the upgrade's commit outside the sandbox found three gaps.\n\n1. scripts/check-lockfile-integrity.mjs, checkWorkspace: YAML lets a block list sit at its key's own indent, so `minimumReleaseAgeExclude:` followed by an unindented `- '*'` is valid, and pnpm 10.33.0 reads it as an exemption for every package (`pnpm config get minimum-release-age-exclude --json` prints [\"*\"]). The reader stops at any line that starts at column 0, reads no names and passes. An unindented list item under the key has to be read like an indented one, or fail closed.\n\n2. packages/graview-face/scripts/browser-check.mjs: with the old react-router-dom imports put back, all 25 pages and the four rail checks fail as they should, but the run takes about five minutes. The face still sets window.__graviewReady on a page that threw, so each page then waits the full 10 seconds for a heading that cannot come. The CI job has a 10-minute limit. Stop waiting on a page once it has thrown; a page that draws no heading without throwing still fails.\n\n3. packages/graview/src/cli/index.ts: the comment over VALUE_FLAGS says it holds the value flags of graview 0.4.14's check, describe, serve and mcp, but the list lacks some. `graview <command> --help` names --system (check); --defer-long-text, --manifest, --site, --view and --out (serve); --call, --plan, --template and --undo (mcp). A missing one makes parseArgs take the flag's value for the project directory. Read the list from the 0.4.14 help or source rather than from this note.\n\nOnly these three are in scope. The existing changesets cover them unless one says something that stops being true. Chromium does not start in the sandbox; the browser check is run outside it afterwards. The dependencies are already installed; no install is needed."
acceptanceCriteria:
  - "scripts/check-lockfile-integrity.mjs refuses a pnpm-workspace.yaml whose minimumReleaseAgeExclude list is not indented and exempts '*' or another package, with a test for the refused case and one for an unindented list of allowed names"
  - "The browser check stops waiting on a page as soon as it throws, and still fails a page that throws and a page that draws no heading"
  - "VALUE_FLAGS in packages/graview/src/cli/index.ts holds every flag that takes a value in graview 0.4.14's check, describe, serve and mcp, with a test that such a flag's value is not taken for the project directory"
touches:
  - "1fadb108-b5a8-405c-8699-bdba069663fc"
priority: "high"
discoveredFrom: {"item":"f3a47640-eaf0-4247-ad61-09ccb583feaa"}
source: "conversation"
---
