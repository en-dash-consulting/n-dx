---
id: "3a07b40d-8b23-4279-a8df-b0f2b9790cb9"
type: "task"
title: "The hub manages another project's work through a withheld record's saved port"
slug: "the-hub-manages-another-project-s-work"
shortTitle: "Withheld record asks wrong server"
summary: "The hub no longer takes paused work from another project's server just because an old record still names its port."
description: "Review comment 4984589255 on hub.ts workViews(). A record marked pendingReplacement, loaded while the hub has no binary, keeps its saved port even when attach rejected the answer (another project's directory, another pid). workViews() still supplied that port, so the held-run sweep and the hand-over called resume-held, held/take and handover/export on project B and saved B's paused epic under A's id. Fix: ProjectSupervisor.workPort() answers a port for a withheld record only once its server is confirmed (it answered for the record's directory naming the recorded pid, or this hub spawned it). Until then live work reports the project unchecked, and the status gives its own reason."
acceptanceCriteria:
  - "A hub-level test with no binary and a saved port answering for another directory and pid shows the server is asked only /api/status, the hand-over imports no epic run and acknowledges nothing, and live work lists the project as unchecked; it fails on the code before this task"
  - "A confirmed withheld server's runs still count and its paused runs are still handed over"
priority: "critical"
source: "pr-review"
---
