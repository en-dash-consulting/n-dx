import { readFileSync } from "node:fs";
const [S, R] = process.argv.slice(2);
const fin = JSON.parse(readFileSync(`${S}/cov/root/coverage-final.json`, "utf8"));
const area = (f) => { const r = f.replace(R + "/", ""); const m = r.match(/^packages\/([^/]+)\/(src|dist)?/); return m ? (m[1] === "core" ? "core" : `${m[1]}/${m[2] ?? "."}`) : r.split("/")[0]; };
const agg = {}; const coreFiles = [];
for (const [f, fc] of Object.entries(fin)) { const m = new Map(); for (const [id, loc] of Object.entries(fc.statementMap)) m.set(loc.start.line, Math.max(m.get(loc.start.line) ?? 0, fc.s[id] ?? 0));
  const hit = [...m.values()].filter((n) => n > 0).length; const a = (agg[area(f)] ??= { files: 0, exec: 0, hit: 0 }); a.files++; a.exec += m.size; a.hit += hit; if (area(f) === "core") coreFiles.push([m.size - hit, m.size, f.replace(R + "/packages/core/", "")]); }
console.table(Object.fromEntries(Object.entries(agg).sort().map(([k, v]) => [k, { ...v, miss: v.exec - v.hit, pct: (100 * v.hit / v.exec).toFixed(1) }])));
console.log("core worst:"); for (const r of coreFiles.sort((a, b) => b[0] - a[0]).slice(0, 14)) console.log(" ", r.join(" "));
// per-test tiers on core+scripts
const per = JSON.parse(readFileSync(`${S}/cov/root/per-test.json`, "utf8"));
const tierOf = (t) => t.split("/")[1]; const lineTiers = new Map(); const lineN = new Map();
const tests = Object.keys(per); const sets = [];
for (const t of tests) { const s = new Set(); for (const [f, ls] of Object.entries(per[t])) { if (!/^(packages\/core\/|scripts\/)/.test(f)) continue; for (const l of ls) { const k = f + ":" + l; s.add(k); lineN.set(k, (lineN.get(k) ?? 0) + 1); (lineTiers.get(k) ?? lineTiers.set(k, new Set()).get(k)).add(tierOf(t)); } } sets.push(s); }
const combo = {}; for (const s of lineTiers.values()) { const k = [...s].sort().join("+"); combo[k] = (combo[k] ?? 0) + 1; } console.log("core+scripts covered lines by tier combo:", combo);
let c1 = 0, c2 = 0, c5 = 0, c10 = 0; for (const n of lineN.values()) n === 1 ? c1++ : n < 5 ? c2++ : n < 10 ? c5++ : c10++; console.log({ lines: lineN.size, by1: c1, by2to4: c2, by5to9: c5, by10plus: c10 });
const tierStat = {}; tests.forEach((t, i) => { const ts = (tierStat[tierOf(t)] ??= { files: 0, noCoreLines: 0, zeroUnique: 0 }); ts.files++; if (!sets[i].size) ts.noCoreLines++; else { let u = 0; for (const k of sets[i]) if (lineN.get(k) === 1) u++; if (!u) ts.zeroUnique++; } }); console.table(tierStat);
