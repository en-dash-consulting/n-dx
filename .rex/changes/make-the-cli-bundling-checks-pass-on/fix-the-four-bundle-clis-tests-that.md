---
id: "a02ebca6-aaca-43fb-b840-d67dad5d386d"
type: "task"
title: "Fix the four bundle-clis tests that fail on Windows"
slug: "fix-the-four-bundle-clis-tests-that"
summary: "Four checks on the new release step fail on Windows. Three are mistakes in the checks themselves and one is a stray character in an error message; all four are corrected."
description: "CI run 53201753440, job \"Tests (Windows, root+llm-client)\". Each cause was confirmed against the job log and the code.\n\n1. **\"still imports @n-dx/rex and @n-dx/hench as libraries\"**. The inline script is joined with a line break and passed to `spawnSyncCli` with `-e`. On Windows that helper refuses an argument with a line break, because cmd.exe reads only up to the first one. Write the script to an `.mjs` file in `dirname(modules)` (so the two packages still resolve from the install) and run that file.\n2. **\"stamps a release with rex release stamp as the unbundled CLI does\"**. The same refusal, for the commit message in `landedChangeRepo`. Pass the subject and the trailer as two `-m` arguments; git then writes the identical message, with the trailer as its own paragraph.\n3. **\"is a release workflow step after the build and before publishing\"**. Windows checks out `release.yml` with CRLF, so `indexOf(\"\\n  release:\\n\")` returns -1 and the slice is empty. Replace `\\r\\n` with `\\n` after reading. Also assert that both job markers were found, so a renamed job fails with a clear message instead of a wrong slice.\n4. **\"restores the other package when one cannot be restored, and reports both errors\"**. `smokeTest` in `scripts/bundle-clis.mjs` splits stderr on `\\n`, so on Windows the detail keeps a trailing `\\r` (\"Error: boom\\r\"). Split on `/\\r?\\n/`. This one is fixed in the script; leave the test's expectation as it is.\n\nTests 1 and 2 stopped early on Windows, so read the rest of both for anything else that would fail there: path separators, quoting through cmd.exe, CRLF in the fixture files, and paths in compared output. Fix what you find.\n\nNo test may be skipped on Windows, removed or loosened. Do not add a platform branch where one form works everywhere. Do not weaken the launcher's line-break check.\n\nChange only `scripts/bundle-clis.mjs` and `tests/integration/bundle-clis.test.js`. No changeset: the script is not published and the released packages do not change."
acceptanceCriteria:
  - "No argument passed to spawnSyncCli or execFileSyncCli in the test file contains a line break"
  - "The library-import test runs its script from a file inside the temporary install and compares the same exports as before"
  - "The commit made by landedChangeRepo has the same message and a parseable N-DX-Item trailer"
  - "The release workflow test gives the same result for LF and CRLF copies of release.yml, and fails clearly when a job marker is missing"
  - "smokeTest reports an error line without a trailing carriage return when stderr uses CRLF, covered by a test that fails on the previous code on macOS too"
  - "No test is skipped, removed or loosened, and every test in the file passes on macOS"
priority: "high"
tags:
  - "windows"
  - "review-fix"
source: "ndx-capture"
---
