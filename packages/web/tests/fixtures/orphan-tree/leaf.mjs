/**
 * Stands in for a vendor CLI or a test runner started through a shell:
 * registers as `<tool>-leaf` with the liveness probe and idles until killed or
 * until its probe connection closes.
 * See preload.mjs.
 */
import { reportLiveness } from "./report.mjs";

const [tool] = process.argv.slice(2);
reportLiveness(`${tool}-leaf`, (code) => process.exit(code));
setInterval(() => {}, 60_000);
