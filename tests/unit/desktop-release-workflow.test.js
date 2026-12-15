/**
 * The Mac app's release workflow: started by hand from main only, Apple
 * credentials only inside the protected environment, a failure anywhere before
 * the release step stops publishing, and the npm release never sees desktop tags.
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

const SECRETS = [
  "APPLE_CERTIFICATE_P12_BASE64",
  "APPLE_CERTIFICATE_PASSWORD",
  "APPLE_SIGNING_IDENTITY",
  "APPLE_API_KEY_P8_BASE64",
  "APPLE_API_KEY_ID",
  "APPLE_API_ISSUER_ID",
];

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
  it("starts only by hand and grants nothing at file level", () => {
    expect(topLevel(workflow, "on").trim()).toBe("workflow_dispatch:");
    expect(workflow).not.toMatch(/pull_request|push:|schedule:|workflow_run:|workflow_call:/);
    expect(workflow).toMatch(/^permissions: \{\}$/m);
  });

  it("refuses any ref but main before the credentialed job, and repeats the check on it", () => {
    expect(jobs.guard).toMatch(/^ {4}permissions: \{\}$/m);
    expect(jobs.guard).not.toMatch(/secrets\.|environment:/);
    expect(jobs.guard).toContain('if [ "$REF" != "refs/heads/main" ]; then');
    expect(jobs.release).toMatch(/^ {4}needs: guard$/m);
    expect(jobs.release).toMatch(/^ {4}if: github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/main'$/m);
  });

  it("reads Apple credentials only in the release job, inside the desktop-release environment", () => {
    expect(jobs.release).toMatch(/^ {4}environment: desktop-release$/m);
    expect(jobs.release).toMatch(/^ {4}permissions:\n(?: {6}#.*\n)* {6}contents: write\n(?! {6}\w)/m);
    const used = new Set([...workflow.matchAll(/secrets\.(\w+)/g)].map(([, name]) => name));
    expect([...used].sort()).toEqual([...SECRETS].sort());
    for (const [name, body] of Object.entries(jobs)) if (name !== "release") expect(body).not.toContain("secrets.");
  });

  it("checks every credential first, before checkout or any build", () => {
    const [first, second] = steps(jobs.release);
    expect(first.name).toBe("Check every credential is present");
    for (const name of SECRETS) {
      expect(first.text).toContain(`${name}: \${{ secrets.${name} }}`);
      expect(first.text).toMatch(new RegExp(`for name in [^;]*\\b${name}\\b`));
    }
    expect(first.text).toContain("::error::Secret $name is not set");
    expect(first.text).toContain("exit 1");
    expect(second.name).toBe("Checkout");
  });

  it("pins every action by commit SHA and passes values into scripts only through env", () => {
    const uses = [...workflow.matchAll(/uses: (\S+)/g)].map(([, ref]) => ref);
    expect(uses.length).toBeGreaterThan(0);
    for (const ref of uses) expect(ref).toMatch(/@[0-9a-f]{40}$/);
    for (const script of runScripts(workflow)) expect(script).not.toContain("${{");
  });

  it("notarizes, staples and verifies before the only step that publishes, with no way past a failure", () => {
    const names = steps(jobs.release).map((s) => s.name);
    const at = (name) => {
      const i = names.indexOf(name);
      expect(i, name).toBeGreaterThanOrEqual(0);
      return i;
    };
    const publish = at("Create the draft release");
    expect(at("Build and sign the apps")).toBeLessThan(at("Notarize and staple"));
    expect(at("Notarize and staple")).toBeLessThan(at("Verify signatures, Gatekeeper and tickets"));
    expect(at("Verify signatures, Gatekeeper and tickets")).toBeLessThan(publish);
    expect(names.filter((n) => /release/i.test(n))).toEqual(["Read the desktop version and refuse one already released", "Create the draft release"]);
    expect(workflow.match(/gh release create/g)).toHaveLength(1);
    expect(workflow).not.toMatch(/continue-on-error/);
    // Only the cleanup after publishing runs whatever happened.
    const always = steps(jobs.release).filter((s) => /if: (always|failure|!cancelled)\(/.test(s.text));
    expect(always.map((s) => s.name)).toEqual(["Remove the keychain and key files"]);
    expect(jobs.release).toMatch(/^ {8}shell: bash$/m); // bash -eo pipefail
  });

  it("runs the three Apple checks on every artifact", () => {
    const verify = steps(jobs.release).find((s) => s.name === "Verify signatures, Gatekeeper and tickets").text;
    expect(verify).toContain("codesign --verify --deep --strict");
    expect(verify).toContain("spctl --assess --type execute");
    expect(verify).toContain("spctl --assess --type open");
    expect(verify).toContain("xcrun stapler validate");
    expect(verify).toContain('grep -q "source=Notarized Developer ID"');
    const notarize = steps(jobs.release).find((s) => s.name === "Notarize and staple").text;
    expect(notarize).toContain('if [ "$status" != "Accepted" ]; then');
    expect(notarize).toContain("xcrun stapler staple");
    // The app is stapled before it is archived, so the update zip carries its ticket.
    expect(notarize.indexOf('xcrun stapler staple "$app"')).toBeLessThan(notarize.indexOf("package-mac.mjs --archive"));
  });

  it("publishes a draft prerelease tagged desktop-v<version>, never Latest", () => {
    const publish = steps(jobs.release).find((s) => s.name === "Create the draft release").text;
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
