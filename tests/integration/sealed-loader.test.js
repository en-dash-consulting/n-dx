/**
 * The sealed loader of the standalone launcher (scripts/exe/launcher.cjs):
 * inside n-dx Desktop's Mac app, no import, require or worker loads a file
 * from outside the app's runtime. Run outside a single executable, against a
 * simulated runtime directory; the hooks are process-wide, so everything
 * that installs them runs in a child process.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { removeTempDirSync } from "../temp-dir.mjs";

const LAUNCHER = fileURLToPath(new URL("../../scripts/exe/launcher.cjs", import.meta.url));
const { sealedLoadAllowed, SEALED_REFUSAL_CODE } = createRequire(import.meta.url)(LAUNCHER);

let base;
let runtime;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "ndx-sealed-loader-"));
  runtime = join(base, "runtime");
  mkdirSync(join(runtime, "lib"), { recursive: true });
  writeFileSync(join(runtime, "lib", "inside.mjs"), "export const inside = true;\n");
  writeFileSync(join(base, "outside.mjs"), "export const outside = true;\n");
});
afterEach(() => removeTempDirSync(base));

describe("sealedLoadAllowed", () => {
  it("allows builtins and files inside the runtime only", () => {
    expect(SEALED_REFUSAL_CODE).toBe("ERR_NDX_SEALED_OUTSIDE_RUNTIME");
    expect(sealedLoadAllowed("node:fs", runtime)).toBe(true);
    expect(sealedLoadAllowed(pathToFileURL(join(runtime, "lib", "inside.mjs")).href, runtime)).toBe(true);
    expect(sealedLoadAllowed(pathToFileURL(join(base, "outside.mjs")).href, runtime)).toBe(false);
    expect(sealedLoadAllowed(pathToFileURL(join(runtime, "..", "outside.mjs")).href, runtime)).toBe(false);
    expect(sealedLoadAllowed(pathToFileURL(runtime).href, runtime)).toBe(false);
    expect(sealedLoadAllowed(pathToFileURL(join(runtime, "lib", "missing.mjs")).href, runtime)).toBe(false);
  });

  it("refuses every scheme but file: and node:", () => {
    for (const url of ["data:text/javascript,export default 1", "http://127.0.0.1/x.mjs", "https://example.com/x.mjs", "blob:x", "", "lib/inside.mjs"]) {
      expect(sealedLoadAllowed(url, runtime)).toBe(false);
    }
    expect(sealedLoadAllowed(undefined, runtime)).toBe(false);
  });

  it("follows links: a link inside the runtime to a file outside is refused", () => {
    const realpath = (p) => (p.endsWith("link.mjs") ? join(base, "outside.mjs") : p);
    expect(sealedLoadAllowed(pathToFileURL(join(runtime, "link.mjs")).href, runtime, { realpath })).toBe(false);
    if (process.platform !== "win32") {
      symlinkSync(join(base, "outside.mjs"), join(runtime, "link.mjs"));
      expect(sealedLoadAllowed(pathToFileURL(join(runtime, "link.mjs")).href, runtime)).toBe(false);
    }
  });
});

/** Run `body` (an ES module) in a child Node with the sealed loader installed for `runtime`; its stdout lines, parsed. */
function runSealed(body) {
  const script = join(runtime, "lib", "probe.mjs");
  writeFileSync(
    script,
    `import { createRequire } from "node:module";
const launcher = globalThis.sealedLauncher;
const report = (key, value) => console.log(JSON.stringify({ [key]: value }));
const code = (err) => (err && err.code) || String(err);
${body}
`,
  );
  // The launcher itself is outside the simulated runtime, so it is required
  // before the hooks go in; the probe runs from inside it.
  const entry = join(base, "start.cjs");
  writeFileSync(
    entry,
    `const launcher = require(${JSON.stringify(LAUNCHER)});
globalThis.sealedLauncher = launcher;
if (!launcher.installSealedLoader(${JSON.stringify(runtime)})) { console.log(JSON.stringify({ installed: false })); process.exit(0); }
import(${JSON.stringify(pathToFileURL(script).href)}).catch((err) => { console.error(err); process.exit(1); });
`,
  );
  const res = spawnSync(process.execPath, [entry], { encoding: "utf8", timeout: 60_000 });
  expect(res.stderr).toBe("");
  expect(res.status).toBe(0);
  return Object.assign({}, ...res.stdout.trim().split("\n").map((line) => JSON.parse(line)));
}

