import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync } from "node:zlib";

import { afterEach, describe, expect, it } from "vitest";

import { BUNDLED_NDX, SEALED_RUNTIME_ROOT } from "../../scripts/package-mac-model.mjs";
import {
  COMPLETE_MARKER,
  binaryProblem,
  checkSealedRuntime,
  diffTrees,
  installSealedRuntime,
  readRuntimeSource,
  runnerFor,
  sealedLoadChecks,
  sealedRuntimeDir,
} from "../../scripts/sealed-runtime.mjs";

/** The payload format scripts/exe/launcher.cjs unpacks: brotli of `u32le indexLength | index JSON | file bytes`. */
function packFiles(files: Array<{ rel: string; data: Buffer }>): Buffer {
  const index = Buffer.from(JSON.stringify({ files: files.map(({ rel, data }) => [rel, data.length, 0]) }));
  const header = Buffer.alloc(4);
  header.writeUInt32LE(index.length, 0);
  return brotliCompressSync(Buffer.concat([header, index, ...files.map((f) => f.data)]));
}

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), "ndx-sealed-test-"));
  dirs.push(dir);
  return dir;
}

/** A dist-exe/runtime/ and an app with the sealed ndx's manifest in its bytes. */
function fixture() {
  const base = temp();
  const payload = packFiles([
    { rel: "node_modules/@n-dx/core/cli.js", data: Buffer.from("#!/usr/bin/env node\nconsole.log('ndx');\n") },
    { rel: "node_modules/zod/index.js", data: Buffer.from("export {};\n") },
  ]);
  const manifest = { name: "@n-dx/core", version: "1.2.3", hash: createHash("sha256").update(payload).digest("hex") };
  const source = join(base, "runtime");
  mkdirSync(source);
  writeFileSync(join(source, "payload.br"), payload);
  writeFileSync(join(source, "manifest.json"), JSON.stringify(manifest, null, 2));
  const app = join(base, "n-dx Desktop.app");
  mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
  const sealedManifest = JSON.stringify({ ...manifest, sealed: true }, null, 2);
  writeFileSync(join(app, BUNDLED_NDX), Buffer.concat([Buffer.from("\xcf\xfa\xed\xfe binary "), Buffer.from(sealedManifest)]));
  return { app, source, manifest };
}

describe("the runtime sealed in the Mac app", () => {
  it("is unpacked from build-exe's payload without running an executable, with the launcher's marker", () => {
    const { app, source, manifest } = fixture();
    const dir = installSealedRuntime(app, readRuntimeSource(source));
    expect(dir).toBe(join(app, SEALED_RUNTIME_ROOT, `1.2.3-${manifest.hash.slice(0, 16)}`));
    expect(sealedRuntimeDir(app, manifest)).toBe(dir);
    expect(readFileSync(join(dir, COMPLETE_MARKER), "utf-8")).toBe(`${manifest.hash}\n`);
    expect(readFileSync(join(dir, "node_modules/zod/index.js"), "utf-8")).toBe("export {};\n");
    expect(checkSealedRuntime(app, readRuntimeSource(source), { run: "never" })).toEqual([]);
  });

  it("refuses a payload that does not match its manifest", () => {
    const { source } = fixture();
    appendFileSync(join(source, "payload.br"), "x");
    expect(() => readRuntimeSource(source)).toThrow(/does not match its manifest/);
  });

  it("fails the build when the runtime is missing, changed, added to, or another build's", () => {
    const { app, source, manifest } = fixture();
    const runtime = readRuntimeSource(source);
    expect(checkSealedRuntime(app, runtime, { run: "never" })).toEqual([`${SEALED_RUNTIME_ROOT} is missing`]);

    const dir = installSealedRuntime(app, runtime);
    writeFileSync(join(dir, "node_modules/zod/index.js"), "export const evil = 1;\n");
    writeFileSync(join(dir, "planted.js"), "");
    expect(checkSealedRuntime(app, runtime, { run: "never" })).toEqual(["runtime changed: node_modules/zod/index.js", "runtime added: planted.js"]);

    installSealedRuntime(app, runtime);
    mkdirSync(join(app, SEALED_RUNTIME_ROOT, "0.0.1-0000000000000000"));
    expect(checkSealedRuntime(app, runtime, { run: "never" })).toEqual([
      expect.stringContaining(`expected only 1.2.3-${manifest.hash.slice(0, 16)}`),
    ]);
  });

  it("fails the build when the ndx is the plain one, or was built with another payload", () => {
    const manifest = { version: "1.2.3", hash: "ab".repeat(32) };
    const named = Buffer.from(`{ "hash": "${manifest.hash}" }`);
    expect(binaryProblem(Buffer.from(`{ "hash": "${manifest.hash}", "sealed": true }`), manifest)).toBeNull();
    expect(binaryProblem(named, manifest)).toMatch(/plain standalone ndx/);
    expect(binaryProblem(Buffer.from(`{ "hash": "${"cd".repeat(32)}", "sealed": true }`), manifest)).toMatch(/not built with this runtime/);
  });

  it("names the differences, a few at a time", () => {
    const expected = new Map([
      ["a.js", "- 1"],
      ["b.js", "x 2"],
    ]);
    expect(diffTrees(expected, new Map([["a.js", "- 1"], ["b.js", "- 2"]]))).toEqual(["changed: b.js"]);
    expect(diffTrees(expected, new Map([["a.js", "- 1"]]))).toEqual(["missing: b.js"]);
    const many = new Map(Array.from({ length: 12 }, (_, i) => [`f${i}`, "- 0"] as [string, string]));
    expect(diffTrees(new Map(), many, 10)).toHaveLength(11);
  });

  it("runs the ndx natively or under Rosetta, and not at all where it cannot", () => {
    expect(runnerFor("arm64", { hostArch: "arm64" })).toEqual([]);
    expect(runnerFor("x86_64", { hostArch: "x64" })).toEqual([]);
    expect(runnerFor("x86_64", { hostArch: "arm64", rosetta: () => true })).toEqual(["arch", "-x86_64"]);
    expect(runnerFor("x86_64", { hostArch: "arm64", rosetta: () => false })).toBeNull();
    expect(runnerFor("arm64", { hostArch: "x64", rosetta: () => true })).toBeNull();
  });
});

