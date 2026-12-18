// Preload with `NODE_OPTIONS=--import <this file>` to find which process calls
// fetch. Logs the URL, argv and a short stack to $NDX_AUDIT_OUT/fetch-who.log,
// then refuses the request. Used to trace the update check that a `rex` on
// PATH made during `ndx init --no-llm`.
import { appendFileSync } from "node:fs";
import { join } from "node:path";

const log = join(process.env.NDX_AUDIT_OUT ?? ".", "fetch-who.log");
globalThis.fetch = (u) => {
  appendFileSync(
    log,
    JSON.stringify({
      u: String(u?.url ?? u),
      argv: process.argv.slice(1, 6),
      stack: new Error().stack.split("\n").slice(2, 6).join(" | "),
    }) + "\n",
  );
  return Promise.reject(new Error("blocked"));
};