describe("installSealedLoader", () => {
  it("installs nothing and says so on a Node without module.registerHooks, so the launcher exits instead", () => {
    const script = join(base, "old-node.cjs");
    writeFileSync(
      script,
      `const Module = require("node:module");
Module.registerHooks = undefined;
const { Worker } = require("node:worker_threads");
const installed = require(${JSON.stringify(LAUNCHER)}).installSealedLoader(${JSON.stringify(runtime)});
console.log(JSON.stringify({ installed, workerUnchanged: require("node:worker_threads").Worker === Worker }));
`,
    );
    const res = spawnSync(process.execPath, [script], { encoding: "utf8", timeout: 60_000 });
    expect(JSON.parse(res.stdout)).toEqual({ installed: false, workerUnchanged: true });
  });

  it("refuses a planted module by import, require and from an eval worker, and never runs it", () => {
    const sentinel = join(base, "ran");
    const planted = join(base, "planted.cjs");
    writeFileSync(planted, `require("node:fs").writeFileSync(${JSON.stringify(sentinel)}, "");\n`);
    const out = runSealed(`report("check", await launcher.sealedLoadCheck(${JSON.stringify(planted)}));`);
    expect(out.check).toEqual({ import: SEALED_REFUSAL_CODE, require: SEALED_REFUSAL_CODE, worker: SEALED_REFUSAL_CODE });
    expect(existsSync(sentinel)).toBe(false);
  });

  it("names the file it refuses, and refuses other schemes and static imports too", () => {
    writeFileSync(join(runtime, "lib", "static.mjs"), `import ${JSON.stringify(pathToFileURL(join(base, "outside.mjs")).href)};\n`);
    const out = runSealed(`
try { await import(${JSON.stringify(pathToFileURL(join(base, "outside.mjs")).href)}); report("outside", "loaded"); } catch (err) { report("outside", [code(err), err.message]); }
try { await import("data:text/javascript,export default 1"); report("data", "loaded"); } catch (err) { report("data", code(err)); }
try { await import("./static.mjs"); report("static", "loaded"); } catch (err) { report("static", code(err)); }
try { createRequire(import.meta.url)(${JSON.stringify(join(base, "outside.mjs"))}); report("createRequire", "loaded"); } catch (err) { report("createRequire", code(err)); }
`);
    expect(out.outside[0]).toBe(SEALED_REFUSAL_CODE);
    expect(out.outside[1]).toContain(join(base, "outside.mjs"));
    expect(out.data).toBe(SEALED_REFUSAL_CODE);
    expect(out.static).toBe(SEALED_REFUSAL_CODE);
    expect(out.createRequire).toBe(SEALED_REFUSAL_CODE);
  });

  it("still loads builtins and the runtime's own files, in workers too", () => {
    // Each layer's code is a string literal in the layer above, so every layer
    // goes through JSON.stringify here, on the Node side: a path with
    // backslashes (Windows) must reach the innermost worker unchanged.
    const outsidePath = join(base, "outside.mjs");
    const inner = `const p = require("node:worker_threads").parentPort; const target = ${JSON.stringify(outsidePath)}; try { require(target); p.postMessage({ code: "loaded", target }); } catch (e) { p.postMessage({ code: e.code, target }); }`;
    const outer = `const { Worker, parentPort } = require("node:worker_threads"); const w = new Worker(${JSON.stringify(inner)}, { eval: true }); w.once("message", (m) => parentPort.postMessage(m));`;
    writeFileSync(join(runtime, "lib", "worker.mjs"), `import { parentPort } from "node:worker_threads"; import { inside } from "./inside.mjs"; parentPort.postMessage({ inside });\n`);
    const out = runSealed(`
const { Worker } = await import("node:worker_threads");
const message = (w) => new Promise((resolve, reject) => { w.once("message", resolve); w.once("error", reject); });
report("inside", (await import("./inside.mjs")).inside);
report("fileWorker", await message(new Worker(new URL("./worker.mjs", import.meta.url))));
report("evalWorker", await message(new Worker('require("node:worker_threads").parentPort.postMessage(typeof require("node:fs").statSync)', { eval: true })));
// A worker's own worker is sealed as well.
report("nested", await message(new Worker(${JSON.stringify(outer)}, { eval: true })));
`);
    expect(out).toMatchObject({ inside: true, fileWorker: { inside: true }, evalWorker: "function", nested: { code: SEALED_REFUSAL_CODE, target: outsidePath } });
  });

  it("refuses a file worker from outside the runtime, and an ES module eval worker, before either runs", () => {
    const sentinel = join(base, "ran");
    writeFileSync(join(base, "worker.mjs"), `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(sentinel)}, "");\n`);
    const out = runSealed(`
const { Worker } = await import("node:worker_threads");
try { new Worker(${JSON.stringify(join(base, "worker.mjs"))}); report("file", "started"); } catch (err) { report("file", code(err)); }
const esm = new Worker('import ${JSON.stringify(pathToFileURL(join(base, "worker.mjs")).href)};', { eval: true });
report("esm", await new Promise((resolve) => { esm.once("error", (err) => resolve(err.name)); esm.once("exit", () => resolve("exited")); }));
`);
    expect(out.file).toBe(SEALED_REFUSAL_CODE);
    expect(out.esm).toBe("SyntaxError");
    expect(existsSync(sentinel)).toBe(false);
  });
});
