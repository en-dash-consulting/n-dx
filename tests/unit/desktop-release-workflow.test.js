/**
 * The desktop release workflow: started by hand from main only, Apple and
 * Windows credentials only inside the protected environment and only in the
 * job that signs for that system, a failure in any chosen platform's job stops
 * publishing, and the npm release never sees desktop tags.
 *
 * Read as text, like release-validation.test.js: there is no YAML dependency at the root.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "../..");
const read = (path) => readFileSync(join(ROOT, path), "utf8").replace(/\r\n/g, "\n");
const workflow = read(".github/workflows/desktop-release.yml");
const npmRelease = read(".github/workflows/release.yml");
const releasing = read("packages/desktop/RELEASING.md");

const APPLE_SECRETS = [
  "APPLE_CERTIFICATE_P12_BASE64",
  "APPLE_CERTIFICATE_PASSWORD",
  "APPLE_SIGNING_IDENTITY",
  "APPLE_API_KEY_P8_BASE64",
  "APPLE_API_KEY_ID",
  "APPLE_API_ISSUER_ID",
];
const WINDOWS_SECRETS = ["WINDOWS_CERTIFICATE_PFX_BASE64", "WINDOWS_CERTIFICATE_PASSWORD"];
const SECRETS = [...APPLE_SECRETS, ...WINDOWS_SECRETS];
const secretsIn = (text) => new Set([...text.matchAll(/secrets\.(\w+)/g)].map(([, name]) => name));

/** Top-level block `name:` → its text without comment lines, up to the next top-level key. */
function topLevel(text, name) {
  const match = new RegExp(`^${name}:(.*)\\n((?:(?:[ #].*)?\\n)*)`, "m").exec(text);
  if (!match) throw new Error(`no top-level ${name}:`);
  const body = match[2].split("\n").filter((line) => !line.trimStart().startsWith("#"));
  return match[1] + "\n" + body.join("\n");
}

/** Job name → its body (two-space job headers under `jobs:`). */
const jobs = Object.fromEntries(
  [...topLevel(workflow, "jobs").matchAll(/^ {2}([\w-]+):\n((?:(?! {2}[\w-]+:\n)(?:.*)\n?)*)/gm)].map(([, name, body]) => [name, body]),
);

/** Steps of a job as `{ name, text }`, in order. */
function steps(body) {
  return body
    .split(/^ {6}- /m)
    .slice(1)
    .map((text) => ({ name: /^name: (.+)$/m.exec(text)?.[1] ?? "", text }));
}

/** The body of every `run:` script in the file (block or inline). */
function runScripts(text) {
  const out = [];
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    const m = /^(\s*)(?:- )?run: (.*)$/.exec(line);
    if (!m) return;
    if (m[2] !== "|") return void out.push(m[2]);
    const indent = m[1].length;
    const body = [];
    for (const next of lines.slice(i + 1)) {
      if (next.trim() !== "" && next.length - next.trimStart().length <= indent) break;
      body.push(next);
    }
    out.push(body.join("\n"));
  });
  return out;
}

