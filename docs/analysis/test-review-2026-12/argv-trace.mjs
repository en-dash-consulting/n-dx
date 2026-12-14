// Preloaded into spawned node processes (see trace-setup.mjs). Appends one
// line per process to $NDX_AUDIT_OUT/trace/<n>.jsonl: the test file that
// spawned it and its argv. Never throws: a tracing failure must not fail a CLI.
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

try {
  if (process.env.NDX_AUDIT_TEST && process.env.NDX_AUDIT_OUT) {
    const dir = join(process.env.NDX_AUDIT_OUT, "trace");
    mkdirSync(dir, { recursive: true });
    appendFileSync(
      join(dir, (process.pid % 16) + ".jsonl"),
      JSON.stringify({ t: process.env.NDX_AUDIT_TEST, a: process.argv.slice(1) }) + "\n",
    );
  }
} catch {}
