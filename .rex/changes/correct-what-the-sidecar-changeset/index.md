---
id: "9d37305e-c9fe-4761-a0f1-72800601c5c2"
type: "change"
title: "Correct what the sidecar changeset promises about the launch secret"
slug: "correct-what-the-sidecar-changeset"
shortTitle: "Sidecar release note: correct the secret claim"
summary: "The release note says another program on the port can never receive an extension's launch secret, which is not true in one case. The note will say exactly when that is prevented, so readers are not misled."
intent: ".changeset/web-sidecar-wrong-secret-probe.md says: \"A program that answers without looking at the secret therefore never receives the launch secret and is never taken for the sidecar\". The first half is wrong for a program that answers 401 or 403 to every request, for example one behind its own sign-in: the hub reads that as a rejection and then sends the real secret. It is still never taken for the sidecar, because it does not answer 200 to the real secret.\n\nChange only that sentence, in that one file, so it claims no more than the code does: a program that answers a wrong secret with anything but 401 or 403 never receives the launch secret, and one that answers a wrong and the real secret alike is never taken for the sidecar. Keep \"including where the system lets both share the port\". Plain words, same length or shorter. Read .claude/skills/ndx-release-notes/SKILL.md first. No code, test or docs change, and no second changeset."
acceptanceCriteria:
  - "The changeset does not say that a program answering 401 or 403 to everything never receives the launch secret"
  - "Only .changeset/web-sidecar-wrong-secret-probe.md changes, besides the PRD, and changeset status passes"
touches:
  - "3a95f9ce-cc60-4ca1-a2f9-89cdbfc7f14d"
priority: "medium"
discoveredFrom: {"item":"cd6de193-5960-4a46-a3cc-07a9b33f73c0"}
tags:
  - "hub"
  - "sidecar"
  - "changeset"
source: "ndx-capture"
---
