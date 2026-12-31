---
id: "59789f89-491c-42d2-8cdb-32f62987b64c"
type: "task"
title: "Count script tags in any letter case"
slug: "count-script-tags-in-any-letter-case"
summary: "The test that guards the sign-in page against injected scripts now also catches upper-case tags. That makes the test stricter and clears the security scan's alert."
description: "tests/unit/web-hub-mode.test.js, test \"puts no part of the URL in the script unescaped\" ends with `expect(html.match(/<script>/g)).toHaveLength(1)`. CodeQL alert 106 (js/bad-tag-filter) flags the pattern because it misses `<SCRIPT>`, and it would also miss `<script src=...>`.\n\nCount without an HTML-tag regular expression: lower-case the page and count occurrences of the plain strings \"<script\" and \"</script\" (for example with split), expecting exactly one of each. Run the check on two URLs, the current payload and one with upper-case tags (`</SCRIPT><SCRIPT>alert(1)</SCRIPT>`).\n\nTest-only: landingRedirectHtml in packages/core/web.js already escapes every `<`; do not change it. No changeset. Prove the test can fail: with the escaping of `<` in the script string temporarily removed, both URLs must fail it; restore the file afterwards."
acceptanceCriteria:
  - "No regular expression in tests/unit/web-hub-mode.test.js matches an HTML script tag"
  - "The test covers a lower-case and an upper-case script payload and expects one opening and one closing tag"
  - "packages/core/web.js is unchanged"
priority: "high"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
