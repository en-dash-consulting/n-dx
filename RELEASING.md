# Releasing n-dx

Every `@n-dx/*` package is published to npm, and all of them share a single version number via a [Changesets fixed group](https://github.com/changesets/changesets/blob/main/docs/fixed-packages.md). The group's member list is `fixed` in [`.changeset/config.json`](.changeset/config.json); that file is the authority, so a new package joins the group there.

The private `@n-dx/desktop` stays outside that group. `privatePackages` in the same file (`version: true`, `tag: false`) makes the release version it and write its changelog, but tag nothing; the desktop workflow makes its own `desktop-v<version>` tag ([packages/desktop/RELEASING.md](packages/desktop/RELEASING.md)). Because `changeset status` now counts it, a PR that changes only desktop code needs a changeset naming `@n-dx/desktop`.

## How versioning works

We use [Changesets](https://github.com/changesets/changesets) for version management, changelogs, and git tags.

### Adding a changeset

When a PR includes a notable change (feature, fix, breaking change), add a changeset:

```sh
pnpm changeset
```

This prompts you to pick a bump level:
- **patch** (0.1.0 → 0.1.1) — bug fixes
- **minor** (0.1.0 → 0.2.0) — new features, non-breaking
- **major** (0.1.0 → 1.0.0) — breaking changes

Write a short description of the change. This becomes the CHANGELOG entry.

Multiple changesets can accumulate between releases. Changesets picks the highest bump level across all pending changesets.

A PR that changes only `AGENTS.md` or `CLAUDE.md` files, at any depth in a package, needs no changeset: no package publishes them. `changedFilePatterns` in `.changeset/config.json` and the "Require changeset" step in `ci.yml` both exempt exactly these two names, and `tests/e2e/changeset-instruction-files.test.js` fails if they disagree. Any other package file, `README.md` and tests included, still needs a changeset.

### What gets committed

A `.changeset/<random-name>.md` file is created. Commit it with your PR — it's consumed during the release step.

## Automated releases (GitHub Actions)

After merging PRs with changeset files to `main`:

1. The release workflow opens (or updates) a **"Version Packages"** PR
2. That PR bumps `version` in all packages, writes `CHANGELOG.md`, and removes consumed changeset files. The version step (`pnpm run version-packages`) then runs `rex release stamp <version>`, which records `shippedIn` on the changes the release ships; on a v1 PRD tree it has nothing to stamp. A failed stamp prints a warning and never blocks the release
3. Review the PR — it shows exactly what version bump and changelog entries will be created
4. **Land the "Version Packages" PR** through the merge queue like any other PR (approve, then "Merge when ready"; see [Landing a pull request](CONTRIBUTING.md#landing-a-pull-request)). Publishing still starts from the push to `main` that the queue's merge commit makes, and the workflow runs `changeset publish`, which:
   - Publishes all packages to npm (using `pnpm publish`, which resolves `workspace:*` to real versions)
   - Creates git tags on the runner and reports them to `changesets/action@v2` through the `CHANGESETS_OUTPUT` NDJSON file
5. `changesets/action@v2` pushes every reported tag to origin and creates one **GitHub release per package** (`@n-dx/core@0.7.0`, `@n-dx/rex@0.7.0`, …), using that package's `CHANGELOG.md` section as the release body
6. A final **"Verify tags and GitHub releases match npm"** step (`scripts/verify-release-sync.mjs`) decides from the changesets action's `published` output whether this run published; if not, it exits 0. The action always sets it to `true` or `false`, so any other value (output renamed, step id changed) exits 2 rather than skipping. If it did, it waits up to about 9 minutes, inside the job's 30-minute timeout, (backoff, 10 s to 60 s) for all six packages to appear on npm, since the registry can lag a publish by minutes. It then fails the job if any package never appears, or if origin lacks a tag or GitHub lacks a release, so npm and GitHub cannot drift silently

### Required secrets

None for npm. Publishing uses [npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers) (OIDC): each `@n-dx/*` package has a Trusted Publisher configured at npmjs.com pointing at this repo, `release.yml`, and the `npm` GitHub environment. The workflow's `id-token: write` permission lets npm mint a short-lived publish credential per run; there is no long-lived token to rotate. Trusted publisher config is per package, so a new package needs its own entry before its first publish. To check the config without publishing, run the Release workflow manually with mode `validate-oidc`.

Git tags, GitHub releases, and the "Version Packages" PR use the workflow's built-in `GITHUB_TOKEN` (`contents: write`, `pull-requests: write`).

## What gets published

The `@n-dx/core` package is the main CLI entry point. Its `files` field in `packages/core/package.json` controls the tarball contents:

- Orchestration scripts (`cli.js`, `config.js`, `web.js`, `ci.js`, etc.)
- `bin/` shims for direct tool access (`rex`, `hench`, `sourcevision`)
- `LICENSE`, `README.md`, `package.json` (included automatically by npm)

The sub-packages (`@n-dx/rex`, `@n-dx/hench`, etc.) are published independently and listed as dependencies of `@n-dx/core`.

Verify with `pnpm pack --dry-run` from `packages/core/`.

`@n-dx/rex` and `@n-dx/hench` ship esbuild-bundled CLI entries: after the build, the release job runs `node scripts/bundle-clis.mjs --checkout`, which replaces each package's `dist/cli/index.js` with a bundle and adds its chunks under `dist/bundle/`; the other `dist/` modules stay for library imports. A bundle that cannot be built or does not start fails the release. It is not a lifecycle hook (`.npmrc` sets `ignore-scripts`) and never part of `pnpm build`, and without `--checkout` the script refuses this checkout's `packages/`. `tests/integration/bundle-clis.test.js` packs both bundled packages, extracts them and runs them, including `rex release stamp`.

Each language pack (`@n-dx/lang-java`, `@n-dx/lang-go`, `@n-dx/lang-sql`, `@n-dx/lang-terraform`, `@n-dx/lang-python`, `@n-dx/lang-php`) ships its own assets: query files (`queries/<lang>/`, none yet for Terraform) and its built tree-sitter grammar (`build/grammars/*.wasm`); `@n-dx/sourcevision` ships no grammar or query. Grammars are never committed, so the release workflow builds them with every package's `build:grammars` script (`pnpm -r --workspace-concurrency=1 run build:grammars`) before its tests and sets `SV_REQUIRE_GRAMMARS=1`. sourcevision's `tests/e2e/packed-tarball.test.ts` packs each pack, installs it into a pack directory and loads it from there, so a release whose pack tarball lacks a grammar or query fails before publish.

## CLI commands registered on install

When users run `npm i -g @n-dx/core`, these commands become available:

| Command | Binary |
|---------|--------|
| `n-dx` / `ndx` | `cli.js` |
| `rex` | `bin/rex.js` → `packages/rex/dist/cli/index.js` |
| `hench` | `bin/hench.js` → `packages/hench/dist/cli/index.js` |
| `sourcevision` / `sv` | `bin/sourcevision.js` → `packages/sourcevision/dist/cli/index.js` |

## Git tags and GitHub releases

Created automatically on every publish. One annotated tag and one GitHub release per package, both named `@n-dx/<package>@<version>` (for example `@n-dx/core@0.7.0`), pointing at the merged "Version Packages" commit. No manual tagging needed.

The mechanism: `changeset publish` (CLI v3) writes a `{"type":"git-tag", …}` line per published package to the file named by `CHANGESETS_OUTPUT`; `changesets/action@v2` sets that variable, reads the file afterwards, pushes the tags, and creates the releases. The action **must** be v2 — v1 recognised published packages only by scraping `New tag:` lines from stdout, which CLI v3 no longer prints.

### Backfilling missing tags and releases

If the verify step fails, or a version is on npm with no tag or release, run the backfill script from a checkout with `gh auth status` passing:

```sh
node scripts/backfill-release-tags.mjs            # dry run: prints every tag and release it would create
node scripts/backfill-release-tags.mjs --execute  # creates them
```

The script holds a table of `version → "chore: version packages" commit`. Add a row for the missing version (find the commit with `git log --oneline --grep="version packages"` and confirm with `git show <sha>:packages/core/package.json`). It creates annotated tags at that commit, pushes them, and creates releases whose body is the package's `CHANGELOG.md` section for that version — the same shape the action produces. It skips anything that already exists, so re-running is safe.

**Incident record.** Versions 0.5.0, 0.5.1, 0.5.2, 0.6.0 and 0.7.0 (2026-08-21 to 2026-09-18) were published to npm with no tags and no GitHub releases while every Release run stayed green. PR #334 had moved `@changesets/cli` to v3 on the day 0.5.0 shipped, and the workflow was still on `changesets/action@v1`, which silently matched nothing. Those thirty tags and releases were backfilled with the script above; the workflow moved to v2 and gained the verify step so the failure mode is now loud.
