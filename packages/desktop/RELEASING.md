# Releasing n-dx Desktop for macOS and Windows

`.github/workflows/desktop-release.yml` builds the Mac app (arm64 and x64:
signed, notarized, stapled and verified) and the Windows app (x64 and arm64:
Authenticode-signed and verified), then attaches both to one **draft** GitHub
release. You start it by hand from `main` and choose `mac-and-windows`, `mac`
or `windows`. It is separate from the npm release (`release.yml`), so a
signing problem never holds up `@n-dx/core`.

Every app carries n-dx itself: the standalone `ndx` executable with Node.js
inside (`scripts/standalone-ndx.mjs` builds it with the root
`scripts/build-exe.mjs`), so a user installs nothing else. It is signed with
the app, and the workflow checks it is in every artifact.

## Version scheme

- `@n-dx/desktop` is private and **outside** the fixed version group in
  `.changeset/config.json`. It has its own semver line, and nothing else moves
  it. An npm release leaves it alone, and a desktop release leaves npm alone.
- Bump it with a changeset that names `@n-dx/desktop` (patch by default, as for
  every package). `pnpm version-packages` raises `packages/desktop/package.json`
  and writes `packages/desktop/CHANGELOG.md`. Changesets creates no tag and no
  npm release for a private package.
- That version is the app's `CFBundleShortVersionString` and `CFBundleVersion`,
  the Windows executable's product version (its file version is the same
  without a prerelease suffix, plus `.0`), part of each artifact's name
  (`n-dx-Desktop-<version>-<arch>.dmg|zip` for the Mac,
  `n-dx-Desktop-<version>-win32-<arch>.zip` for Windows), and the release tag:
  **`desktop-v<version>`**. The workflow refuses a version
  whose tag or release (including a draft) already exists.
- The update feed compares this version, so it must only go up. A Developer ID
  or Authenticode build carries `ndxDesktop.releaseSigned` in its generated
  `package.json`; only a build without it reads the `NDX_DESKTOP_UPDATE_FEED`
  test feed.

### Why the npm release ignores these tags

- `release.yml` runs on pushes to the `main` branch and by hand, never on a tag.
- Its verifier (`scripts/verify-release-sync.mjs`) checks only
  `@n-dx/<pkg>@<version>` tags and releases for the packages in its `PACKAGES`
  list, which does not include desktop.
- Desktop releases are prereleases, never marked "Latest", so `@n-dx/core`
  keeps that label.

`tests/unit/desktop-release-workflow.test.js` checks all of this.

## One-time setup

The repository owner does this once. A different task covers adding the
credentials and making the first signed build.

1. **Apple Developer Program.** Enrol En Dash Consulting as an organization
   (paid, yearly) at developer.apple.com. Note the Team ID.
2. **Developer ID Application certificate.** On a Mac, use Keychain Access >
   Certificate Assistant > Request a Certificate From a Certificate Authority,
   then create a *Developer ID Application* certificate from that request under
   Certificates, IDs & Profiles. Only the Account Holder can create one. Install
   it, then export the certificate **with its private key** from Keychain Access
   as a `.p12` with a strong password. Its name is
   `Developer ID Application: <Name> (<TEAMID>)`, exactly as
   `security find-identity -v -p codesigning` prints it.
3. **App Store Connect API key.** In App Store Connect > Users and Access >
   Integrations > App Store Connect API, create a **Team** key with the
   *Developer* role, which is the least that can notarize. Download the
   `AuthKey_<KEYID>.p8` (it downloads only once), and note the Key ID and the
   Issuer ID.
4. **GitHub environment.** Under Settings > Environments, create
   **`desktop-release`** with:
   - **Required reviewers:** at least one maintainer. Enable *Prevent
     self-review* if more than one maintainer can approve.
   - **Deployment branches and tags:** *Selected branches*, only `main`. The
     workflow refuses other refs too; this rule also keeps the secrets out of
     reach of any other workflow file.
   - **Environment secrets**, never repository secrets:

     | Secret | Value |
     |--------|-------|
     | `APPLE_CERTIFICATE_P12_BASE64` | `base64 -i certificate.p12` |
     | `APPLE_CERTIFICATE_PASSWORD` | the `.p12` export password |
     | `APPLE_SIGNING_IDENTITY` | `Developer ID Application: <Name> (<TEAMID>)` |
     | `APPLE_API_KEY_P8_BASE64` | `base64 -i AuthKey_<KEYID>.p8` |
     | `APPLE_API_KEY_ID` | the key's Key ID |
     | `APPLE_API_ISSUER_ID` | the Issuer ID shown above the keys list |

   Then delete the local `.p12` and `.p8` copies, or move them to the team's
   password manager. The Windows secrets go in the same environment (below).
