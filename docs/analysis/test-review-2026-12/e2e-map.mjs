import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
const R = process.argv[2];
const help = readFileSync(join(R, "packages/core/help.js"), "utf8");
const cmds = [...new Set([...help.matchAll(/^  ([a-z-]+): \{/gm)].map(m => m[1]))];
function walk(d, out = []) { for (const f of readdirSync(d)) { const p = join(d, f); if (f === "node_modules" || f === "fixtures") continue; statSync(p).isDirectory() ? walk(p, out) : /\.test\.[jt]sx?$/.test(f) && out.push(p); } return out; }
const tiers = { e2e: walk(join(R, "tests/e2e")), integration: walk(join(R, "tests/integration")) };
const rows = {}; const sigs = new Map();
for (const c of cmds) rows[c] = { e2eFiles: new Set(), e2eCalls: 0, integFiles: new Set() };
const noCli = [];
for (const [tier, files] of Object.entries(tiers)) for (const f of files) {
  const src = readFileSync(f, "utf8"); let any = false;
  for (const m of src.matchAll(/\[\s*"([a-z-]+)"((?:\s*,\s*(?:"[^"\n]*"|[A-Za-z_.]+))*)\s*,?\s*\]/g)) {
    const c = m[1]; if (!rows[c]) continue;
    // require it to look like a CLI argv: preceded by run*( or spawn / CLI_PATH nearby
    const pre = src.slice(Math.max(0, m.index - 60), m.index);
    if (!/(run\w*|spawn\w*|exec\w*|ndx\w*|cli\w*)\(\s*(?:[\w.]+\s*,\s*)*$/i.test(pre) && !/CLI_PATH\s*,\s*$/.test(pre) && !/\.\.\.$/.test(pre)) continue;
    any = true;
    const strs = [...m[2].matchAll(/"([^"\n]*)"/g)].map(x => x[1]);
    const sub = strs.find(s => /^[a-z][a-z-]*$/.test(s)) ?? "";
    const flags = strs.filter(s => s.startsWith("-")).map(s => s.split("=")[0]).sort();
    const sig = [c, sub, ...flags].filter(Boolean).join(" ");
    if (tier === "e2e") { rows[c].e2eFiles.add(f); rows[c].e2eCalls++; const e = sigs.get(sig) ?? { n: 0, files: new Set() }; e.n++; e.files.add(relative(R, f)); sigs.set(sig, e); }
    else rows[c].integFiles.add(f);
  }
  if (tier === "e2e" && !any) noCli.push(relative(R, f));
}
console.log("command e2eFiles e2eCalls integFiles");
for (const c of cmds) console.log(c, rows[c].e2eFiles.size, rows[c].e2eCalls, rows[c].integFiles.size);
console.log("\ne2e test files:", tiers.e2e.length, " no recognised CLI argv:", noCli.length);
const s = [...sigs].sort((a, b) => b[1].n - a[1].n);
console.log("distinct argv signatures:", s.length, " exercised once:", s.filter(x => x[1].n === 1).length, " >=5 calls:", s.filter(x => x[1].n >= 5).length);
console.log("\nTop repeated signatures (calls / files):");
for (const [sig, e] of s.slice(0, 40)) console.log(String(e.n).padStart(4), String(e.files.size).padStart(3), sig);
console.log("\nNO-CLI e2e files:\n" + noCli.join("\n"));
