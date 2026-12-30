# @n-dx/desktop

## 1.0.2

### Patch Changes

- [#1232](https://github.com/en-dash-consulting/n-dx/pull/1232) [`123edf9`](https://github.com/en-dash-consulting/n-dx/commit/123edf9c6fe81014c4a032925c6adcf42e7de3c5) Thanks [@endash-shal](https://github.com/endash-shal)! - **Check for Updates…** in an unsigned Apple silicon preview no longer says the app is up to date; it says it finds signed releases only and points at https://docs.n-dx.dev/desktop/, where newer previews are listed.

- [#1258](https://github.com/en-dash-consulting/n-dx/pull/1258) [`203133c`](https://github.com/en-dash-consulting/n-dx/commit/203133c8262b659b6cd18d9efebf166f106d53f7) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Test-only: `pnpm test:coverage` now measures n-dx Desktop instead of failing on it.
  
  Desktop gains a `test:coverage` script that runs its tests through the bind-aware runner with the shared coverage settings, writes `packages/desktop/coverage/`, and fails below floors set from what the suite measures today. `scripts/run-all-tests.mjs --coverage` now refuses, before running anything, a selection that includes a package with no `test:coverage` script.

- [#1222](https://github.com/en-dash-consulting/n-dx/pull/1222) [`c22ff78`](https://github.com/en-dash-consulting/n-dx/commit/c22ff7838686fdc73a7927cd9dcf14c6ea8e32d1) Thanks [@ryrykeith](https://github.com/ryrykeith)! - n-dx Desktop 1.0.2 is offered as an unsigned Apple silicon preview, with a download and the steps to open it at https://docs.n-dx.dev/desktop/.
  
  The preview is not signed or notarized by Apple, so macOS asks you to allow it once; the page lists the steps and how to verify the download. It does not update itself and opens that page when a new version is out.
