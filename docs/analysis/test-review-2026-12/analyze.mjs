import { readFileSync, existsSync, writeFileSync } from "node:fs";
const S = process.argv[2]; const pkgs = process.argv.slice(3);
const tot = { exec: 0, cov: 0, c1: 0, c2: 0, c5: 0, c10: 0, tests: 0, zeroUnique: 0, greedy: 0, nearDup: 0 };
const rowsOut = []; const detail = {};
for (const p of pkgs) {
  const dir = `${S}/cov/${p}`;
  if (!existsSync(`${dir}/per-test.json`)) { console.log(p, "MISSING"); continue; }
  const per = JSON.parse(readFileSync(`${dir}/per-test.json`, "utf8"));
  const fin = JSON.parse(readFileSync(`${dir}/coverage-final.json`, "utf8"));
  let exec = 0, covAgg = 0; const perFileMiss = [];
  for (const [f, fc] of Object.entries(fin)) {
    const m = new Map();
    for (const [id, loc] of Object.entries(fc.statementMap)) m.set(loc.start.line, Math.max(m.get(loc.start.line) ?? 0, fc.s[id] ?? 0));
    const hit = [...m.values()].filter((n) => n > 0).length;
    exec += m.size; covAgg += hit; perFileMiss.push([m.size - hit, m.size, f.split(`/packages/${p}/`)[1] ?? f]);
  }
  const tests = Object.keys(per);
  const lineTests = new Map(); // "file:line" -> count
  const sets = tests.map((t) => { const s = new Set(); for (const [f, ls] of Object.entries(per[t])) for (const l of ls) { const k = f + ":" + l; s.add(k); lineTests.set(k, (lineTests.get(k) ?? 0) + 1); } return s; });
  let c1 = 0, c2 = 0, c5 = 0, c10 = 0;
  for (const n of lineTests.values()) n === 1 ? c1++ : n < 5 ? c2++ : n < 10 ? c5++ : c10++;
  const zero = []; tests.forEach((t, i) => { let u = 0; for (const k of sets[i]) if (lineTests.get(k) === 1) u++; if (u === 0 && sets[i].size > 0) zero.push([t, sets[i].size]); });
  // greedy set cover
  const remaining = new Set(lineTests.keys()); const alive = sets.map((s) => new Set(s)); let picked = 0;
  while (remaining.size) { let best = -1, bn = 0; alive.forEach((s, i) => { if (s.size > bn) { bn = s.size; best = i; } }); if (best < 0) break; picked++; const chosen = [...alive[best]]; for (const k of chosen) remaining.delete(k); for (const s of alive) for (const k of chosen) s.delete(k); }
  // near-duplicate footprints (Jaccard >= .9, >= 30 lines), bucket by size first
  const near = []; const idx = tests.map((_, i) => i).filter((i) => sets[i].size >= 30).sort((a, b) => sets[a].size - sets[b].size);
  for (let a = 0; a < idx.length; a++) for (let b = a + 1; b < idx.length; b++) { const A = sets[idx[a]], B = sets[idx[b]]; if (A.size / B.size < 0.9) break; let inter = 0; for (const k of A) if (B.has(k)) inter++; const j = inter / (A.size + B.size - inter); if (j >= 0.9) near.push([j.toFixed(3), A.size, tests[idx[a]], tests[idx[b]]]); }
  const nearTests = new Set(near.flatMap((n) => [n[2], n[3]]));
  rowsOut.push({ pkg: p, execLines: exec, covered: covAgg, uncovered: exec - covAgg, pct: (100 * covAgg / exec).toFixed(1), by1: c1, by2to4: c2, by5to9: c5, by10plus: c10, testFiles: tests.length, zeroUnique: zero.length, greedyNeeded: picked, nearDupFiles: nearTests.size });
  Object.entries({ exec, cov: covAgg, c1, c2, c5, c10, tests: tests.length, zeroUnique: zero.length, greedy: picked, nearDup: nearTests.size }).forEach(([k, v]) => (tot[k] += v));
  detail[p] = { worstFiles: perFileMiss.sort((a, b) => b[0] - a[0]).slice(0, 15), zeroUnique: zero.sort((a, b) => b[1] - a[1]), near: near.sort((a, b) => b[0] - a[0]) };
}
console.table(rowsOut); console.log(tot);
writeFileSync(`${S}/detail.json`, JSON.stringify(detail, null, 1));
