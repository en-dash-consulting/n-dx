---
"@n-dx/web": patch
---

An extension page at `/x/<name>/` is no longer served by another program that took the extension's port while its sidecar was slow to start.

Action needed: extension authors only. A sidecar that answers its `health` path with 200 whatever the secret no longer starts. Reject a request whose `X-Ndx-Sidecar-Secret` header is not `NDX_SIDECAR_SECRET` on every route, `health` included, as the extension contract already requires.

Each health poll first sends a wrong secret, and the real one only when the wrong one was not answered with 200. A program that answers every request with 200 therefore never receives the launch secret and is never taken for the sidecar, including where the system lets both share the port. When the 20-second start limit ends after such an answer, the request gets a 503 that says so, and one crash is counted. This catches a port taken by accident, not a local program written to imitate a sidecar.
