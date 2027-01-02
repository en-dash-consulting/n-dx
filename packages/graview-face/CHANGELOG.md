# @n-dx/graview-face

## 1.0.5

### Patch Changes

- [#1315](https://github.com/en-dash-consulting/n-dx/pull/1315) [`986d303`](https://github.com/en-dash-consulting/n-dx/commit/986d303cf029a56715ec02c368ca201d0c287630) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Dependency updates with no intended behavior change.
  
  `@anthropic-ai/sdk` ^1.24.0 → ^1.25.0 (llm-client, hench) and `vite` ^8.4.5 → ^8.4.6 (graview-face).

## 1.0.4

### Patch Changes

- [#1261](https://github.com/en-dash-consulting/n-dx/pull/1261) [`2cf2d13`](https://github.com/en-dash-consulting/n-dx/commit/2cf2d13fcf35003e5c6dd5e419f222ff02fdeda4) Thanks [@dependabot](https://github.com/apps/dependabot)! - Internal: development-only dependency updates with no behavior change.
  
  `typescript` ^7.0.2 → ^7.1.2 (every package listed here), `playwright` / `@playwright/test` ^1.65.2 → ^1.66.1 (graview-face, web), and `@types/react` ^19.3.3 → ^19.3.4 (graview-face).

- [#1273](https://github.com/en-dash-consulting/n-dx/pull/1273) [`e03f6c6`](https://github.com/en-dash-consulting/n-dx/commit/e03f6c6363e419822810398294e57c110e3b934b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx graview` and the product face now run on Graview 0.4.14, and the emitted `document.json` is in Graview's document format 2.
  
  Action needed: a `graview` binary older than 0.3.0 (named by `graview.bin` or `NDX_GRAVIEW_BIN`, or found on `PATH`) refuses format 2; install `graview@0.4.14`. The product face now needs Node.js 22.22.0 or later.
  
  `n-dx.graview.json` was rewritten by `graview migrate`: the titled views that were `lenses` are now `views.items`. The `npx` fallback (`graview.allowNpx`) pins `graview@0.4.14`. The face takes its router from `@graview/pages`, which mounts its own React Router since Graview 0.1.70, and no longer depends on `react-router-dom`.

- [#1273](https://github.com/en-dash-consulting/n-dx/pull/1273) [`e03f6c6`](https://github.com/en-dash-consulting/n-dx/commit/e03f6c6363e419822810398294e57c110e3b934b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The product face no longer lists an empty Messages page in its rail, and `/pages/messages` answers with the not-found page.
  
  Graview 0.2.18 adds a `message` kind to every app for its chat rooms. n-dx keeps no rooms, so the face leaves Graview's own kinds out of its rail and its list and record pages.

- [#1273](https://github.com/en-dash-consulting/n-dx/pull/1273) [`e03f6c6`](https://github.com/en-dash-consulting/n-dx/commit/e03f6c6363e419822810398294e57c110e3b934b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The product face's Page / Nearby / Map control stands beside the rail on a desktop, and along the foot on a phone, so it covers none of the rail's links.
  
  The rail tells Graview its width through `--graview-nav-side`, and sets it to 0 at phone width, where the rail is a bar along the top.

- [#1265](https://github.com/en-dash-consulting/n-dx/pull/1265) [`0204551`](https://github.com/en-dash-consulting/n-dx/commit/0204551e947343fbf8ef048449acbc8d259ea5cc) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Test-only: tests that start processes retry their temp-directory removal, so a Windows `EBUSY` at teardown no longer fails a passing test.
  
  One helper, `tests/temp-dir.mjs`, retries 10 times 100 ms apart, then warns on Windows for a lock error (`EBUSY`, `EPERM`, `ENOTEMPTY`) and throws for anything else; the package helpers delegate to it. The branch-health integration tests wait for the git commands they started before removing anything. `tests/e2e/temp-dir-removal-policy.test.js` fails a test file that starts a process, directly or through one of the repository's process wrappers, and removes a directory recursively without retrying.

## 1.0.3

### Patch Changes

- [#1256](https://github.com/en-dash-consulting/n-dx/pull/1256) [`ec02f6d`](https://github.com/en-dash-consulting/n-dx/commit/ec02f6dd9656a21e66ded3d48f2522e25c8b725c) Thanks [@dependabot](https://github.com/apps/dependabot)! - Dependency updates with no intended behavior change.
  
  `@anthropic-ai/sdk` ^1.20.0 → ^1.24.0 (llm-client, hench), `@modelcontextprotocol/sdk` ^1.32.2 → ^1.32.3 (rex, sourcevision, web), `web-tree-sitter` 0.27.2 → 0.27.3 (lang-runtime), and `react-router-dom` ^7.18.7 → ^7.18.8 and `vite` ^8.4.1 → ^8.4.5 (graview-face).

## 1.0.2

### Patch Changes

- [#1181](https://github.com/en-dash-consulting/n-dx/pull/1181) [`b202d98`](https://github.com/en-dash-consulting/n-dx/commit/b202d9860b29ebac578209df35cb1bde5e6893d9) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Internal: routine minor and patch dependency updates; no behavior change.
  
  Runtime: `@modelcontextprotocol/sdk` ^1.32.1 → ^1.32.2 (rex, sourcevision, web), `d3-force` and `d3-selection` ^3.0.0 → ^3.0.1 (web), `web-tree-sitter` 0.27.1 → 0.27.2 (lang-runtime), `react-router-dom` ^7.1.1 → ^7.18.7 and `vite` ^8.3.4 → ^8.4.1 (graview-face). Development only: vitest 5.1, Playwright 1.65, `@types/node`, `@types/react`, `@types/react-dom`, `@types/d3-selection` and `axe-core`.

## 1.0.1

No changes in this release.

## 1.0.0

### Major Changes

- [#1160](https://github.com/en-dash-consulting/n-dx/pull/1160) [`a7cb90d`](https://github.com/en-dash-consulting/n-dx/commit/a7cb90d31c11220f57687dfa24f9a344064f7617) Thanks [@endash-shal](https://github.com/endash-shal)! - n-dx 1.0.0 is the first stable release: the public surface declared in 0.9.0 is now frozen, and a breaking change to it needs a new major version.
  
  The frozen surfaces are the PRD schema, the MCP tools of both servers, the PRD bundle format, the `.ndx/` directory layout and the commit attribution trailers. Extensions, the Graview projection and the rex TypeScript helpers stay outside the freeze.
  
  This release removes no command and changes no stored format. The entries below it in this changelog are the changes since 0.10.5; the [1.0.0 release notes](https://github.com/en-dash-consulting/n-dx/blob/main/docs/releases/1.0.0.md) give them in short, plain language, starting with the few that may need action.

### Patch Changes

- [#1101](https://github.com/en-dash-consulting/n-dx/pull/1101) [`451a0cd`](https://github.com/en-dash-consulting/n-dx/commit/451a0cd0438d6f28947da534236e819b825c969a) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx graview` now marks the zones the Analysis page recommends working on with a `!`, and zones it only flags for attention with a separate, non-`!` treatment.
  
  Every zone in the emitted snapshot carries `needsWork` and `highlighted`, plus a `recommendation` naming the first recommended step for a zone that needs work. The needs-work set is the zones named by the first five next steps sourcevision derives from the analysis's findings: the same list the Analysis page's Next steps tile shows. A step scoped to the whole project marks no zone. A zone is highlighted when it is not recommended but the Analysis page counts it among the zones needing attention: a top-level zone with cohesion under 40% or coupling over 50%. A sub-zone is never highlighted, since the Analysis page does not count sub-zones.
  
  The declaration draws a `!` badge on a needs-work zone's card, row and page, a "needs attention" badge on a highlighted one, and lists the needs-work zones on the home. The product face puts a filled `!` before the zone's name on every row and card and a hollow ring on a highlighted one, and its zone page names the recommendation.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`af4af3b`](https://github.com/en-dash-consulting/n-dx/commit/af4af3b41f39f51e617a3fae46d1c7e390a6333c) Thanks [@endash-shal](https://github.com/endash-shal)! - The dashboard's Analysis page and the Graview product map now mark the same zones as needing work, so the map no longer misses zones the page flags.
  
  Which analysis items need work, and which zones that marks, is one sourcevision rule (`deriveNeedsWork`). The dashboard reads it from `GET /api/sv/needs-work` for its Recommended fixes, its "!" zones and its "zones needing attention" counts, and `ndx graview` sets each zone's `needsWork` and `highlighted` from it. A zone a recommended fix touches at warning or above needs work on both, including a problem past the five recommended next steps, which Graview used to leave unmarked. The rule keeps the Problems, Suggestions and Architecture views' enrichment gates: below the pass a kind of finding needs (problems 3, suggestions 4, architecture findings 2, so all of them on a `--fast` analysis), its findings are not listed and mark no zone, and Recommended fixes says which pass unlocks them. While the set has not loaded, or its request failed, the "zones needing attention" counts read "—" rather than 0, and a failed request is retried rather than kept. `sourcevision needs-work [--json]` prints the same set from the last analysis, and `ndx export` runs it to write `api/sv/needs-work.json`, so a static dashboard marks the same zones.

## 0.10.5

### Patch Changes

- [#1096](https://github.com/en-dash-consulting/n-dx/pull/1096) [`f5b87db`](https://github.com/en-dash-consulting/n-dx/commit/f5b87db435673ff2b7cd145a5b97bd436d081a95) Thanks [@endash-shal](https://github.com/endash-shal)! - Test-only: every package suite can measure line, branch and function coverage with per-line hit counts, and fails below its recorded coverage floor.
  
  `pnpm test:coverage` runs each package's new `test:coverage` script, which writes HTML, lcov and JSON reports to `packages/<pkg>/coverage/`. `pnpm coverage:lines <pkg>` prints how many times the suite executed each line. Shared settings live in `tests/vitest-coverage.mjs`; see TESTING.md, "Code Coverage".

- [#1096](https://github.com/en-dash-consulting/n-dx/pull/1096) [`624a286`](https://github.com/en-dash-consulting/n-dx/commit/624a2866587ec56dcb72b05163566b9780cfa835) Thanks [@endash-shal](https://github.com/endash-shal)! - Internal: remove dead code without changing behaviour: empty placeholder modules, unused re-export barrels and shims, unexported helpers and exports nothing imported, and unused locals in the dashboard.
  
  Removed `hench/src/tools/pr-status-trailers.ts`, `hench/src/process/exec-shell.ts`, `hench/src/types/index.ts`, `rex/src/core/compact-single-children.ts` and `sourcevision/src/analyzers/index.ts`; none had an importer. The `./dist/*` subpaths of those files no longer exist; that export is an internal escape hatch with no stability guarantee.

- [#1065](https://github.com/en-dash-consulting/n-dx/pull/1065) [`9008d2b`](https://github.com/en-dash-consulting/n-dx/commit/9008d2b0340cdc5f8b1fccd5dcdfd05f1391c646) Thanks [@endash-shal](https://github.com/endash-shal)! - Internal: refactor graview and graview-face without changing output: shared door constants and caught-error message, named snapshot passes, and graview's hub port pinned to the web hub's.

## 0.10.4

No changes in this release.

## 0.10.3

### Patch Changes

- [#972](https://github.com/en-dash-consulting/n-dx/pull/972) [`9a4849c`](https://github.com/en-dash-consulting/n-dx/commit/9a4849cf42095997f4c35ac3df1c7d5af05c2b4d) Thanks [@endash-shal](https://github.com/endash-shal)! - Graview 0.1.67. The adapter's pinned `graview` release and the face's Graview packages move from 0.1.26 to 0.1.67. The face imports `placesOf` from `@graview/core/seat` and `readableFields` from `@graview/core/words`, where Graview moved them out of the root barrel. The "Runs, by outcome" timeline never drew (a timeline lays spans out in numbers, and runs span dates), and Graview 0.1.63 reports it as `lens-cannot-draw`; runs are now a calendar, "When runs ran". Changes and tasks declare `archives: false` and `tidying: "never"`, so the face no longer offers Graview's new archive, merge and tidying acts on the two kinds that sync with rex, which rex could not take; and while sync runs, the face refuses (and does not offer) the `connect-` and `disconnect-` relation acts Graview now derives on them, naming the rex command that changes the link instead. `ndx graview` passes `--allow-origin`, `--remote-url`, `--views`, `--face`, `--previous`, `--width`, `--id` and `--seed` on with their values instead of reading the value as the project directory, and resolves the path-valued ones against the project.

- [#972](https://github.com/en-dash-consulting/n-dx/pull/972) [`3269970`](https://github.com/en-dash-consulting/n-dx/commit/3269970b069b13914e4787c06225f72bd0bb0d3c) Thanks [@endash-shal](https://github.com/endash-shal)! - The Graview face says what is true at a glance. The Inbox, "Needs attention", the Changes list's Inbox filter and a change's badge count only open changes, not finished work the rules never placed (on n-dx, 15 instead of 142), and the Inbox page lists the finished ones apart. The home lists work under way (in progress, blocked, failing) apart from work waiting to start, instead of an always-empty "Changing now". Area cards show how many of their capabilities are met and how many open changes sit on the area or anything under it, instead of the slug and the proposed flag. A zone page shows Components only when the zone has some. The "Ask" field no longer covers the last rows of a page.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`11f7d7a`](https://github.com/en-dash-consulting/n-dx/commit/11f7d7a90ad166b6f7fcf77c75414d17ee4a16bc) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Test-only: the `bin/serve.js` port tests probe for a free port on the host they then hold, so a face left on `::1` by the previous test no longer collides with the next one on macOS CI. No runtime change.

- [#972](https://github.com/en-dash-consulting/n-dx/pull/972) [`56b1f56`](https://github.com/en-dash-consulting/n-dx/commit/56b1f566fb172b753cdb9533a5f9d97b58a93af7) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx graview check` holds the emitted snapshot to the declaration, not only the declaration: every record's kind, fields, enum values, number ranges and steps, required fields, Graview's length caps on strings, texts and lists, and its rule against `null`, and every edge's relation, target kind and cardinality. `emit` warns about a record that does not fit and `check` fails on it, naming the record, instead of the misfit surfacing when the face loads. Runs and commits that name a v1 feature or epic the migration turned into a capability, constraint or area now fit (`ranFor`, `landedFor`); a `blockedBy` that names a product node is left out with a warning, since rex requires it to name a change or task. The snapshot builder cuts any string, text or list a source wrote to Graview's caps (500 characters, 20,000, 200 items) and warns, so a long task description, tag, commit subject or zone's entry points never fail `check`.

- [#972](https://github.com/en-dash-consulting/n-dx/pull/972) [`b3c5865`](https://github.com/en-dash-consulting/n-dx/commit/b3c5865f723aa1987ee06af7c14cbccb97598f6f) Thanks [@endash-shal](https://github.com/endash-shal)! - The Graview face shows sourcevision's isometric code map. `ndx graview emit` writes the map in embed mode beside the snapshot when the project is analyzed; the face gets a Code map page under Code, and each zone page shows the map with that zone selected. The map's embed contract gains a `focus` message (`{ type: "ndx-iso", focus: "<zone id>" }`) that opens the area scene holding a zone and selects it, expanding each ancestor in place for a sub-zone at any depth; an id the map does not draw leaves the view where it is. A project with no map shows "No code map yet": the face's door answers 404 for it rather than letting Vite serve the face's own page, and `pnpm sync` removes a map left from an earlier sync. The map is served framed by its own origin only (`X-Frame-Options: SAMEORIGIN`, `frame-ancestors 'self'`), so the face can frame it under the hub's `/x/graview-face/` mount and no other site can frame it; a render error removes an earlier map rather than leave it served.

- [#972](https://github.com/en-dash-consulting/n-dx/pull/972) [`b596937`](https://github.com/en-dash-consulting/n-dx/commit/b596937d0a3aec267c2cd896372f3b228c760a38) Thanks [@endash-shal](https://github.com/endash-shal)! - The product map is ready to try in any repository. Without `--port`, the face takes 5188 or the next free port, so several projects can each run `ndx graview serve` at once; a port `--port` names, or the hub assigns, is still insisted on. Every emit writes a `.gitignore` of `*` inside the graview dir, so a project initialized before the projection existed never commits it. New read-only `/ndx-graview` skill: `info`, `check`, a background `serve`, and a walk of the face's pages, reporting what is wrong.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2aab084`](https://github.com/en-dash-consulting/n-dx/commit/2aab0847b780317392d6ea47035af87914f6c882) Thanks [@endash-shal](https://github.com/endash-shal)! - Hub-mounted extensions open in a browser again when the per-user token is on. A navigation to `/x/<name>/` without a credential gets the hub's own sign-in page, which asks `POST /api/hub/mounts/<name>` for a keyed mount (`/x/<name>/~<key>/`) and moves there; the key in the path admits that one sidecar's pages, scripts, styles, mutations and WebSockets, and nothing else. Extension pages never get the hub's session script. The keyed mount is announced in `X-Ndx-Base-Path` and, at launch, `NDX_BASE_PATH`, which graview-face now uses as its base. The preview server's sign-in page also parses again: a regex in its script had lost its backslash to the template literal.

## 0.10.2

No changes in this release.

## 0.10.1

### Patch Changes

- [#881](https://github.com/en-dash-consulting/n-dx/pull/881) [`880364e`](https://github.com/en-dash-consulting/n-dx/commit/880364ecf2ae30529d9230116c6935217ead2642) Thanks [@endash-shal](https://github.com/endash-shal)! - The Graview product face is an n-dx extension. `@n-dx/graview-face` declares an `ndx.extension` block with the `graview-face` sidecar, and `ndx graview serve` runs the launch plan `ndx extensions sidecar graview-face --json` prints instead of looking for the face itself. The flags and environment the face gets are unchanged. Run `ndx extensions enable graview-face` once to approve the face; until then `serve` exits 2 naming that command, and `--no-face` serves the bare store. A disabled or missing face gets the bare store. `graview.app` is retired: list a face checkout under `extensions.paths` in `<ndx home>/config.json` instead. The face honours the hub's `PORT` when no `--port` is given. A sidecar launch plan now includes the extension's `dir`, and a refusal includes its `state`.
  
  The hub-only mount has no project binding: it explains how to run ndx graview serve <project-directory>, rather than loading absent or stale data. The project-bound command serves the fresh projection. Hub launches require the per-launch secret and exit when their stdin lifetime pipe closes. See packages/graview/AGENTS.md for one-time checkout registration.

- [#867](https://github.com/en-dash-consulting/n-dx/pull/867) [`de8bc93`](https://github.com/en-dash-consulting/n-dx/commit/de8bc939849ed25a4376dca29ec18646cc906954) Thanks [@dependabot](https://github.com/apps/dependabot)! - Dependency updates: `@anthropic-ai/sdk` ^0.133.0 → ^0.137.0 (llm-client, hench), `web-tree-sitter` 0.27.0 → 0.27.1 (lang-runtime), and `react` / `react-dom` ^19.3.0 → ^19.3.1 (core, graview-face).

## 0.10.0

No changes in this release.

## 0.9.1

### Patch Changes

- [#647](https://github.com/en-dash-consulting/n-dx/pull/647) [`21b50b8`](https://github.com/en-dash-consulting/n-dx/commit/21b50b8cd794ad76f0df89533a2e97565cddda11) Thanks [@dnaniel](https://github.com/dnaniel)! - Graview 0.1.22 answered every ask the n-dx run filed, so both packages take it and drop the workarounds that stood in for it; the pins then move on to 0.1.26, which reads an MCP reply by its request's id (so the last workaround row closes), holds a deleted record against a remote edit as a conflict, and keeps a per-kind tally the face's counts read. The adapter writes the snapshot in Graview's line format (format 2: a header saying when it was made and what it holds, then a record a line), by its own writer held byte for byte to `@graview/core/snapshot`'s, and `emitProjection` takes `generatedAt`. The declaration names `$schema` for editor validation, declares `fieldRoles` on run and commit, a document-level fact `mapProposed` that the home reads with `fact()`, a `key` on every titled block the face claims, each kind's own wording of `under`, and sorts a change's tasks by `choices`. The hand-written document types give way to the format Graview publishes.
  
  The face pins `@graview/*` and `graview` at 0.1.26 and `pnpm doctor` holds them together. Its sync is `SyncEngine` from `@graview/core/sync` with `conflicts: "theirs"`, a `version` field on each synced resource and read-only resources with a `because` sentence, guarding the store; the hand pre-empt, the seeded links and the refusal table are gone. The dev door is `mcpDoor` over `mcpClient`, the page reaches it with `doorClient`, the remote is `mcpRemote`, and the snapshot is read with `fetchSnapshot` by byte range, two kinds at a time. Declared blocks resolve with `resolveFor` and are claimed by key; the store attributes acts to `rememberedPrincipal()`; the shell keeps the bar without its places; types are generated from the document with `graview types` and the models read through `typedReader`. `shots.mjs`, the fixture-drift test, the version-pin test and the fixture copy of the document are deleted in favour of `graview shots`, `graview doctor` and `compileDocumentFiles`.

- [#647](https://github.com/en-dash-consulting/n-dx/pull/647) [`e3ba73a`](https://github.com/en-dash-consulting/n-dx/commit/e3ba73af715f498b6dfc482647b18444e57ed7cb) Thanks [@dnaniel](https://github.com/dnaniel)! - New package `@n-dx/graview-face`: n-dx's face on Graview, a Vite + React product that compiles the document `ndx graview emit` writes, seeds a store from the snapshot, and lays a shell, home and record pages in n-dx's own words over the derived pages, with two-way sync to rex through a dev-server door. It is published on its own and no other `@n-dx/*` package depends on it, so installing n-dx never pulls Graview or React. `ndx graview serve .` finds it beside `@n-dx/graview` in the monorepo or in `node_modules` (or through `graview.app`) and runs its `bin/serve.js` on the fresh projection.

- [#647](https://github.com/en-dash-consulting/n-dx/pull/647) [`e6a3637`](https://github.com/en-dash-consulting/n-dx/commit/e6a363728757506a7454b05093802b56d465530a) Thanks [@dnaniel](https://github.com/dnaniel)! - The face's sync with rex holds to rex's answer. A write rex refuses is put back to rex's value and said once in the rail instead of being retried every run. Choosing `deleted` is refused rather than deleting the item and its children. A completion rex holds for a hench run is not logged as written. The dev-server door admits only the page it served, through a per-launch key, and skips the re-emit when nothing the projection reads has changed. `ndx graview info` and the serve hand-off name the port the running hub bound, which `ndx start --port` may have changed.

- [#812](https://github.com/en-dash-consulting/n-dx/pull/812) [`b702c3d`](https://github.com/en-dash-consulting/n-dx/commit/b702c3d727ebdc3080d6a2d133df06de2de951e0) Thanks [@dependabot](https://github.com/apps/dependabot)! - Update `vite` to 8.3.4.

- [#647](https://github.com/en-dash-consulting/n-dx/pull/647) [`9667351`](https://github.com/en-dash-consulting/n-dx/commit/96673514addc91bf03a280b83bb895d9b0e4100b) Thanks [@dnaniel](https://github.com/dnaniel)! - `ndx graview emit` projects every source file by default (`--no-files` or `graview.includeFiles: false` leaves them out), and ties each one to the work: a commit to the files it changed (`changed`) and a capability to the files its realizing commits changed (`livesIn`), from the same commit-file read that already placed capabilities in zones. A capability's page lists the files it lives in, and a file's page lists its zone, the capabilities living there and the commits that changed it.

- [#647](https://github.com/en-dash-consulting/n-dx/pull/647) [`a4af06e`](https://github.com/en-dash-consulting/n-dx/commit/a4af06ec00bfd0fd8ed37bed21cf04885a99dc62) Thanks [@dnaniel](https://github.com/dnaniel)! - The v1-to-v2 migration plan marks a capability or constraint `met` when its v1 item completed, and the plan's data stage stamps `metAt` with the drafted spec's hash, as `appliedAt` already stamps a completed change: without it every migrated capability read proposed forever. `specHash` and `nodeSpec` join rex's public API. The Graview projection's proposed product layer stamps the same, so a completed feature's capability reads met, one with an open amending change reads changing, and the capability declaration drops its `metAt` datetime (rex's `metAt` is a spec hash, said through `intentStatus`).
  
  A run record's commits carry how each was tied to the run (`attribution`: `start-head` on the live path), and `hench backfill-commits [dir]` fills `commits` on every record written without `startHead`, from the main branch's history: a subject naming the run id, then an `N-DX-Item` trailer naming the run's task, then the run's time window when no other run's holds the commit (the window proper before the `--pad`, and never a window longer than `--max-window`, so a run an audit ended weeks later claims nothing). Merge and `chore(prd)` commits are never attributed; a record that has commits is left alone, so the command is idempotent; `--dry-run` reports without writing. On n-dx's own history it ties 638 commits to 569 of 673 runs.
  
  The projection reads that evidence: every commit a run record names is a `commit` node that `landedFor` the run's task, carrying the record's `attribution` (a trailer commit says `trailer`), with author and date from git. A capability is `realizedIn` the zones of the files changed by every commit that landed for a change placed on it, `amends` or `touches`, or for the work under that change, from trailers and run records alike; `loadCommitFiles` joins rex's public API for the file scan. The face's capability page, zone page and coverage picture fill in accordingly.
