/**
 * The unsigned Apple silicon preview workflow: started by hand from main only,
 * inside the desktop-release environment, reading no secret; it builds arm64
 * alone, checks the packaged app, names the files unsigned, and drafts a
 * prerelease that is never Latest. A separate job that runs no project code
 * is the only one that attests their provenance.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { block, jobScalar, meaningful, parseJobs, parseSteps } from "../helpers/github-workflow.js";

const ROOT = join(import.meta.dirname, "../..");
const read = (path) => readFileSync(join(ROOT, path), "utf8").replace(/\r\n/g, "\n");
const workflow = read(".github/workflows/desktop-preview.yml");
const releasing = read("packages/desktop/RELEASING.md");
const jobs = parseJobs(workflow);
const code = (lines) => lines.filter(meaningful).join("\n");
const stepsOf = (job) => parseSteps(jobs[job]);
const step = (job, name) => {
  const found = stepsOf(job).find((s) => s.name === name);
  if (!found) throw new Error(`${job} has no step "${name}"`);
  return found;
};
const permissions = (job) =>
  Object.fromEntries((block(jobs[job], "permissions", 4) ?? []).filter(meaningful).map((l) => l.trim().split(/:\s*/)));
const BUILD_CHECK = "Check the packaged app";

describe("desktop preview workflow", () => {
  it("starts only by hand and grants nothing at file level", () => {
    expect(workflow).toMatch(/^on:\n {2}workflow_dispatch:\n\n/m);
    expect(workflow).not.toMatch(/pull_request|push:|schedule:|workflow_run:|workflow_call:/);
    expect(workflow).toMatch(/^permissions: \{\}$/m);
    expect(Object.keys(jobs)).toEqual(["guard", "build", "attest", "publish"]);
  });

  it("refuses any ref but main, and repeats the check on each job that enters the environment", () => {
    expect(jobScalar(jobs.guard, "permissions")).toBe("{}");
    expect(code(jobs.guard)).toContain('if [ "$REF" != "refs/heads/main" ]; then');
    for (const job of ["build", "attest", "publish"]) {
      expect(code(jobs[job]), job).toMatch(/^ {4}needs: (guard|\[guard, build\]|\[guard, build, attest\])$/m);
      expect(jobScalar(jobs[job], "if"), job).toBe("github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'");
      expect(jobScalar(jobs[job], "environment"), job).toBe("desktop-release");
    }
  });

  it("uses no secret and never sets a signing identity", () => {
    expect(workflow).not.toMatch(/secrets\./);
    expect(code(workflow.split("\n"))).not.toMatch(/NDX_DESKTOP_SIGN_IDENTITY|APPLE_|notarytool/);
  });

  it("grants least privilege: id-token and attestations only to attest, contents write only to publish", () => {
    expect(permissions("build")).toEqual({ contents: "read" });
    expect(permissions("attest")).toEqual({ "id-token": "write", attestations: "write" });
    expect(permissions("publish")).toEqual({ contents: "write" });
    for (const job of Object.keys(jobs)) {
      if (job !== "attest") expect(code(jobs[job]), job).not.toMatch(/id-token:|attestations:/);
    }
    expect(workflow.match(/id-token:|attestations:/g)).toHaveLength(2);
  });

  it("attest needs build, runs no project code and checks SHA256SUMS.txt strictly before attesting", () => {
    expect(code(jobs.attest)).toMatch(/^ {4}needs: \[guard, build\]$/m);
    expect(code(jobs.publish)).toMatch(/^ {4}needs: \[guard, build, attest\]$/m);
    const steps = stepsOf("attest");
    // A step's `with: name:` replaces its parsed name, so find steps by what they use.
    const download = steps.find((s) => s.uses?.startsWith("actions/download-artifact@"));
    expect(download.name).toBe("desktop-preview");
    const attest = steps.find((s) => s.uses?.startsWith("actions/attest-build-provenance@"));
    expect(attest).toBeDefined();
    expect(code(jobs.attest)).toMatch(/subject-path: \|\n\s+artifacts\/n-dx-Desktop-\*-arm64-unsigned\.dmg\n\s+artifacts\/n-dx-Desktop-\*-arm64-unsigned\.zip/);
    const check = steps.find((s) => s.run.includes("sha256sum --check --strict SHA256SUMS.txt"));
    expect(check["working-directory"]).toBe("artifacts");
    expect(download.index).toBeLessThan(check.index);
    expect(check.index).toBeLessThan(attest.index);
    // Nothing from the repository runs here: no checkout, install, build or project script.
    expect(steps.some((s) => s.uses?.startsWith("actions/checkout@"))).toBe(false);
    for (const s of steps) {
      expect(s.run, s.uses ?? s.name).not.toMatch(/\b(pnpm|npm|npx|yarn|node|make)\b|\.\/|\.(mjs|sh)\b/);
    }
  });

  it("pins every action by full commit SHA and passes values into scripts only through env", () => {
    const uses = [...workflow.matchAll(/uses: (\S+)/g)].map(([, ref]) => ref);
    expect(uses.length).toBeGreaterThan(0);
    for (const ref of uses) expect(ref).toMatch(/@[0-9a-f]{40}$/);
    for (const job of Object.keys(jobs)) for (const s of stepsOf(job)) expect(s.run, s.name).not.toContain("${{");
    expect(workflow).not.toMatch(/continue-on-error|actions\/cache@|^\s*cache:/m);
    expect(code(jobs.build)).toContain("package-manager-cache: false");
    expect(workflow.match(/actions\/attest-build-provenance@/g)).toHaveLength(1);
  });

  it("builds on an arm64 Mac, only arm64, after typecheck, test and build", () => {
    expect(jobScalar(jobs.build, "runs-on")).toBe("macos-15");
    const names = stepsOf("build").map((s) => s.name);
    const tests = step("build", "Test and build desktop").run;
    for (const cmd of ["typecheck", "test", "build"]) expect(tests).toContain(`pnpm --filter @n-dx/desktop ${cmd}\n`);
    const pack = step("build", "Package the arm64 app").run;
    expect(pack).toContain('node packages/desktop/scripts/package-mac.mjs --arch=arm64 --out="$OUT"');
    expect(workflow).not.toMatch(/x64|--arch=all|win32|package-win/);
    expect(names.indexOf("Test and build desktop")).toBeLessThan(names.indexOf("Package the arm64 app"));
  });

  it("runs the sealed-runtime, fuse, codesign and smoke checks on the packaged app before naming it", () => {
    const check = step("build", BUILD_CHECK).run;
    expect(check).toContain('node packages/desktop/scripts/sealed-runtime.mjs --check "$app" --require-run');
    expect(check).toContain('node packages/desktop/scripts/electron-fuses.mjs --check "$app/Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework"');
    expect(check).toContain('codesign --verify --deep --strict --verbose=2 "$app"');
    expect(check).toContain('node packages/desktop/tests/smoke/desktop.smoke.mjs --app="$dir/n-dx Desktop.app"');
    expect(check).toContain('check_app "$dir/n-dx Desktop.app"');
    expect(check).toContain('check_app "$mount/n-dx Desktop.app"');
    const names = stepsOf("build").map((s) => s.name);
    expect(names.indexOf("Package the arm64 app")).toBeLessThan(names.indexOf(BUILD_CHECK));
    expect(names.indexOf(BUILD_CHECK)).toBeLessThan(names.indexOf("Name the files unsigned and write SHA256SUMS.txt"));
  });

  it("names the artifacts -unsigned, writes SHA256SUMS.txt and uploads them for the attest job", () => {
    const rename = step("build", "Name the files unsigned and write SHA256SUMS.txt").run;
    expect(rename).toContain('mv "n-dx-Desktop-$VERSION-arm64.$ext" "n-dx-Desktop-$VERSION-arm64-unsigned.$ext"');
    expect(rename).toContain("for ext in dmg zip; do");
    expect(rename).toContain("> SHA256SUMS.txt");
    expect(stepsOf("build").some((s) => s.uses?.startsWith("actions/attest-build-provenance@"))).toBe(false);
    const names = stepsOf("build").map((s) => s.name);
    // A step's `with: name:` replaces its parsed name, so find the upload by the action it uses.
    const uploads = stepsOf("build").filter((s) => s.uses?.startsWith("actions/upload-artifact@"));
    expect(uploads).toHaveLength(1);
    expect(names.indexOf("Name the files unsigned and write SHA256SUMS.txt")).toBeLessThan(uploads[0].index);
    expect(uploads[0]["if-no-files-found"]).toBe("error");
  });

  it("refuses a version whose desktop-v<version> tag or release, draft included, exists, in both jobs", () => {
    for (const job of ["build", "publish"]) {
      const refuse = step(job, "Read the desktop version and refuse one already released").run;
      expect(refuse).toContain('tag="desktop-v$version"');
      expect(refuse).toContain('gh api "repos/$REPO/git/matching-refs/tags/$tag"');
      expect(refuse).toContain("gh release list --repo \"$REPO\" --limit 1000 --json tagName");
      expect(refuse.match(/exit 1/g)).toHaveLength(2);
      expect(stepsOf(job)[1].name, job).toBe("Read the desktop version and refuse one already released");
    }
  });

  it("creates only a draft prerelease, never Latest, titled and noted as an unsigned preview", () => {
    expect(workflow.match(/gh release create/g)).toHaveLength(1);
    const create = step("publish", "Create the draft prerelease").run;
    expect(create).toContain("--draft --prerelease --latest=false");
    expect(create).toContain('--title "n-dx Desktop $VERSION (unsigned preview, Apple silicon)"');
    expect(create).toContain("not signed with a Developer ID and not notarized");
    expect(create).toContain("https://docs.n-dx.dev/desktop/");
    expect(create).toContain("sha256sum --check --strict SHA256SUMS.txt");
    expect(workflow).not.toMatch(/gh release (edit|upload|delete)|--latest(?!=false)/);
  });
});

describe("packages/desktop/RELEASING.md", () => {
  it("describes the unsigned preview run", () => {
    const section = releasing.slice(releasing.indexOf("## Unsigned preview"));
    expect(section.length).toBeGreaterThan("## Unsigned preview".length);
    for (const text of ["desktop-preview.yml", "`desktop-release`", "-unsigned", "SHA256SUMS.txt", "gh attestation verify", "`attest` job", "https://docs.n-dx.dev/desktop/"]) {
      expect(section, text).toContain(text);
    }
  });
});
