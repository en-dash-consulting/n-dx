import { readFileSync, readdirSync } from "node:fs";
const [S, R] = process.argv.slice(2);
const help = readFileSync(`${R}/packages/core/help.js`, "utf8");
const cmds = [...new Set([...help.matchAll(/^  ([a-z-]+): \{/gm)].map((m) => m[1]))];
const rows = []; for (const f of readdirSync(`${S}/trace`)) for (const l of readFileSync(`${S}/trace/${f}`, "utf8").split("\n")) if (l) try { rows.push(JSON.parse(l)); } catch {}
const entry = {}; const cmdFiles = new Map(); const sig = new Map(); let ndx = 0;
const SUBS = new Set(["rex", "hench", "sv", "sourcevision", "extensions", "hub", "prd", "migrate", "graview", "claim", "config", "auth", "trust", "add"]);
for (const r of rows) { const e = (r.a[0] ?? "").replace(R + "/", ""); entry[e.replace(/^.*node_modules\/.*$/, "node_modules/*").replace(/^\/.*$/, "(tmp/other)")] = (entry[e.replace(/^.*node_modules\/.*$/, "node_modules/*").replace(/^\/.*$/, "(tmp/other)")] ?? 0) + 1;
  if (!/packages\/core\/(cli\.js|bin\/)/.test(e)) continue; ndx++;
  const t = r.t.replace(R + "/", ""); if (!/^tests\/e2e\//.test(t)) continue;
  const args = r.a.slice(1); const pos = args.filter((a) => /^[a-z][a-z-]*$/.test(a)); const c = pos[0] ?? (args.find((a) => a.startsWith("-")) ?? "(none)");
  const sub = SUBS.has(c) && pos[1] ? pos[1] : ""; const flags = [...new Set(args.filter((a) => a.startsWith("-")).map((a) => a.split("=")[0]))].sort();
  (cmdFiles.get(c) ?? cmdFiles.set(c, new Set()).get(c)).add(t);
  const k = [c, sub, ...flags].filter(Boolean).join(" "); const s = sig.get(k) ?? sig.set(k, { n: 0, files: new Set() }).get(k); s.n++; s.files.add(t); }
console.log("node processes traced:", rows.length, " ndx CLI invocations:", ndx); console.log(Object.entries(entry).sort((a, b) => b[1] - a[1]).slice(0, 12));
const all = [...new Set([...cmds, "config", "rex", "hench", "sv", "sourcevision"])];
console.log("\ncommand: e2e files invoking it"); console.log(all.map((c) => `${c}=${cmdFiles.get(c)?.size ?? 0}`).join("  "));
console.log("registry commands never invoked by an e2e test:", cmds.filter((c) => !cmdFiles.has(c)).join(", "));
console.log("other first-args:", [...cmdFiles.keys()].filter((c) => !all.includes(c)).slice(0, 30).join(", "));
const s = [...sig].sort((a, b) => b[1].files.size - a[1].files.size);
console.log("\ndistinct signatures:", s.length, " in 1 file:", s.filter((x) => x[1].files.size === 1).length, " in >=3 files:", s.filter((x) => x[1].files.size >= 3).length, " invocations total:", s.reduce((a, x) => a + x[1].n, 0), " repeat invocations (beyond first per sig):", s.reduce((a, x) => a + x[1].n - 1, 0));
for (const [k, v] of s.slice(0, 22)) console.log(String(v.files.size).padStart(3), "files", String(v.n).padStart(4), "calls ", k);
