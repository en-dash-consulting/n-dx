/**
 * Stands in for a vendor CLI or a test runner started through a shell: records
 * its pid and idles until killed. See preload.mjs.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const [dir, tool] = process.argv.slice(2);
writeFileSync(join(dir, `${tool}.leaf.pid`), String(process.pid));
setInterval(() => {}, 60_000);
