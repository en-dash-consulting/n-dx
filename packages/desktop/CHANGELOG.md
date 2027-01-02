# @n-dx/desktop

## 1.0.4

### Patch Changes

- [#1277](https://github.com/en-dash-consulting/n-dx/pull/1277) [`00a0df1`](https://github.com/en-dash-consulting/n-dx/commit/00a0df19e2f2d7bc1ccc7dcdf4c16155dfa2dbe8) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The `ndx` inside n-dx Desktop runs short commands faster: `ndx status` takes about half the time it did.
  
  The app's built-in rex and hench each start from one bundle instead of hundreds of separate modules, and a project's PRD files are read in parallel. Command behaviour and output are unchanged.

## 1.0.3

### Patch Changes

- [#1270](https://github.com/en-dash-consulting/n-dx/pull/1270) [`41e8972`](https://github.com/en-dash-consulting/n-dx/commit/41e897270cd6c16cc12bc4c335d8752091d1b804) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Test-only: the n-dx Desktop app icon test that renders and decodes the full 1024 x 1024 icon now has a 30 s limit, so a coverage run on a loaded machine no longer times it out.

- [#1261](https://github.com/en-dash-consulting/n-dx/pull/1261) [`2cf2d13`](https://github.com/en-dash-consulting/n-dx/commit/2cf2d13fcf35003e5c6dd5e419f222ff02fdeda4) Thanks [@dependabot](https://github.com/apps/dependabot)! - n-dx Desktop now runs on Electron 45.8.2, which brings Chromium 156.0.8078.159 and Node.js 24.24.0.

- [#1265](https://github.com/en-dash-consulting/n-dx/pull/1265) [`41c180d`](https://github.com/en-dash-consulting/n-dx/commit/41c180d4fcddad49687b9f20301801cf311f4369) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Test-only: the n-dx Desktop smoke test retries removing its temp directories, so a Windows `EBUSY` no longer fails a passing run.
  
  Both removals take `RM_RETRY` from the shared `tests/temp-dir.mjs`: 10 retries, 100 ms apart.

## 1.0.2

### Patch Changes

- [#1232](https://github.com/en-dash-consulting/n-dx/pull/1232) [`123edf9`](https://github.com/en-dash-consulting/n-dx/commit/123edf9c6fe81014c4a032925c6adcf42e7de3c5) Thanks [@endash-shal](https://github.com/endash-shal)! - **Check for Updates…** in an unsigned Apple silicon preview no longer says the app is up to date; it says it finds signed releases only and points at https://docs.n-dx.dev/desktop/, where newer previews are listed.

- [#1258](https://github.com/en-dash-consulting/n-dx/pull/1258) [`203133c`](https://github.com/en-dash-consulting/n-dx/commit/203133c8262b659b6cd18d9efebf166f106d53f7) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Test-only: `pnpm test:coverage` now measures n-dx Desktop instead of failing on it.
  
  Desktop gains a `test:coverage` script that runs its tests through the bind-aware runner with the shared coverage settings, writes `packages/desktop/coverage/`, and fails below floors set from what the suite measures today. `scripts/run-all-tests.mjs --coverage` now refuses, before running anything, a selection that includes a package with no `test:coverage` script.

- [#1222](https://github.com/en-dash-consulting/n-dx/pull/1222) [`c22ff78`](https://github.com/en-dash-consulting/n-dx/commit/c22ff7838686fdc73a7927cd9dcf14c6ea8e32d1) Thanks [@ryrykeith](https://github.com/ryrykeith)! - n-dx Desktop 1.0.2 is offered as an unsigned Apple silicon preview, with a download and the steps to open it at https://docs.n-dx.dev/desktop/.
  
  The preview is not signed or notarized by Apple, so macOS asks you to allow it once; the page lists the steps and how to verify the download. It does not update itself and opens that page when a new version is out.
