---
id: "080b5a48-b7d0-43f1-8f36-186c12fd720a"
type: "change"
title: "Desktop checkout tests pass on Windows"
slug: "desktop-checkout-tests-pass-on-windows"
summary: "Three desktop tests fail on the project's Windows checks because they compare a folder's short and long names. The app is unaffected; this makes the tests reliable."
intent: "The desktop suite now runs on Windows in CI, and three `locateCheckout` tests fail there (run 49470284316 on en-dash-consulting/n-dx#1197): the runner's temp folder is `RUNNER~1` in short form and `runneradmin` in long form."
touches:
  - "d364ce64-0c5a-4c60-b99c-91094a43d2c1"
priority: "high"
discoveredFrom: {"item":"d802fb97-0e76-4a1d-ac1f-aa0338a860dd"}
tags:
  - "desktop"
  - "ci"
  - "testing"
---
