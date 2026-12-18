import { readFileSync, readdirSync, statSync } from "node:fs"; import { join, relative } from "node:path";
const R = process.argv[2];
function walk(d, out = []) { for (const f of readdirSync(d)) { if (["node_modules", "dist", "coverage", ".git", "fixtures"].includes(f)) continue; const p = join(d, f); statSync(p).isDirectory() ? walk(p, out) : /\.(test|spec)\.[jt]sx?$/.test(f) && out.push(p); } return out; }
const groups = { root: walk(join(R, "tests")) }; for (const p of readdirSync(join(R, "packages"))) groups[p] = walk(join(R, "packages", p));
let grand = 0, grandDup = 0; const rows = []; const examples = [];
for (const [g, files] of Object.entries(groups)) {
  const titles = new Map(); let n = 0, lines = 0; const tier = { unit: 0, integration: 0, e2e: 0, other: 0 };
  for (const f of files) { const src = readFileSync(f, "utf8"); lines += src.split("\n").length; const rel = relative(R, f);
    tier[/\/e2e\//.test(rel) ? "e2e" : /\/integration\//.test(rel) ? "integration" : /\/unit\//.test(rel) ? "unit" : "other"]++;
    // body-normalised test cases: title + body hash
    for (const m of src.matchAll(/\b(?:it|test)(?:\.\w+)*\(\s*(["'`])((?:\\.|(?!\1).)*)\1/g)) { n++; const t = m[2].trim().toLowerCase(); if (!titles.has(t)) titles.set(t, new Set()); titles.get(t).add(rel); } }
  const dup = [...titles].filter(([, s]) => s.size > 1); const dupCases = dup.reduce((a, [, s]) => a + s.size - 1, 0);
  rows.push({ group: g, files: files.length, ...tier, testLines: lines, cases: n, titlesInMultipleFiles: dup.length, extraCopies: dupCases });
  grand += n; grandDup += dupCases; for (const [t, s] of dup.sort((a, b) => b[1].size - a[1].size).slice(0, 4)) examples.push(`${g}: "${t.slice(0, 70)}" x${s.size}`);
}
console.table(rows); console.log({ grand, grandDup }); console.log(examples.join("\n"));
