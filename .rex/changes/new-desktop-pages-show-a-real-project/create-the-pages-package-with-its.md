---
id: "1e6ccdd8-a748-496c-bf0b-af09caff5c16"
type: "task"
title: "Create the pages package with its frame and serve it at /app/"
slug: "create-the-pages-package-with-its"
summary: "The new app's window: its sidebar, top bar, look and Graview store, opening from the project's own address."
description: "Create `packages/app` (`@n-dx/app`, private, version 0.0.0), set up as `packages/graview-face` is: Vite, React, Graview 0.4.14 exact pins, vitest, strict tsconfig, `AGENTS.md` (from PLAN.md's rules) with the one-line `CLAUDE.md` beside it, README. Copy `.local_testing/contract.ts` to `src/contract.ts` unchanged and add `tests/unit/app-contract-parity.test.js` at the root (it may only compare when the server's copy exists, until both have landed; say so in the test).\n\nBring over from the prototype, reformatted: `domain/` (schema, brand, policy; only acts the contract has, each a local act that the next task sends to the server), `ui/kit`, `css`, `stage-icon` and its drawing files, `session`, `shell`, `model`. Pages other than Home may be placeholders with a title until their own tasks. Drop what PLAN.md says to leave out. `src/source/fixture.ts` turns a fixture answer (`tests/fixtures/state.json`, a small invented project that is not the bakery, used only by tests and `pnpm dev`) into a store; the built site has no fixture in it.\n\nServe it: the web package's build copies `packages/app/dist` to its own output and the server answers `/app/` and every path below it with the page (assets with long caching, the page with none), under `/p/<id>/` and `/p/<id>/w/<key>/` through the hub, with the same session handling as the dashboard page. Every asset path is relative to where it is served. Build order comes from the workspace graph: a devDependency of web on `@n-dx/app`. If a missing dist would break someone's web build, warn and serve a one-line page instead.\n\nFollow the repository's policy tests for a new package (package lists, docs, architecture policy, licence scope).\n\n**Second run: start from what is committed.** The first run stopped because it may not install packages. That is done now: `packages/app` has its manifest, configs, contract copy, schema, brand and stage icon drawing, and every dependency is installed and in the lockfile, including `jsdom`, `axe-core` and `playwright` for tests. Do not run `pnpm install` and do not add or change a dependency: if one is truly missing, stop and say which. Check the committed files against this task and keep what is right. The build does not pass yet, because `src/main.tsx` is not written. The dev server is on port 5720; 5710 is taken by the prototype. Prefer single commands over long chains, which need approval here."
acceptanceCriteria:
  - "pnpm build makes the pages, and GET /app/ and /app/anything answer with them from a project server and through the hub"
  - "The packed @n-dx/web tarball holds the pages and lists no React or @graview dependency"
  - "The built files contain no fixture project and no name from the sample bakery"
  - "The sidebar, top bar and home draw from the fixture in dark and light, one main and one h1 each"
  - "AGENTS.md and CLAUDE.md pass the instruction tests, and the architecture policy tests pass"
  - "A patch changeset for @n-dx/web"
priority: "high"
source: "ndx-capture"
---
