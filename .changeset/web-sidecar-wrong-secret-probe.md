---
"@n-dx/web": patch
---

An extension page at `/x/<name>/` is no longer served by another program that took the extension's port while its sidecar was slow to start.

Action needed: extension authors only. Answer HTTP 401 or 403 on every route, `health` included, when the `X-Ndx-Sidecar-Secret` header is missing or is not `NDX_SIDECAR_SECRET`. A sidecar whose `health` path closes the connection instead, or answers a wrong secret with any other status, 200 included, no longer starts.

Each health poll first sends a wrong secret, and the real one only when the wrong one was answered with 401 or 403. A program giving any other answer never gets the launch secret, and one answering both secrets alike is never taken for the sidecar, including where the system lets both share the port. When the 20-second start limit ends after another status, the request gets a 503 that names it, and one crash is counted. A stop or an exit ends the polling: nothing more is sent to the port. This catches a port taken by accident, not a local program written to imitate a sidecar.
