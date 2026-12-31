---
id: "15ce17df-7d55-4561-9263-bbfa86d83471"
type: "change"
title: "Never mark a sidecar running when another server answers health on its port"
slug: "never-mark-a-sidecar-running-when"
shortTitle: "Sidecar start: prove the answer is ours"
summary: "When an extension starts slowly and another program has taken its port, the hub can mistake that program for the extension and send it the extension's traffic. The hub will check that the answer really comes from the extension it started."
intent: "Failure: in packages/web/tests/integration/hub-sidecars.test.ts, \"never marks running a sidecar that loses its port to a server that answers health first\" fails when each sidecar process is delayed 1.2 s before it runs: ensure() answers ok on the other server's port. Reproduced on PR #1271's code (cc476c188), merged as 6069b7af2. A slow CI runner can hit it.\n\nCause: SidecarManager.launch() (packages/web/src/hub/sidecars.ts) takes any 200 from the health path as its own sidecar if the child is still alive after SIDECAR_SETTLE_MS (250 ms). No wait is long enough: on macOS a sidecar bound to 0.0.0.0 or :: shares the port with a server on 127.0.0.1, never exits, and is marked running (reproduced). The probe also sends the real launch secret, so the other server receives it.\n\nDecision (user, 2026-12-30): use the existing contract rule that a sidecar rejects an incorrect X-Ndx-Sidecar-Secret on every route, health included. No contract change. Rejected: a proof header (every extension must update) and checking which process owns the port (separate code per OS, and wrong for shared ports).\n\nFix in launch():\n1. Each health poll sends a decoy first: a random value of the same shape as the secret, made once per launch. A 200 to it means the answer is not from our sidecar; the real secret is not sent in that poll. A connection error or timeout means not up yet.\n2. Only when the decoy gets an HTTP answer other than 200, send the real secret. On 200, send the decoy once more, so a server that was only warming up is caught. The sidecar is healthy only when that last decoy gets an HTTP answer other than 200.\n3. After a 200 to a decoy, keep polling until the child exits or the shared start timeout ends. If the child exits, answer as today (\"exited with code N right after a 200 from <health>\", one crash, no retry on another port), so the existing test passes unedited. If the time runs out, answer 503 with one crash and an error saying that something on the port answered 200 to a wrong X-Ndx-Sidecar-Secret: either another server holds the port or the sidecar does not check the secret on its health path.\n4. Keep the settle and the lost-port retry as they are. Correct the SIDECAR_SETTLE_MS comment and the module comment, which say a slow bin is not caught.\n\nKnown limit, to state in the docs: this catches a server that took the port by accident, not a local program written to imitate the pattern.\n\nDocs: the \"Lazy start\" bullet and the secret text in docs/architecture/extensions.md, the \"Lazy start\" bullet and secret text in docs/extensions/hub-api.md, and the NDX_SIDECAR_SECRET text in docs/extensions/environment.md. Say that health is also probed with a wrong secret and must not answer 200 to it. Add a patch changeset for @n-dx/web only; read .claude/skills/ndx-release-notes/SKILL.md first. Never skip, weaken or delete a test, and never raise a timeout. Tests wait on observed events (probes received, files, exits), not on sleeps."
acceptanceCriteria:
  - "A test holds the sidecar's port with a server that answers every request 200, keeps the sidecar from binding until that server has had several health probes over longer than the settle time, and shows ensure() is not ok and the sidecar was never marked running; it fails without the fix"
  - "The same test shows the other server never received the launch secret"
  - "A test shows a sidecar bound to all interfaces while another server holds 127.0.0.1 on its port is never marked running, on macOS, Linux and Windows alike"
  - "A test shows a server that refuses the first probe and answers 200 to every later one is never taken for the sidecar"
  - "A test shows a sidecar that answers health 200 to a wrong secret gets a 503 whose error says so, records one crash and leaves no process running"
  - "The existing test \"never marks running a sidecar that loses its port to a server that answers health first\" is unedited and also passes with each sidecar process delayed by 1.2 s"
  - "docs/architecture/extensions.md, docs/extensions/hub-api.md and docs/extensions/environment.md describe the wrong-secret probe, and one patch changeset for @n-dx/web exists"
touches:
  - "3a95f9ce-cc60-4ca1-a2f9-89cdbfc7f14d"
priority: "high"
tags:
  - "extensions"
  - "hub"
  - "sidecar"
  - "flaky-test"
source: "ndx-capture"
---
