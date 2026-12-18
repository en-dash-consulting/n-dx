import { readFileSync, readdirSync, statSync } from "node:fs"; import { join, relative } from "node:path";
const R = process.argv[2], S = process.argv[3];
function walk(d, out = []) { for (const f of readdirSync(d)) { if (["node_modules", "dist", "fixtures"].includes(f)) continue; const p = join(d, f); statSync(p).isDirectory() ? walk(p, out) : /\.test\.[jt]sx?$/.test(f) && out.push(p); } return out; }
const pats = {
  spawnsProcess: /\b(execFileSync|execSync|spawnSync|spawn|execFile|fork)\s*\(/,
  bindsPort: /\.listen\(\s*(0|port|\d{2,5})|createServer\(|startHub\(|startServer\(|startDashboard\(/,
  realNetwork: /fetch\(\s*[`"']https?:\/\/(127\.0\.0\.1|localhost)|http\.request\(/,
  realFs: /\bmkdtemp(Sync)?\(|writeFileSync\(|\bwriteFile\(|mkdirSync\(/,
  realSleep: /await\s+(sleep|delay|wait)\(\s*\d|setTimeout\(\s*(r|res|resolve)\b|new Promise\(\s*\(?\s*(r|res|resolve)\)?\s*=>\s*setTimeout/,
  wallClock: /Date\.now\(\)|performance\.now\(\)/,
  fakeTimers: /useFakeTimers/,
  gitRepo: /["'`]git["'`]\s*,\s*\[|git init/,
};
const groups = { root: join(R, "tests/unit") }; for (const p of readdirSync(join(R, "packages"))) { try { statSync(join(R, "packages", p, "tests/unit")); groups[p] = join(R, "packages", p, "tests/unit"); } catch {} }
const rows = []; const tot = { files: 0, anyOutward: 0 }; for (const k of Object.keys(pats)) tot[k] = 0; const offenders = [];
for (const [g, d] of Object.entries(groups)) { const files = walk(d); const row = { group: g, unitFiles: files.length }; for (const k of Object.keys(pats)) row[k] = 0; let any = 0;
  for (const f of files) { const src = readFileSync(f, "utf8"); const hit = Object.keys(pats).filter((k) => pats[k].test(src)); for (const k of hit) row[k]++; const out = hit.filter((k) => ["spawnsProcess", "bindsPort", "realNetwork"].includes(k)); if (out.length) { any++; offenders.push(`${relative(R, f)} [${out.join(",")}]`); } }
  row.outward = any; rows.push(row); tot.files += files.length; tot.anyOutward += any; for (const k of Object.keys(pats)) tot[k] += row[k]; }
console.table(rows); console.log(tot);
// dynamic: root unit tests that actually spawned node children
const seen = new Map(); for (const f of readdirSync(`${S}/trace`)) for (const l of readFileSync(`${S}/trace/${f}`, "utf8").split("\n")) if (l) { try { const r = JSON.parse(l); const t = r.t.replace(R + "/", ""); if (t.startsWith("tests/unit/")) seen.set(t, (seen.get(t) ?? 0) + 1); } catch {} }
console.log("root unit files that spawned node children at run time:", seen.size, "of 88; spawns:", [...seen.values()].reduce((a, b) => a + b, 0)); console.log([...seen].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([t, n]) => `${n} ${t}`).join("\n"));
console.log("sample outward unit files:\n" + offenders.filter((o) => /bindsPort/.test(o)).slice(0, 8).join("\n"));