describe("desktop release workflow", () => {
  it("starts only by hand, choosing the platforms, and grants nothing at file level", () => {
    const on = topLevel(workflow, "on");
    expect(on.trim().split("\n")[0]).toBe("workflow_dispatch:");
    expect(on).toMatch(/^ {6}platforms:\n(?: {8}.*\n)*? {8}options: \[mac-and-windows, mac, windows\]\n/m);
    expect(on).toMatch(/^ {8}default: mac-and-windows$/m);
    expect(workflow).not.toMatch(/pull_request|push:|schedule:|workflow_run:|workflow_call:/);
    expect(workflow).toMatch(/^permissions: \{\}$/m);
  });

  it("has exactly the guard, one signing job per system and one publish job", () => {
    expect(Object.keys(jobs)).toEqual(["guard", "mac", "windows", "publish"]);
  });

  it("refuses any ref but main before a credentialed job, and repeats the check on each", () => {
    expect(jobs.guard).toMatch(/^ {4}permissions: \{\}$/m);
    expect(jobs.guard).not.toMatch(/secrets\.|environment:/);
    expect(jobs.guard).toContain('if [ "$REF" != "refs/heads/main" ]; then');
    expect(jobs.mac).toMatch(/^ {4}needs: guard$/m);
    expect(jobs.windows).toMatch(/^ {4}needs: guard$/m);
    expect(jobs.mac).toMatch(/^ {4}if: github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/main' && inputs\.platforms != 'windows'$/m);
    expect(jobs.windows).toMatch(/^ {4}if: github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/main' && inputs\.platforms != 'mac'$/m);
    expect(jobs.publish).toContain("github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'");
  });

  it("reads each system's credentials only in its own job, inside the desktop-release environment, which cannot publish", () => {
    for (const job of ["mac", "windows", "publish"]) expect(jobs[job], job).toMatch(/^ {4}environment: desktop-release$/m);
    for (const job of ["mac", "windows"]) expect(jobs[job], job).toMatch(/^ {4}permissions:\n(?: {6}#.*\n)* {6}contents: read\n(?! {6}\w)/m);
    expect([...secretsIn(workflow)].sort()).toEqual([...SECRETS].sort());
    expect([...secretsIn(jobs.mac)].sort()).toEqual([...APPLE_SECRETS].sort());
    expect([...secretsIn(jobs.windows)].sort()).toEqual([...WINDOWS_SECRETS].sort());
    expect(jobs.guard).not.toContain("secrets.");
    expect(jobs.publish).not.toContain("secrets.");
  });

  it("builds everything, the standalone ndx included, before the signing key exists", () => {
    for (const [job, imports, targets, pack] of [
      ["mac", "Import the Developer ID certificate", "darwin-arm64,darwin-x64", "package-mac.mjs --dir"],
      ["windows", "Import the code-signing certificate", "win-x64,win-arm64", "package-win.mjs"],
    ]) {
      const names = steps(jobs[job]).map((s) => s.name);
      const build = names.indexOf("Build the standalone ndx for both architectures");
      const key = names.indexOf(imports);
      expect(build, job).toBeGreaterThan(names.indexOf("Install dependencies"));
      expect(build, job).toBeLessThan(key);
      expect(steps(jobs[job])[build].text).toContain(`node scripts/build-exe.mjs --target=${targets}`);
      // With the key in place, packaging only takes the ndx already built; without --reuse-ndx it would run build-exe again.
      const after = steps(jobs[job]).slice(key + 1).flatMap((s) => runScripts(s.text));
      const packaging = after.filter((script) => script.includes(pack));
      expect(packaging.length, job).toBeGreaterThan(0);
      for (const script of packaging) expect(script, job).toContain("--reuse-ndx");
      for (const script of after) expect(script, job).not.toMatch(/build-exe|pnpm (install|build|deploy)|pnpm --filter/);
    }
  });

  it("keeps the App Store Connect key on disk only around each notarytool call", () => {
    const withKey = steps(jobs.mac).filter((s) => s.text.includes("secrets.APPLE_API_KEY_P8_BASE64")).map((s) => s.name);
    expect(withKey).toEqual(["Check every credential is present", "Notarize and staple"]);
    const notarize = steps(jobs.mac).find((s) => s.name === "Notarize and staple").text;
    expect(notarize).toContain(`trap 'rm -f "$key"' EXIT`);
    const fn = notarize.slice(notarize.indexOf("notarize() {"), notarize.indexOf("\n          }\n"));
    // Written first thing in the function, removed last, so `package-mac.mjs --archive` between the calls never runs beside it.
    expect(fn.indexOf('base64 --decode > "$key"')).toBeGreaterThan(0);
    expect(fn.indexOf('base64 --decode > "$key"')).toBeLessThan(fn.indexOf("notarytool submit"));
    expect(fn.trimEnd().endsWith('rm -f "$key"')).toBe(true);
    expect(notarize.slice(0, notarize.indexOf("notarize() {"))).not.toContain("base64 --decode");
  });

  it("checks the sealed runtime and runs the signed ndx in every Mac artifact, never skipping the x64 one", () => {
    const mac = steps(jobs.mac).find((s) => s.name === "Verify signatures, Gatekeeper and tickets").text;
    // sealed-runtime.mjs runs the x64 ndx under Rosetta; --require-run fails instead of skipping it.
    expect(mac).toContain('node packages/desktop/scripts/sealed-runtime.mjs --check "$app" --require-run');
  });

  it("checks the fuses of the app in every artifact it ships", () => {
    const mac = steps(jobs.mac).find((s) => s.name === "Verify signatures, Gatekeeper and tickets").text;
    expect(mac).toContain('electron-fuses.mjs --check "$app/Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework"');
    expect(mac.indexOf("electron-fuses.mjs --check")).toBeLessThan(mac.indexOf("check_app \"$dir"));
    const win = steps(jobs.windows).find((s) => s.name === "Verify Authenticode signatures").text;
    expect(win).toMatch(/electron-fuses\.mjs --check .*"n-dx Desktop\.exe"/);
    expect(win).toContain("if ($LASTEXITCODE -ne 0)");
  });

  it("restores no dependency cache into a job that holds credentials", () => {
    for (const job of ["mac", "windows", "publish"]) {
      expect(jobs[job], job).not.toMatch(/^\s*cache:|actions\/cache@/m);
      if (jobs[job].includes("actions/setup-node@")) expect(jobs[job], job).toContain("package-manager-cache: false");
    }
  });

  it("checks every credential first, before checkout or any build", () => {
    for (const [job, names, title] of [
      ["mac", APPLE_SECRETS, "Check every credential is present"],
      ["windows", WINDOWS_SECRETS, "Check every Windows credential is present"],
    ]) {
      const [first, second] = steps(jobs[job]);
      expect(first.name, job).toBe(title);
      for (const name of names) {
        expect(first.text).toContain(`${name}: \${{ secrets.${name} }}`);
        expect(first.text).toMatch(new RegExp(`for name in [^;]*\\b${name}\\b`));
      }
      expect(first.text).toContain("::error::Secret $name is not set");
      expect(first.text).toContain("exit 1");
      expect(second.name, job).toBe("Checkout");
    }
  });

  it("pins every action by commit SHA and passes values into scripts only through env", () => {
    const uses = [...workflow.matchAll(/uses: (\S+)/g)].map(([, ref]) => ref);
    expect(uses.length).toBeGreaterThan(0);
    for (const ref of uses) expect(ref).toMatch(/@[0-9a-f]{40}$/);
    for (const script of runScripts(workflow)) expect(script).not.toContain("${{");
  });

  it("notarizes, staples and verifies before handing the Mac files on, with no way past a failure", () => {
    const names = steps(jobs.mac).map((s) => s.name);
    const at = (name) => {
      const i = names.indexOf(name);
      expect(i, name).toBeGreaterThanOrEqual(0);
      return i;
    };
    expect(at("Build and sign the apps")).toBeLessThan(at("Notarize and staple"));
    expect(at("Notarize and staple")).toBeLessThan(at("Verify signatures, Gatekeeper and tickets"));
    expect(at("Verify signatures, Gatekeeper and tickets")).toBeLessThan(at("Upload the Mac artifacts"));
    expect(workflow).not.toMatch(/continue-on-error/);
    const always = steps(jobs.mac).filter((s) => /if: (always|failure|!cancelled)\(/.test(s.text));
    expect(always.map((s) => s.name)).toEqual(["Remove the keychain and key files"]);
    expect(jobs.mac).toMatch(/^ {8}shell: bash$/m); // bash -eo pipefail
  });

  it("signs and verifies every Windows executable before handing the files on, and removes the certificate whatever happened", () => {
    const list = steps(jobs.windows);
    const names = list.map((s) => s.name);
    const at = (name) => {
      const i = names.indexOf(name);
      expect(i, name).toBeGreaterThanOrEqual(0);
      return i;
    };
    expect(at("Import the code-signing certificate")).toBeLessThan(at("Build and sign the apps"));
    expect(at("Build and sign the apps")).toBeLessThan(at("Verify Authenticode signatures"));
    expect(at("Verify Authenticode signatures")).toBeLessThan(at("Upload the Windows artifacts"));
    const always = list.filter((s) => /if: (always|failure|!cancelled)\(/.test(s.text));
    expect(always.map((s) => s.name)).toEqual(["Remove the certificate"]);
    const imported = list.find((s) => s.name === "Import the code-signing certificate").text;
    expect(imported).toContain("Cert:\\CurrentUser\\My");
    expect(imported).toContain('"1.3.6.1.5.5.7.3.3"'); // code-signing EKU
    expect(imported).toContain("Remove-Item $pfx -Force");
    const build = list.find((s) => s.name === "Build and sign the apps").text;
    expect(build).toContain("NDX_DESKTOP_WIN_SIGN_THUMBPRINT: ${{ steps.certificate.outputs.thumbprint }}");
    expect(build).not.toMatch(/PASSWORD|PFX/);
    const verify = list.find((s) => s.name === "Verify Authenticode signatures").text;
    expect(verify).toContain("Get-AuthenticodeSignature");
    expect(verify).toContain('$sig.Status -ne "Valid"');
    expect(verify).toContain("$sig.SignerCertificate.Thumbprint -ne $env:THUMBPRINT");
    expect(verify).toContain("-not $sig.TimeStamperCertificate");
    expect(verify).toContain("if ($count -ne 2)");
    expect(verify).toContain('-like "*\\resources\\ndx\\ndx.exe"'); // the built-in n-dx ships in every zip
    for (const step of list.filter((s) => /shell: pwsh/.test(s.text) && s.name !== "Remove the certificate")) {
      expect(step.text, step.name).toContain('$ErrorActionPreference = "Stop"');
    }
  });

  it("publishes once, only after every chosen platform succeeded", () => {
    expect(jobs.publish).toMatch(/^ {4}needs: \[guard, mac, windows\]$/m);
    expect(jobs.publish).toContain("needs.guard.result == 'success'");
    expect(jobs.publish).toContain("(needs.mac.result == 'success' || (needs.mac.result == 'skipped' && inputs.platforms == 'windows'))");
    expect(jobs.publish).toContain("(needs.windows.result == 'success' || (needs.windows.result == 'skipped' && inputs.platforms == 'mac'))");
    expect(jobs.publish).toMatch(/^ {4}permissions:\n(?: {6}#.*\n)* {6}contents: write\n(?! {6}\w)/m);
    const names = steps(jobs.publish).map((s) => s.name);
    expect(names.filter((n) => /release/i.test(n))).toEqual(["Read the desktop version and refuse one already released", "Create the draft release"]);
    expect(names.indexOf("Download the signed artifacts")).toBeLessThan(names.indexOf("Create the draft release"));
    expect(workflow.match(/gh release create/g)).toHaveLength(1);
    expect(jobs.publish).toContain("sha256sum --check --strict SHA256SUMS.txt");
    expect(steps(jobs.publish).filter((s) => /if: (always|failure)\(/.test(s.text))).toEqual([]);
  });

  it("runs the three Apple checks on every artifact", () => {
    const verify = steps(jobs.mac).find((s) => s.name === "Verify signatures, Gatekeeper and tickets").text;
    expect(verify).toContain("codesign --verify --deep --strict");
    expect(verify).toContain("spctl --assess --type execute");
    expect(verify).toContain("spctl --assess --type open");
    expect(verify).toContain("xcrun stapler validate");
    expect(verify).toContain('grep -q "source=Notarized Developer ID"');
    expect(verify).toContain('codesign --verify --strict --verbose=2 "$app/Contents/MacOS/ndx"'); // the built-in n-dx ships in every app
    const notarize = steps(jobs.mac).find((s) => s.name === "Notarize and staple").text;
    expect(notarize).toContain('if [ "$status" != "Accepted" ]; then');
    expect(notarize).toContain("xcrun stapler staple");
    // The app is stapled before it is archived, so the update zip carries its ticket.
    expect(notarize.indexOf('xcrun stapler staple "$app"')).toBeLessThan(notarize.indexOf("package-mac.mjs --archive"));
  });

  it("publishes a draft prerelease tagged desktop-v<version>, never Latest", () => {
    const publish = steps(jobs.publish).find((s) => s.name === "Create the draft release").text;
    expect(publish).toContain("--draft --prerelease --latest=false");
    expect(publish).toContain("TAG: ${{ steps.version.outputs.tag }}");
    expect(workflow).toContain('tag="desktop-v$version"');
  });
});

describe("the npm release ignores desktop tags", () => {
  it("release.yml runs on pushes to main and by hand, never on a tag", () => {
    expect(topLevel(npmRelease, "on")).toMatch(/^ {2}push:\n {4}branches: \[main\]\n/m);
    expect(topLevel(npmRelease, "on")).not.toMatch(/tags|release:/);
  });

  it("its verifier checks only @n-dx/<pkg>@<version> tags for its listed packages, never desktop", () => {
    const lists = [...npmRelease.matchAll(/PACKAGES: "([^"]+)"/g)].map(([, list]) => list.split(" "));
    expect(lists.length).toBeGreaterThan(0);
    for (const list of lists) expect(list).not.toContain("desktop");
    const verifier = read("scripts/verify-release-sync.mjs");
    expect(verifier).toContain("tag: `${SCOPE}/${pkg}@${version}`");
    expect(npmRelease).not.toContain("desktop-v");
  });

  it("keeps @n-dx/desktop out of the fixed version group", () => {
    const config = JSON.parse(read(".changeset/config.json"));
    expect(config.fixed.flat()).not.toContain("@n-dx/desktop");
    expect(JSON.parse(read("packages/desktop/package.json")).private).toBe(true);
  });
});

describe("packages/desktop/RELEASING.md", () => {
  it("names every secret the workflow reads, the environment and the tag", () => {
    for (const name of SECRETS) expect(releasing).toContain(`\`${name}\``);
    expect(releasing).toContain("`desktop-release`");
    expect(releasing).toContain("desktop-v<version>");
  });
});
