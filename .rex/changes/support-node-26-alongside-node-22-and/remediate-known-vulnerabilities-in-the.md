---
id: "5caa774a-2e1a-465b-a290-4a280e91bc9e"
type: "task"
title: "Remediate known vulnerabilities in the dependency tree"
slug: "remediate-known-vulnerabilities-in-the"
description: "pnpm audit on 2026-12-14 (after the minor and patch bumps) reports 18 advisories: 1 critical, 3 high, 11 moderate, 3 low. All reach n-dx through @modelcontextprotocol/sdk's runtime dependencies, used by the rex, sourcevision and hench MCP servers: cross-spawn 7.0.6 (critical and high, Windows command and argument injection; fixed in 7.1.1), body-parser 2.3.0 (high, DoS; 2.4.0), hono 4.13.8 (7 advisories; 4.13.16), @hono/node-server 1.19.17 (1.19.18 fixes one; GHSA-rmxm-3fg6-px4f is fixed only in 2.1.3, which the SDK's range ^1.19.9 || ^2.0.5 allows), fast-uri 3.1.8 (4 advisories; 3.1.9), qs 6.16.0 (6.16.1), ip-address 10.7.2 (10.7.4). The repo remediates transitive advisories with floors in package.json's pnpm.overrides (several entries for these packages already exist, at floors now too low). Raise those floors or add entries, respecting pnpm-workspace.yaml's minimumReleaseAge, and decide @hono/node-server 2.x on its merits (compatibility with the SDK version in use), naming the reason either way. Major upgrades of direct dependencies stay out of scope."
acceptanceCriteria:
  - "pnpm audit reports no advisories, or each remaining one is named with the reason it stays"
  - "Fixes use version floors (pnpm.overrides or direct ranges) within each dependent's declared range; no major upgrade of a direct dependency"
  - "pnpm-lock.yaml is updated and the build, typecheck and affected tests pass, MCP server tests included"
  - "Changesets follow the repo's policy for dependency-only changes"
priority: "high"
blockedBy:
  - "ecc40afd-5ba7-4a1a-854e-4b7b209a62c8"
---
