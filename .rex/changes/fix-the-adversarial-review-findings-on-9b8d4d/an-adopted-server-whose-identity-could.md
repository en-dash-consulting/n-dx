---
id: "2f84db7f-ddfd-4464-adc2-75245486ef77"
type: "task"
title: "An adopted server whose identity could not be read at attach is forgotten while it keeps running, and a duplicate is spawned"
slug: "an-adopted-server-whose-identity-could"
shortTitle: "Unidentified adopted server is orphaned"
description: "Verdict: should-fix. Severity high on the path where the identity read fails; introduced by #1223 (before it, this path sent SIGTERM).\n\nTrigger: attach() reads the adopted pid's identity once. If that read returns null (PowerShell over its 5 s timeout on a loaded Windows host, powershell.exe blocked by policy, lsof missing or ps refused under Seatbelt on macOS), it is never read again. stillAdopted() then returns false for every stop, so stopNow() clears record.pid and record.port, sets the state to stopped and deletes the port file without signalling. Reviewer repro: stub readProcessIdentity to return null on the first call only, adopt a healthy stand-in reporting server.pid, call close({stopChildren:true}); the stand-in stays alive and record.pid is null.\n\nReachability: hub shutdown (closeSelf, SIGINT) saves pid:null so the next hub spawns a second server for the same repository; removeProject leaves a server with no registry entry; the stale-binary heal (attach adopt:false) leaves the old binary serving; a failed health check orphans the hung server and spawns another. The dashboard shows stopped. Not covered by any test.\n\nEvidence: packages/web/src/hub/children.ts attach (identity read), stillAdopted, stopNow.\n\nFix: (a, recommended) on a healthy tick where adopted.identity is null and /api/status reports server.pid === adopted.pid, read the identity again and store it; retry once at attach. About ten lines and a test; the live status naming the pid is the proof attach already relies on. (b) alongside: when a pid is unidentified but alive, keep pid and port, set lastError to say it is still running and not ours to signal, and skip the respawn, so the hub neither reports stopped nor spawns a duplicate."
acceptanceCriteria:
  - "An adopted server whose first identity read failed is identified on a later healthy check and is stopped by close({stopChildren:true})"
  - "While an adopted pid is still unidentified and alive, a stop keeps its pid and port on the record, reports that it is still running, and spawns no second server"
  - "A test stubs the identity reader to fail once at attach and covers both behaviours"
priority: "high"
tags:
  - "ndx-adversarial-review"
  - "severity:high"
source: "ndx-adversarial-review"
---
