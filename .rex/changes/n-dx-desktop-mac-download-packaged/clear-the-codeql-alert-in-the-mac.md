---
id: "659fd97a-ac1c-4fa7-885d-a58bdb35c2a1"
type: "task"
title: "Clear the CodeQL alert in the Mac entitlements test"
slug: "clear-the-codeql-alert-in-the-mac"
summary: "The security scanner flags how one test strips comments from a settings file. This rewrites that step so the scan passes, and makes the test notice any kind of permission added later."
description: "CodeQL alert 155, `js/incomplete-multi-character-sanitization`, at `packages/desktop/tests/unit/entitlements.test.ts:13`: `xml.replace(/<!--[\\s\\S]*?-->/g, \"\")` can leave `<!--` behind. The input is our own committed `build/entitlements.mac.plist`, so nothing is exploitable, but the check must pass. Do not suppress or dismiss the alert.\n\nChange only that test file:\n\n1. Remove comments without a regex: scan with `indexOf(\"<!--\")` and `indexOf(\"-->\")`, keeping the text between comments, and throw on an unclosed comment. Do not use any regex that matches comment delimiters (`js/bad-tag-filter` flags those too).\n2. `grantedKeys` only sees keys whose value is `<true/>` or `<false/>`, so an entitlement with an array or string value would go unnoticed. List every `<key>` with the tag that follows it, so any added entitlement fails the test.\n3. Add small cases on inline strings: a key inside a comment is ignored, an unclosed comment throws, and an array-valued key is reported.\n\nRun the desktop suite and typecheck. Runs use --skip-test-gate."
acceptanceCriteria:
  - "No regex in the test matches comment delimiters"
  - "The committed plist still must grant only allow-jit"
  - "An added entitlement of any value type fails the test"
  - "The desktop suite and typecheck pass, and only the test file changes"
priority: "high"
tags:
  - "desktop"
  - "security"
  - "testing"
---
