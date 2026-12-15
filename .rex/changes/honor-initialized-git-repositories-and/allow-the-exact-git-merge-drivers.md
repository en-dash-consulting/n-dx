---
id: "57a77175-6fc8-4adb-8c74-a57aec324a69"
type: "task"
title: "Allow the exact Git merge drivers installed by project setup"
slug: "allow-the-exact-git-merge-drivers"
shortTitle: "Recognize initialized Git repositories"
summary: "Allow linked worktree checks after setup while keeping customized commands blocked."
description: "Address #1185 comment 4922691973. Admit the two exact Rex merge driver registrations and narrowly scoped common inert settings."
acceptanceCriteria:
  - "Run real project initialization before confined linked Git checks."
  - "Altered drivers, hooks, includes and credential-bearing configuration remain refused without leaking values."
priority: "high"
tags:
  - "hench"
  - "worktrees"
  - "validation"
source: "ndx-capture"
---
