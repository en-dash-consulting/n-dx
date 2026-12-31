---
id: "4eb80377-ead5-47a5-b24b-0ccd99146cc4"
type: "change"
title: "Report why a command was first stopped, not what happened during the stop"
slug: "report-why-a-command-was-first-stopped"
shortTitle: "Keep the first reason for a stop"
summary: "When a command is stopped for writing too much, a cancel arriving a moment later replaces that reason, and the warning that its output was cut short is lost. The first reason will now be the one reported."
intent: "Second review of PR 1268 (2026-12-31), reproduced on f80cfa074: with maxBuffer 4 and an abort sent from onData, exec reports a SIGTERM with no code instead of ERR_CHILD_PROCESS_STDIO_MAXBUFFER. Hench's test gate then says the suite was killed from outside, and never says that the end of its output is missing."
acceptanceCriteria:
  - "A command stopped for too much output reports that reason even when a timeout or cancel arrives before the stop has finished"
  - "Hench's test gate still warns that the output was cut short in that case"
touches:
  - "4d39b5b0-fd9d-45ad-a510-30551d185556"
priority: "high"
discoveredFrom: {"item":"5d3d9222-e6ae-4c5e-92cd-da29717fbb77"}
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
