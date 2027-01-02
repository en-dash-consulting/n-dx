# Standalone Executable

`ndx` also ships as one executable file per platform with Node.js built in.
Nothing else is needed on the machine: no Node.js, no npm, no pnpm.

| Platform | Archive |
|----------|---------|
| Windows x64 / ARM64 | `ndx-<version>-win-x64.zip`, `ndx-<version>-win-arm64.zip` |
| macOS Apple silicon / Intel | `ndx-<version>-darwin-arm64.tar.gz`, `ndx-<version>-darwin-x64.tar.gz` |
| Linux x64 / ARM64 (glibc) | `ndx-<version>-linux-x64.tar.gz`, `ndx-<version>-linux-arm64.tar.gz` |

What you still need is what n-dx drives: `git`, and the assistant CLI you
configure (`claude` or `codex`) for analysis and `ndx work`.

n-dx Desktop (macOS and Windows) carries this same executable inside the app
and starts the hub with it, so the app needs no separate install either. That
copy is the app's own and is not put on your `PATH`; install this archive too
if you want `ndx` in a terminal.

## Install

Unpack the archive for your platform and put `ndx` (`ndx.exe` on Windows) in a
directory on your `PATH`:

```sh
# macOS / Linux
tar -xzf ndx-<version>-linux-x64.tar.gz
sudo install -m 755 ndx /usr/local/bin/ndx
ndx --version
```

```powershell
# Windows: unzip, then move ndx.exe to a folder on PATH, e.g.
New-Item -ItemType Directory -Force "$env:LOCALAPPDATA\Programs\ndx"
Move-Item ndx.exe "$env:LOCALAPPDATA\Programs\ndx\"
# add that folder to your user PATH, open a new terminal, then:
ndx --version
```

Keep the name `ndx`. `ndx init` writes `.mcp.json` entries that start `ndx`,
so the command name has to be on `PATH`. A copy or symlink named `rex`,
`hench`, `sourcevision` or `sv` runs that tool directly, like the npm package's
extra commands.

`ndx which` reports `install  standalone executable (<path>)`. The update
notice links to the release downloads instead of suggesting `npm i -g`.

## First run

The first time a version runs, it unpacks its runtime (about 85 MB, 9,000
files) into a per-user cache. Later runs start straight from the cache.

| OS | Cache |
|----|-------|
| Windows | `%LOCALAPPDATA%\n-dx\runtime\` |
| macOS | `~/Library/Caches/n-dx/runtime/` |
| Linux | `$XDG_CACHE_HOME/n-dx/runtime/` (default `~/.cache/n-dx/runtime/`) |

Set `NDX_EXE_CACHE` to use another directory. Each version unpacks to its own
folder, and old folders are not removed for you. Delete them whenever no
`ndx` from that version is running; a deleted runtime unpacks again on next
use. `ndx --standalone-info` prints the version, the embedded Node.js and the
runtime folder in use.

The `ndx` inside n-dx Desktop for macOS is different: it runs only the runtime
sealed inside the signed app, never unpacks one, and ignores `NDX_EXE_CACHE`.

Antivirus software can make the first run slow on Windows, because it scans
every unpacked file. Only the first run is affected.

`ndx init` installs the same assistant skills as an npm install. See the
[Skills Reference](./skills) for the slash commands they add.

## Signing

The binaries are Node.js's own, with n-dx injected into them. The build
removes Node.js's Windows Authenticode signature, which the injection would
otherwise leave corrupt, so the Windows build is unsigned unless you sign it
with your own certificate (`signtool sign`), and SmartScreen may warn before
it runs. macOS builds are signed ad hoc, so macOS cannot tell who made them:
a quarantined download is refused until you clear the flag.

Neither signature vouches for the file, so check it against the release's
`SHA256SUMS.txt` first, from the directory holding the archive:

```sh
# macOS / Linux
grep " ndx-<version>-darwin-arm64.tar.gz$" SHA256SUMS.txt | shasum -a 256 -c
xattr -d com.apple.quarantine ndx   # macOS, only once the line above says OK
```

```powershell
# Windows: the two hashes must be the same
(Get-FileHash ndx-<version>-win-x64.zip -Algorithm SHA256).Hash.ToLower()
Select-String "ndx-<version>-win-x64.zip" SHA256SUMS.txt
```

## Building it yourself

From a checkout, after `pnpm install`:

```sh
pnpm build:exe                                   # this machine's platform
node scripts/build-exe.mjs --target=all          # every platform
node scripts/build-exe.mjs --target=linux-x64,win-x64 --skip-build
```

Executables land in `dist-exe/<target>/`. The build:

1. runs `pnpm build`, unless you pass `--skip-build`;
2. deploys `@n-dx/core` with its production dependencies from the lockfile
   (`pnpm deploy`), the same files an npm install contains;
3. builds any missing language-pack grammars (`build:grammars`);
4. replaces the rex and hench CLI entries (`dist/cli/index.js`) in that install
   with esbuild bundles, their shared chunks in `dist/bundle/`
   (`scripts/bundle-clis.mjs`). A short command then loads a few files instead
   of hundreds, which matters most in n-dx Desktop's sealed runtime, where each
   loaded module is checked. The original modules stay for packages that import
   rex as a library, and the checkout's own `packages/*/dist` is never changed.
   The bundles compress to about 1–2 MB of the payload. A bundle that fails to build
   or start fails the whole build;
5. packs the install into one compressed payload, then injects it, together
   with `scripts/exe/launcher.cjs`, into a Node.js binary as a
   [Single Executable Application](https://nodejs.org/api/single-executable-applications.html).

The embedded Node.js is the version that runs the build. For a different
platform, the matching official binary is downloaded from nodejs.org, checked
against that release's `SHASUMS256.txt`, and cached under `.sea-build/node/`.
A macOS target built anywhere other than a Mac comes out unsigned. Sign it on a
Mac (`codesign --sign - ndx`) before it can run on Apple silicon.

The **Standalone executables** workflow (`.github/workflows/standalone-exe.yml`)
builds every target and smoke-tests each binary on its own native runner,
except the Apple silicon build. That one is made on an Intel Mac, which checks
its architecture and signature but cannot start it. Run the workflow by hand
with a `release-tag` to attach the archives and a `SHA256SUMS.txt` to that
GitHub release.

No CI job starts the Apple silicon file, so start it by hand after every
release. As soon as the archives are attached, on an Apple silicon Mac:

1. Download `ndx-<version>-darwin-arm64.tar.gz` and `SHA256SUMS.txt` from the
   release, and check the archive as shown under [Signing](#signing).
2. Unpack it, clear the quarantine flag as shown there, and run
   `./ndx --version`. It should print the release's version.
3. If it does not, remove the archive from the release:
   `gh release delete-asset <release-tag> ndx-<version>-darwin-arm64.tar.gz`.

### How one file runs many programs

n-dx starts its tools as `process.execPath <script.js>`, and inside the
executable `process.execPath` is the executable itself. So the launcher has two
modes. When the first argument is an existing `.js`, `.mjs` or `.cjs` file, it
runs that script the way `node` would. Otherwise it runs `ndx`, or the tool
named by the executable's own name. Every child process, from the dashboard
server and MCP servers to hench's agent tooling and extension commands, goes
through the same binary and the same unpacked runtime.
