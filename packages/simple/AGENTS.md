## @n-dx/simple: a plain-language front end, outside the tiers

A local web page for the product loop only: add an idea, rank it, say what done
means, build it, review it. It is an n-dx extension (`ndx.extension` in
`package.json` declares the `simple` command, `bin/cli.js`). It is published on
its own and no other `@n-dx/*` package depends on it.

Rules:

- **It imports no `@n-dx/*` package.** Reads use `ndx status --format=json`;
  writes use `ndx rex add|update` and `ndx work --task=<id> --yes`, spawned as
  child processes. Writes run one at a time (`src/ndx.js`) because PRD writers
  must not run concurrently.
- **Zero runtime dependencies.** Node's `http` serves `public/`; the page is
  plain JavaScript with no build step.
- **Local only.** The server binds `127.0.0.1`, checks the `Host` header and
  requires a per-run token (`X-Simple-Token`) on every `/api/` call. Keep it so.
- **Words.** The page says Idea, Done when, Build. It never shows change, task,
  acceptance criteria, placement, areas or the Inbox. A change builds without
  being placed.
- **Own state.** This round's picks and review decisions live in
  `.ndx/simple/state.json`; everything else is n-dx's.
- **Not done by design:** pushing, opening a PR, merging.

Tests: `pnpm --filter @n-dx/simple test` (node:test, no network, an in-memory
stand-in for `ndx`).
