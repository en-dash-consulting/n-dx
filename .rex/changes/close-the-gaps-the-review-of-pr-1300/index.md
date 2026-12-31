---
id: "cd6de193-5960-4a46-a3cc-07a9b33f73c0"
type: "change"
title: "Close the gaps the review of PR #1300 found in the sidecar start check"
slug: "close-the-gaps-the-review-of-pr-1300"
shortTitle: "Sidecar start check: review fixes"
summary: "The hub checks that an answer really comes from the extension it started. A review found that a half-working program on the same port can still pass, and that checking goes on after the extension is stopped. This closes both gaps and tells extension authors exactly how to refuse a request."
intent: "Four review comments on PR #1300 (branch feat/kind-jemison-6d6630), each reproduced on 4e2ad73aa. Follow-up to 15ce17df-7d55-4561-9263-bbfa86d83471.\n\n1. Alternating server (must fix, packages/web/src/hub/sidecars.ts poll()). Any status but 200 counts as a refusal of the wrong secret, so a server that alternates 503 and 200 passes all three probes, is marked running and receives the real secret.\nDecision (user, 2026-12-31): only 401 or 403 is an explicit rejection, on both wrong-secret probes. 200 to a wrong secret stays \"unproven\". Any other status, or no answer, proves nothing: the real secret is not sent in that poll (first probe), the launch is not healthy (last probe), and polling goes on until the deadline. If the start times out, no 200 to a wrong secret was seen, and a wrong-secret probe got another status, the 503 names that status and says a sidecar must answer 401 or 403 to a wrong secret. A 200 seen during the launch keeps its existing message. No answer at all keeps \"did not answer <health> within Ns\". Leave redirect handling as it is.\n\n2. Probing after the launch ends (poll()/probe()/letGo()). A stop or an exit during a held probe still sends the real secret in a new request, and the waiting request answers up to two probe timeouts later (2.0 s measured). Cancel the poll when the launch ends: one AbortController per launch, aborted when its handle is let go, combined with each probe's timeout signal. No request is sent after that, and the caller answers at once. A stop still counts no crash; an exit is still judged as today (lost port retried, otherwise one crash).\n\n3. Authors' guidance. A sidecar that rejects by closing the connection started before PR #1300 and now times out. Say in docs/extensions/hub-api.md (Lazy start and the secret bullet), docs/extensions/environment.md and docs/architecture/extensions.md that health must answer a wrong or missing secret with HTTP 401 or 403, and that closing the connection or any other status is not accepted, so the sidecar never starts. Edit the existing changeset .changeset/web-sidecar-wrong-secret-probe.md to say the same in its \"Action needed\" note and to match the new rule; do not add a second changeset. Read .claude/skills/ndx-release-notes/SKILL.md first. Correct the module and method comments in sidecars.ts too.\n\n4. Wildcard tests (packages/web/tests/integration/hub-sidecars.test.ts). The 0.0.0.0 and :: cases pass even when the fixture binds 127.0.0.1 (reproduced by hard-coding it). Have the fixture report the host it asked for, and either the real listening address (server.address()) or the bind error's code and address (from the error object, not from the environment). Assert that the requested host is the case's host, then either: it is listening on that address and the start ended in the wrong-secret timeout; or its bind failed with EADDRINUSE on that address and the sidecar exited. Any other error fails the test.\n\nNew tests wait on observed events, not sleeps. Existing assertions stay; fixture log lines may change only if every reader is updated. Never skip, weaken or delete a test, and never raise a timeout."
acceptanceCriteria:
  - "A test holds the port with a server alternating 503 and 200 while the sidecar is alive past the settle time, and shows it is never marked running and never receives the real secret; it fails without the fix"
  - "A test shows that a server answering the wrong secret with another status, such as 404, never receives the real secret, and that the 503 names the status and says to answer 401 or 403"
  - "A test shows that sidecars rejecting with 401 and with 403 both start"
  - "A test holds the first probe, stops the sidecar, then releases a 403, and shows no second request, no crash, and an answer given before the release; it fails without the fix"
  - "A test shows that a sidecar exiting during a held probe causes no further request to that port"
  - "The 0.0.0.0 and :: cases fail when the fixture binds 127.0.0.1 instead, and when its bind fails with anything but EADDRINUSE"
  - "docs/extensions/hub-api.md, docs/extensions/environment.md, docs/architecture/extensions.md and the existing changeset say that health must answer a wrong secret with 401 or 403 and that closing the connection is not accepted"
  - "The existing tests pass with no assertion weakened, no skip and no raised timeout"
touches:
  - "3a95f9ce-cc60-4ca1-a2f9-89cdbfc7f14d"
priority: "high"
discoveredFrom: {"item":"15ce17df-7d55-4561-9263-bbfa86d83471"}
tags:
  - "extensions"
  - "hub"
  - "sidecar"
  - "review"
source: "ndx-capture"
---
