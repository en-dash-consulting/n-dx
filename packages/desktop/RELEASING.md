# Releasing n-dx Desktop for macOS

`.github/workflows/desktop-release.yml` builds both architectures, then signs,
notarizes and staples them, verifies them, and attaches them to a **draft**
GitHub release. You start it by hand from `main`. It is separate from the npm
release (`release.yml`), so a signing problem never holds up `@n-dx/core`.

## Version scheme

- `@n-dx/desktop` is private and **outside** the fixed version group in
  `.changeset/config.json`. It has its own semver line, and nothing else moves
  it. An npm release leaves it alone, and a desktop release leaves npm alone.
- Bump it with a changeset that names `@n-dx/desktop` (patch by default, as for
  every package). `pnpm version-packages` raises `packages/desktop/package.json`
  and writes `packages/desktop/CHANGELOG.md`. Changesets creates no tag and no
  npm release for a private package.
- That version is the app's `CFBundleShortVersionString` and `CFBundleVersion`,
  part of each artifact's name (`n-dx-Desktop-<version>-<arch>.dmg|zip`), and
  the release tag: **`desktop-v<version>`**. The workflow refuses a version
  whose tag or release (including a draft) already exists.
- The update feed compares this version, so it must only go up. A Developer ID
  build carries `ndxDesktop.releaseSigned` in its generated `package.json`;
  only a build without it reads the `NDX_DESKTOP_UPDATE_FEED` test feed.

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
   password manager.
5. **First signed build.** Run the release (below) and install the dmg on a Mac
   that has never seen the app. `build/entitlements.mac.plist` grants only
   `allow-jit`.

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

Rotate credentials by replacing the secret. Revoking a certificate in the
developer portal invalidates every app signed with it, including installed
copies, so let a certificate expire rather than revoke it, unless its key
has leaked.

## Release steps

1. Merge a changeset that bumps `@n-dx/desktop`, then the Version Packages PR
   that applies it. `packages/desktop/package.json` on `main` now has the new
   version.
2. Under Actions > **Desktop release** > Run workflow, choose `main`. A reviewer
   approves the `desktop-release` deployment.
3. The job:
   1. fails, naming every missing secret, before it checks out anything;
   2. refuses a version that has already been released;
   3. typechecks, tests and builds `@n-dx/desktop`;
   4. imports the certificate into a temporary keychain and checks that it is
      the named identity;
   5. builds and signs both apps with the hardened runtime
      (`package:mac --dir`);
   6. notarizes each app, staples it, makes the zip and dmg from the stapled
      app (`package:mac --archive`), then notarizes and staples each dmg. If
      Apple returns any status but `Accepted`, the job prints Apple's log and
      stops;
   7. checks every zip and dmg, and the app inside each, with
      `codesign --verify --deep --strict` (`--strict` for the dmg),
      `spctl --assess` (which must report `source=Notarized Developer ID`) and
      `xcrun stapler validate`;
   8. creates the draft prerelease `desktop-v<version>` from the workflow's
      commit, attaching both dmgs, both zips and `SHA256SUMS.txt`. Nothing is
      published before this step, and a failure in any earlier step skips it.
   9. deletes the keychain and the key files whatever happened.
4. Open the draft. Install the dmg for your architecture on a clean Mac, and
   check that it opens without a security prompt beyond the usual "downloaded
   from the internet" one.
5. Publish the draft. Keep **Set as a pre-release** ticked, and leave **Set as
   the latest release** unticked. Publishing creates the tag.
6. Offer the update (below). Installed apps see nothing until you do.

A failed run publishes nothing, and you can simply run it again. If a draft
was created but is wrong, delete the draft before you run it again.

## Offering an update

Installed apps read `https://docs.n-dx.dev/desktop/darwin-arm64.json` and
`darwin-x64.json`, built from `docs/public/desktop/` in this repository.
Squirrel.Mac's static JSON format; the app offers the version in
`currentRelease` when it is newer than its own and downloads only after the
user agrees. Until the first signed release no feed is committed, and the app
treats the 404 as "no update".

1. After the release is published (step 5), on a branch from `main`:

   ```sh
   node packages/desktop/scripts/update-feed.mjs --version=<version> --notes="<one or two plain sentences>"
   ```

   It writes both feeds, each pointing at the `.zip` the workflow attached to
   `desktop-v<version>` (`n-dx-Desktop-<version>-<arch>.zip`; pass
   `--arm64=`/`--x64=` only if the names differ). The notes are shown as
   plain text.
2. Check that both download URLs in the files answer (a `HEAD` request
   redirects to GitHub's asset storage), then merge. The docs workflow
   publishes the site; the files are live once it finishes.
3. On a Mac that has the previous version, choose **Check for Updates…** and
   install it.

The app accepts only a `https://github.com/en-dash-consulting/n-dx/releases/download/desktop-v<version>/<name>.zip`
URL for the version in the feed, so a feed edited by hand any other way is
refused, quietly for automatic checks.

## Withdrawing an update

Squirrel installs only a build signed by the same team, but it cannot take an
update back from a Mac that already has it.

1. **Stop offering it.** Run `update-feed.mjs` again with the last good
   version and merge. No one else is offered the bad version. This downgrades
   no one: the app never offers a version older than its own. A Mac that has
   already downloaded it installs it the next time the app quits.
2. **Ship a fix for those who have it.** Release a higher version (a patch
   bump, with the fix or a revert) and offer that. The bad release can stay
   published or be deleted; deleting it breaks only its own download links.

## Building without credentials

`pnpm --filter @n-dx/desktop package:mac` builds an ad-hoc signed app that
runs on Apple silicon but cannot be distributed. To run the workflow's two
halves locally, run `package:mac --dir`, then `node scripts/package-mac.mjs --archive`
(with `NDX_DESKTOP_SIGN_IDENTITY` set for a signed dmg).