describe("the module hook checks on the packaged app", () => {
  type Run = (args: string[]) => { status: number | null; stdout: string; stderr: string };

  /** An app whose runtime carries sourcevision 1.2.3, and a scratch ndx home. */
  function setup() {
    const { app, manifest } = fixture();
    const svDir = join(sealedRuntimeDir(app, manifest), "node_modules", "@n-dx", "sourcevision");
    mkdirSync(svDir, { recursive: true });
    writeFileSync(join(svDir, "package.json"), JSON.stringify({ version: "1.2.3" }));
    const scratch = temp();
    return { app, manifest, scratch, ndxHome: join(scratch, "home", ".ndx") };
  }

  /** What a sealed ndx does: its own Go pack runs, the planted one never, and the load check refuses. */
  const sealedNdx =
    (overrides: { analyzeOutput?: string; parseIssues?: boolean; refuse?: boolean; edges?: { from: string; to: string }[] } = {}): Run =>
    (args) => {
      if (args[0] === "sv") {
        const project = args.at(-1)!;
        mkdirSync(join(project, ".sourcevision"), { recursive: true });
        const summary = overrides.parseIssues === false ? {} : { parseIssues: { go: { syntaxErrors: { count: 0 } } } };
        writeFileSync(join(project, ".sourcevision", "imports.json"), JSON.stringify({ edges: overrides.edges ?? [{ from: "main.go", to: "util", type: "static" }], summary }));
        return { status: 0, stdout: "", stderr: overrides.analyzeOutput ?? "Go: n-dx Desktop runs only the code it ships with, so the Go pack in … was not loaded." };
      }
      return overrides.refuse === false ? { status: 1, stdout: '{"import":"loaded"}', stderr: "" } : { status: 0, stdout: "", stderr: "" };
    };

  it("plants a Go pack at the runtime's sourcevision version and passes when the app's own pack ran and every load was refused", () => {
    const { app, manifest, scratch, ndxHome } = setup();
    const calls: string[][] = [];
    const run: Run = (args) => (calls.push(args), sealedNdx()(args));
    expect(sealedLoadChecks(app, manifest, { scratch, ndxHome, run })).toEqual([]);
    const planted = join(ndxHome, "packs", "1.2.3", "node_modules", "@n-dx", "lang-go");
    expect(JSON.parse(readFileSync(join(planted, "package.json"), "utf-8"))).toMatchObject({ name: "@n-dx/lang-go", version: "1.2.3" });
    expect(calls.map((c) => c[0])).toEqual(["sv", "--sealed-load-check", "--sealed-load-check"]);
    expect(calls[2]![1]).toBe(join(planted, "index.js"));
  });

  it("fails when the app's Go pack did not run, no notice was printed, or a load was not refused", () => {
    const check = (overrides: Parameters<typeof sealedNdx>[0]) => {
      const { app, manifest, scratch, ndxHome } = setup();
      return sealedLoadChecks(app, manifest, { scratch, ndxHome, run: sealedNdx(overrides) }).join("\n");
    };
    expect(check({ parseIssues: false })).toMatch(/own Go pack did not run/);
    expect(check({ analyzeOutput: "" })).toMatch(/printed no sealed notice/);
    expect(check({ edges: [{ from: "main.go", to: "util/util.go" }] })).toMatch(/no main\.go → util import edge/);
    expect(check({ edges: [] })).toMatch(/no main\.go → util import edge/);
    expect(check({ refuse: false })).toMatch(/was not refused by import, require and worker/);
  });
});
