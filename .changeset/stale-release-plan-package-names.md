---
"@n-dx/rex": patch
---

`rex validate`, `rex health` and MCP `health` now flag a stale plan named `<package>@x.y.z`, such as `@n-dx/core@0.8.0` after 0.10.0 has shipped.

The `stale-release-plan` rule read only strict semver, so it ignored the `<package>@` and two-part names that `ndx work`'s change selection already orders by. Both now share one release comparator, which reads a missing version part as 0: a plan for `0.10` is the release `0.10.0`, and `1.0` comes after `1.0.0-rc.1`, in the rule and in `ndx work`'s order alike. A name that is not a version (`next`, a quarter like `2026-Q4`) is still never flagged.
