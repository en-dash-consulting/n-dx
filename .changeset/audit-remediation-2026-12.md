---
"@n-dx/rex": patch
"@n-dx/sourcevision": patch
"@n-dx/web": patch
---

Internal: clears the 18 `pnpm audit` advisories in `@modelcontextprotocol/sdk`'s dependencies by raising the repository's pnpm overrides; no behavior change.

Floors: cross-spawn 7.1.1 (Windows command and argument injection), body-parser 2.4.0 (DoS), hono 4.13.16, fast-uri 3.1.9, qs 6.16.1, ip-address 10.7.4, and `@hono/node-server` 2.1.6. The 2.x line of `@hono/node-server` is the only one with the `serveStatic` double-decoding fix (GHSA-rmxm-3fg6-px4f), and 2.1.6 also fixes two advisories that affect only earlier 2.x releases; the SDK's declared range (`^1.19.9 || ^2.0.5`) allows it, the SDK only calls `getRequestListener`, whose signature is unchanged in 2.x, and 2.x's Node >=20 requirement sits inside n-dx's Node >=22. The overrides apply to this repository's lockfile only; the published packages' dependency ranges are unchanged.
