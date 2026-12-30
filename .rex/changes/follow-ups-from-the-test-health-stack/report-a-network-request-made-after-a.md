---
id: "cc2f8702-1b4f-47fa-871a-8aa728494602"
type: "task"
title: "Report a network request made after a file's last test"
slug: "report-a-network-request-made-after-a"
description: "Thread: https://github.com/en-dash-consulting/n-dx/pull/1207#discussion_r5024435367. tests/setup-hermetic-env.js reads the fetch log only in afterEach. A request from an afterAll, or from a child that outlives its test, is refused but not reported; in a shared worker the next file's first test is blamed. Read the log in an afterAll too."
acceptanceCriteria:
  - "A CLI started in afterAll that makes a network request fails that file and names the URL"
  - "The next file in a shared worker is not blamed for it"
priority: "low"
source: "review of #1207"
---
