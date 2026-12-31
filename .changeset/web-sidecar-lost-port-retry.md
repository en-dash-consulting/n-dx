---
"@n-dx/web": patch
---

An extension page at `/x/<name>/` no longer fails with a 503, or counts a crash, when another program takes the port the hub just picked for its sidecar.

The hub picks a free port before the sidecar binds it. When the sidecar exits before answering because that port was taken (another process holds it, or its log reports `EADDRINUSE` for it), the hub starts it again on a new port within the same request, up to three starts within the existing 20-second limit. Only when the last start also loses its port does the request get a 503 and one crash. Any other early exit is still a crash at once, and a stop during the retry leaves the sidecar stopped. Each retry checks the memory floor and the extension's approval again, so a sidecar disabled meanwhile is not started again.

A sidecar stopped while the hub waits for it to answer is no longer counted as a crash when the 20 seconds run out during that wait.
