---
id: "9c59561c-f897-47a9-897e-ec244ec50746"
type: "change"
title: "ndx start --here names the port its server really bound, and stays near the requested port when the first fallback is lost"
slug: "ndx-start-here-names-the-port-its"
shortTitle: "Name the port the server really bound"
summary: "When another project already uses a port, the message about where the new dashboard starts can name a port it did not get. This makes the message always right and keeps the new port close to the one asked for."
intent: "`Tests (macOS)` failed on main (CI run 53060180045, job 164303011109, commit 5e54f4a46) in tests/e2e/cli-start-two-projects.test.js, \"names the peer and the fallback port on stdout\". The CLI printed \"... is already on :49428; starting this one on :49429\", but the server bound 49488.\n\nCAUSE (reproduced). claimHerePort in packages/core/web.js picks a relocation port by probing it, prints it, and hands it to the detached server. Another process can take that port before the server binds it: macOS hands out ephemeral ports in sequence, so P+1 is the next one given to anybody. The server then retries for about 3s and falls back. findAvailablePort in packages/web/src/server/port.ts answers a lost port outside 3117-3200 with a random ephemeral port, so the relocation can also leave the requested port's neighbourhood. That breaks the sibling test \"starts the second project near the requested port\" whenever the jump is over 83 (CI's was 60).\n\nTo force it: start project A normally on port P; start project B on P with NODE_OPTIONS=--import=<file URL of a preload>. In the server process only (process.argv[2] === \"serve\"), the preload listens on the --port value on 127.0.0.1 (top-level await, then unref) before the server's own check runs. Before this fix, stdout names the lost port while the URL names another.\n\nFIX 1, packages/core/web.js. With --background, print the \"<occupant>; starting this one on :N\" line once the bound port is known, so N is always the bound port and the line appears once. When the server fails to start, or its port file never appears, still say why the port was moved. A foreground start keeps printing it before the server runs: that server prints its own \"Port N is in use - using port M instead.\" The stderr warning \"requested port N was taken\" must not call a port n-dx chose itself \"requested\"; keep the current wording when N is the port the user asked for.\n\nFIX 2, packages/web/src/server/port.ts. When the preferred port is outside the fallback range and is taken, try the ports just above it first (the same width as 3117-3200, never past 65535), then an ephemeral port as today. Port 0, EACCES and a preferred port inside the range behave as today. Correct comments that describe the old fallback.\n\nTESTS. Add a forced-loss e2e case beside the existing ones in tests/e2e/cli-start-two-projects.test.js with its own directories, its own cleanup through startedPids, and the preload as a small helper file that records the port it took, so the test proves the loss happened. Add cases to packages/web/tests/integration/server/port.test.ts. Leave every existing test, assertion and timeout as it is: no skips, no weaker checks, no raised timeouts.\n\nCHANGESETS. Two new patch changesets, one for @n-dx/core and one for @n-dx/web, following .claude/skills/ndx-release-notes/SKILL.md. Edit no existing changeset."
acceptanceCriteria:
  - "A new e2e case forces the chosen fallback port to be taken before the server binds it, proves it was taken, and fails on the code before this fix"
  - "In that case stdout names the peer and, exactly once, the port the server really bound, and no stdout line names the lost port as the one it starts on"
  - "The stderr warning does not call a port n-dx chose itself the requested port, and is unchanged when the user's own port was lost"
  - "A background start that moved and then fails, or never writes its port file, still says why it moved"
  - "A foreground start's output is unchanged"
  - "When a preferred port outside 3117-3200 is taken, findAvailablePort returns a free port within the 83 above it, never past 65535, and an ephemeral port only when none of those is free; integration tests cover the nearby and ephemeral cases"
  - "Every existing test, assertion and timeout in the touched test files is unchanged"
  - "One patch changeset for @n-dx/core and one for @n-dx/web describe the visible effect and pass the changeset policy test"
touches:
  - "5ec16345-5c46-4197-9fa3-bcb50d58ce19"
priority: "medium"
tags:
  - "core"
  - "web"
  - "macos"
  - "tests"
source: "ndx-capture"
---
