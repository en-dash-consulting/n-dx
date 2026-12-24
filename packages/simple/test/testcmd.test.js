import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectTestCommand } from "../src/testcmd.js";

function dir() { return mkdtempSync(join(tmpdir(), "simple-tc-")); }

test("an empty project has no test command", async () => {
  const d = dir();
  try { assert.equal((await detectTestCommand(d)).found, false); } finally { rmSync(d, { recursive: true }); }
});

test("a test script, a Makefile validate target, a language marker or saved config counts", async () => {
  const cases = [
    (d) => writeFileSync(join(d, "package.json"), JSON.stringify({ scripts: { test: "node --test" } })),
    (d) => writeFileSync(join(d, "Makefile"), "validate:\n\techo ok\n"),
    (d) => writeFileSync(join(d, "go.mod"), "module x\n"),
    (d) => { mkdirSync(join(d, ".ndx/hench"), { recursive: true }); writeFileSync(join(d, ".ndx/hench/config.json"), JSON.stringify({ fullTestCommand: "true" })); },
    (d) => writeFileSync(join(d, ".n-dx.json"), JSON.stringify({ hench: { fullTestCommand: "true" } })),
  ];
  for (const setupCase of cases) {
    const d = dir();
    try { setupCase(d); assert.equal((await detectTestCommand(d)).found, true); } finally { rmSync(d, { recursive: true }); }
  }
});

test("a package.json without a test script does not count", async () => {
  const d = dir();
  try {
    writeFileSync(join(d, "package.json"), JSON.stringify({ scripts: { build: "x" } }));
    assert.equal((await detectTestCommand(d)).found, false);
  } finally { rmSync(d, { recursive: true }); }
});
