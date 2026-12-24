// Mirrors how `ndx work` finds the project's test command, so the page can warn
// before a build starts. `ndx work` refuses to save work when none is found and
// it cannot ask (no terminal), which wastes the whole run.
import { access, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

const exists = (p) => access(p).then(() => true, () => false);
async function readJson(p) {
  try { return JSON.parse(await readFile(p, "utf8")); } catch { return null; }
}

export async function detectTestCommand(cwd) {
  for (const f of [".ndx/hench/config.json", ".hench/config.json"]) {
    const c = await readJson(join(cwd, f));
    if (c?.fullTestCommand || c?.testGate?.command) return { found: true, source: "hench config" };
  }
  for (const f of [".ndx/config.json", ".n-dx.json", ".n-dx.local.json"]) {
    const c = await readJson(join(cwd, f));
    if (c?.hench?.fullTestCommand || c?.hench?.testGate?.command) return { found: true, source: "n-dx config" };
  }
  for (const n of ["Makefile", "makefile", "GNUmakefile"]) {
    try {
      if (/^validate\s*:/m.test(await readFile(join(cwd, n), "utf8"))) return { found: true, source: n };
    } catch {}
  }
  const pkg = await readJson(join(cwd, "package.json"));
  if (pkg?.scripts?.["test:all"] || pkg?.scripts?.test) return { found: true, source: "package.json" };
  for (const f of ["Package.swift", "Cargo.toml", "go.mod", "pyproject.toml", "requirements.txt"]) {
    if (await exists(join(cwd, f))) return { found: true, source: f };
  }
  try {
    const entries = await readdir(cwd, { withFileTypes: true });
    if (entries.some((e) => e.isDirectory() && /\.(xcodeproj|xcworkspace)$/.test(e.name))) return { found: true, source: "Xcode project" };
  } catch {}
  if (((await exists(join(cwd, "phpunit.xml"))) || (await exists(join(cwd, "phpunit.xml.dist")))) && (await exists(join(cwd, "vendor/bin/phpunit")))) {
    return { found: true, source: "phpunit" };
  }
  return { found: false, source: null };
}
