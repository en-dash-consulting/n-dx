/**
 * Loaded through NODE_OPTIONS=--import by scripts/hostile-profile.mjs. Reports
 * an unusual machine memory size to every node process of the run, so a test
 * whose verdict depends on the host's real memory shows up.
 *
 * NDX_HOSTILE_TOTALMEM and NDX_HOSTILE_FREEMEM are byte counts. Named imports
 * (`import { totalmem } from "node:os"`) see the change through
 * syncBuiltinESMExports.
 */
import os from "node:os";
import { syncBuiltinESMExports } from "node:module";

const total = Number(process.env.NDX_HOSTILE_TOTALMEM);
const free = Number(process.env.NDX_HOSTILE_FREEMEM);

if (Number.isSafeInteger(total) && total > 0 && Number.isSafeInteger(free) && free >= 0) {
  os.totalmem = () => total;
  os.freemem = () => free;
  syncBuiltinESMExports();
}