5. **First signed build.** Run the release (below) and install the dmg on a Mac
   that has never seen the app. `build/entitlements.mac.plist` grants the app
   only `allow-jit`. The built-in `ndx` is stock Node.js and is signed with
   `build/entitlements.ndx.plist`, which adds `allow-unsigned-executable-memory`:
   the x64 `ndx` crashes at startup under the hardened runtime without it.

   **What was tested.** A build signed locally with the hardened runtime, with
   `allow-jit` and no `allow-unsigned-executable-memory`, passed the full smoke
   test (`tests/smoke/desktop.smoke.mjs --app=...`): arm64 natively and x64
   under Rosetta. That local signature had no team, so it also carried
   `disable-library-validation`, which the shipping plist leaves out. The first
   Developer ID build must confirm the app still starts without it. No Intel
   Mac has run the x64 build directly.

   **If an Intel Mac fails to start** (renderer crash, blank window, or a
   code-signing or JIT message in `Console.app`):
   1. Add `com.apple.security.cs.allow-unsigned-executable-memory` back to the
      plist, with a comment giving the reason it was needed.
   2. Rebuild with `package:mac --dir`, then re-run the smoke test on that Intel
      Mac, before anything is published.
   3. If the failure is on the Developer ID build only, check whether
      `disable-library-validation` is the entitlement it needs, and record which.
   4. Note the change in the release's draft notes. Never add an entitlement
      without its reason written in the plist.

### Windows

1. **Code-signing certificate.** An OV or EV code-signing certificate for En
   Dash Consulting from a public CA. Unsigned builds work, but SmartScreen
   warns on every download until a signed build earns reputation.

   **Decide first how the key is held.** Since June 2023 a CA issues a public
   code-signing certificate only with its private key on hardware: a USB token
   or a cloud HSM. So a new certificate normally cannot be exported as a
   `.pfx`. `package-win.mjs` signs with whatever certificate the Windows
   certificate store holds under `NDX_DESKTOP_WIN_SIGN_THUMBPRINT`, so it works
   with a `.pfx` and with a cloud HSM whose tool registers the certificate in
   that store (DigiCert KeyLocker and SSL.com eSigner both do). The workflow's
   **Import the code-signing certificate** step imports a `.pfx`. For a cloud
   HSM, replace that step with the provider's setup, and keep its output: the
   thumbprint. Azure Artifact Signing signs through its own signtool plug-in
   instead, and would need `package-win.mjs` changed.
2. **Environment secrets** in `desktop-release`, for the `.pfx` route:

   | Secret | Value |
   |--------|-------|
   | `WINDOWS_CERTIFICATE_PFX_BASE64` | `base64 -w0 certificate.pfx` (or `[Convert]::ToBase64String([IO.File]::ReadAllBytes("certificate.pfx"))`) |
   | `WINDOWS_CERTIFICATE_PASSWORD` | the `.pfx` password |

   Until they exist, run the workflow with `platforms: mac`. A run that
   includes Windows fails without them, before it checks out anything.
3. **First signed build.** Download the win32-x64 zip from the draft onto a
   Windows PC that has never had the app, unzip it, and run
   `n-dx Desktop.exe`. Check its Properties > Digital Signatures and the
   SmartScreen prompt.

Rotate credentials by replacing the secret. Revoking a certificate in the
developer portal invalidates every app signed with it, including installed
copies, so let a certificate expire rather than revoke it, unless its key
has leaked.

## Release steps

1. Merge a changeset that bumps `@n-dx/desktop`, then the Version Packages PR
   that applies it. `packages/desktop/package.json` on `main` now has the new
   version.
2. Under Actions > **Desktop release** > Run workflow, choose `main` and the
   platforms. A reviewer approves the `desktop-release` deployment.
