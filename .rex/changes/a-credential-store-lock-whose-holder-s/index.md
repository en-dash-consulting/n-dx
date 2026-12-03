---
id: "9e686849-8294-4651-b152-e418da2737a6"
type: "change"
title: "A credential store lock whose holder's PID was reused locks writers out until the lock timeout"
slug: "a-credential-store-lock-whose-holder-s"
summary: "If the program holding the saved-credentials lock dies and Windows (or any OS) hands its process number to an unrelated program, n-dx keeps treating the lock as held, so saving or reading a credential waits until it times out."
intent: "Raised in the review of #1124 (credential store takeover tests). The credential store lock records only the holder's PID. When the holder exits without releasing (crash, kill) and the PID is reused by an unrelated process, the lock reads as held by a live process, so every writer waits out the lock timeout instead of taking the stale lock over. Windows recycles PIDs quickly, which made the test flake that #1124 fixed (the tests now use a PID no process can hold); the production hazard remains. Fix: record the holder's process start time (or another identity a reused PID cannot fake) in the lock and treat a mismatch as stale. Constraints: older writers must still read the lock format; Windows has no cheap start-time read (needs a PowerShell or wmic spawn, ideally once per wait, not per poll); Linux can read /proc, macOS needs ps."
acceptanceCriteria:
  - "A lock whose recorded holder PID now belongs to a different process (start time differs) is taken over without waiting out the timeout"
  - "Locks written by older versions (PID only) are still read and handled as today"
  - "The Windows identity check runs at most once per lock wait, and a test covers a reused PID on each platform it can run on"
touches:
  - "2c0a3e60-2840-4695-8aee-fb720b6f9a1e"
source: "ndx-capture"
---