3. The **mac** job:
   1. fails, naming every missing secret, before it checks out anything;
   2. refuses a version that has already been released;
   3. typechecks, tests and builds `@n-dx/desktop`, then builds the standalone
      `ndx` for both architectures. Everything that builds or installs runs
      here, before any key exists, so no build or dependency code can reach it;
   4. imports the certificate into a temporary keychain and checks that it is
      the named identity;
   5. builds and signs both apps with the hardened runtime, taking that `ndx`
      (`package:mac --dir --reuse-ndx`);
   6. notarizes each app, staples it, makes the zip and dmg from the stapled
      app (`package:mac --archive`), then notarizes and staples each dmg. The
      App Store Connect key is on disk only while `notarytool` runs. If
      Apple returns any status but `Accepted`, the job prints Apple's log and
      stops;
   7. checks the sealed n-dx runtime in every artifact
      (`scripts/sealed-runtime.mjs --check --require-run`): it must be the
      payload `Contents/MacOS/ndx` was built with, byte for byte, and running
      that signed ndx (the x64 one under Rosetta, so a missing entitlement fails
      here and not on a user's Mac) must use only it, refuse a script from
      outside the bundle, and write no runtime cache; then checks every zip and dmg, and the app inside each, for Electron's
      RunAsNode, `NODE_OPTIONS` and `--inspect` fuses being off
      (`electron-fuses.mjs --check`), and with
      `codesign --verify --deep --strict` (`--strict` for the dmg),
      `spctl --assess` (which must report `source=Notarized Developer ID`) and
      `xcrun stapler validate`;
   8. uploads both dmgs, both zips and their checksums as a workflow artifact;
   9. deletes the keychain and the key files whatever happened.

   The **windows** job:
   1. fails, naming every missing secret, before it checks out anything;
   2. refuses a version that has already been released;
   3. typechecks, tests and builds `@n-dx/desktop`, then builds the standalone
      `ndx` for both architectures, all before the key exists;
   4. imports the certificate into the runner user's store and checks that it
      is valid for code signing and not about to expire;
   5. builds both apps around that `ndx` and signs every executable in them
      with SHA-256 and a timestamp (`package-win.mjs --reuse-ndx`), each
      verified with `signtool verify`;
   6. unpacks each zip, checks that Electron's RunAsNode, `NODE_OPTIONS` and
      `--inspect` fuses are off, and checks every `.exe` in it with
      `Get-AuthenticodeSignature`: valid, signed by that certificate, and
      timestamped;
   7. uploads both zips and their checksums as a workflow artifact;
   8. removes the certificate and the key file whatever happened.

   The **publish** job runs only when every chosen platform's job succeeded.
   It checks the checksums again and creates the draft prerelease
   `desktop-v<version>` from the workflow's commit, with every file and one
   `SHA256SUMS.txt`. Nothing is published before this step.
4. Open the draft. Install the dmg for your architecture on a clean Mac, and
   check that it opens without a security prompt beyond the usual "downloaded
   from the internet" one. On Windows, unzip the win32-x64 zip and run
   `n-dx Desktop.exe`.
5. Publish the draft. Keep **Set as a pre-release** ticked, and leave **Set as
   the latest release** unticked. Publishing creates the tag.
6. Offer the update (below). Installed apps see nothing until you do.

A failed run publishes nothing, and you can simply run it again. If a draft
was created but is wrong, delete the draft before you run it again.

## Offering an update

Installed apps read `https://docs.n-dx.dev/desktop/darwin-arm64.json`,
`darwin-x64.json`, `win32-x64.json` and `win32-arm64.json`, built from
`docs/public/desktop/` in this repository. Squirrel.Mac's static JSON format;
the app offers the version in `currentRelease` when it is newer than its own.
The Mac app holds new runs, waits until no agent run is in progress (and, in
"Ask Me First" mode, for the user's yes), downloads through Squirrel, stops
its own hub with `ndx hub stop --for-update`, installs and relaunches; the new
app runs `ndx hub start`, which resumes the queue (README, "Updates"). A Mac
user may therefore take hours to pick a release up. The Windows app opens the release's zip in the
browser and tells the user to replace the app's folder with it: there is no
Windows installer, so nothing can update the app in place. Until the first
signed release no feed is committed, and the app treats the 404 as "no update".

1. After the release is published (step 5), on a branch from `main`:

   ```sh
   node packages/desktop/scripts/update-feed.mjs --version=<version> --notes="<one or two plain sentences>"
   ```

   It writes every feed, each pointing at the `.zip` the workflow attached to
   `desktop-v<version>` (`n-dx-Desktop-<version>-<arch>.zip` and
   `n-dx-Desktop-<version>-win32-<arch>.zip`; pass `--arm64=`, `--x64=`,
   `--win32-x64=` or `--win32-arm64=` only if the names differ). For a release
   without one system's build, pass `--platforms=darwin` or `--platforms=win32`:
   never offer a download that does not exist. The notes are shown as plain text.
2. Check that every download URL in the files answers (a `HEAD` request
   redirects to GitHub's asset storage), then merge. The docs workflow
   publishes the site; the files are live once it finishes.
3. On a Mac that has the previous version, choose **Check for Updates…**,
   then **Update now** in the sidebar; with no run in progress it installs and
   the hub comes back with its queue. On Windows, the same menu item opens the
   zip in the browser.

The app accepts only a `https://github.com/en-dash-consulting/n-dx/releases/download/desktop-v<version>/<name>.zip`
URL for the version in the feed, so a feed edited by hand any other way is
refused, quietly for automatic checks.

## Withdrawing an update

Squirrel installs only a build signed by the same team, but it cannot take an
update back from a Mac that already has it.

1. **Stop offering it.** Run `update-feed.mjs` again with the last good
   version and merge. No one else is offered the bad version. This downgrades
   no one: the app never offers a version older than its own. A Mac downloads
   only at a quiet moment and installs straight after, so few hold a download
   long; one that has it installs it the next time the app quits.
2. **Ship a fix for those who have it.** Release a higher version (a patch
   bump, with the fix or a revert) and offer that. The bad release can stay
   published or be deleted; deleting it breaks only its own download links.

## Unsigned preview

`.github/workflows/desktop-preview.yml` builds an Apple silicon preview
without any Apple credential and drafts it as a prerelease. Start it by hand
from `main` (**Actions → Desktop preview → Run workflow**). It reads no secret,
but its jobs run in the `desktop-release` environment, so a reviewer approves
them.

1. It refuses a version whose `desktop-v<version>` tag or published release
   exists, as the signed release does, and stops if either lookup fails. The
   build job's read-only token cannot see draft releases, so an existing
   draft is refused only by the publish step, after the build and the
   attestation have run: delete a stale draft before you start a new run.
2. It typechecks, tests and builds `@n-dx/desktop`, then runs
   `package:mac --arch=arm64` ad-hoc signed (no `NDX_DESKTOP_SIGN_IDENTITY`,
   not notarized).
3. On the app in the zip and in the dmg it runs `sealed-runtime.mjs --check
   --require-run`, `electron-fuses.mjs --check` and `codesign --verify --deep
   --strict`, then `tests/smoke/desktop.smoke.mjs` on the zip's app.
4. It names the files `n-dx-Desktop-<version>-arm64-unsigned.dmg|zip`, writes
   `SHA256SUMS.txt`. A separate `attest` job, the only one that can sign and
   one that runs no project code, downloads them, requires exactly those two
   files, each listed once in `SHA256SUMS.txt` and nothing else beside it,
   checks them and attests their build provenance. Anyone can check a download
   with `gh attestation verify <file> --repo en-dash-consulting/n-dx
   --signer-workflow en-dash-consulting/n-dx/.github/workflows/desktop-preview.yml
   --source-ref refs/heads/main --deny-self-hosted-runners`. Leave none of the
   flags out: `--repo` alone also accepts an attestation that any workflow on
   any branch of the repository made, which anyone with push access can do.
5. After the same file check, it creates a **draft** prerelease
   `desktop-v<version>` of those two files and `SHA256SUMS.txt`, titled
   "n-dx Desktop <version> (unsigned preview, Apple silicon)", never Latest.
   The notes say it is unsigned and not notarized and link
   https://docs.n-dx.dev/desktop/, which explains how to open it. Review the
   draft and publish it only after an explicit yes.

Do not run `update-feed.mjs` for a preview. The feed lists signed releases
only: it names the signed zip, which a preview release does not have, and a
signed copy would be offered an ad-hoc build Squirrel refuses. A preview
therefore learns of signed releases through the feed, never of a newer
preview; its **Check for Updates…** says so and points at
https://docs.n-dx.dev/desktop/, where previews are listed.

A preview takes the version's tag, so the signed release of that version needs
a version bump first.

## Building without credentials

`pnpm --filter @n-dx/desktop package:mac` builds an ad-hoc signed app that
runs on Apple silicon but cannot be distributed. To run the workflow's two
halves locally, run `package:mac --dir`, then `node scripts/package-mac.mjs --archive`
(with `NDX_DESKTOP_SIGN_IDENTITY` set for a signed dmg).

On Windows, `pnpm --filter @n-dx/desktop package:win` builds unsigned zips for
x64 and arm64 in `release/`. Add `--arch=x64 --dir` to stop at the app folder,
then run `node tests/smoke/desktop.smoke.mjs --app="release/win32-x64/n-dx Desktop"`.
With `NDX_DESKTOP_WIN_SIGN_THUMBPRINT` set to a certificate in your store, it
signs as the workflow does (signtool from the Windows SDK, or
`NDX_DESKTOP_SIGNTOOL`). The first build downloads rcedit once into the temp
folder and refuses it unless its SHA-256 matches the pin in
`scripts/package-win-model.mjs`.
