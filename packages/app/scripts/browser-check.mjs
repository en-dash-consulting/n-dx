#!/usr/bin/env node
/**
 * THE BUILT PAGES, OPENED IN A BROWSER. The tests draw them in jsdom, which
 * lays nothing out, loads no built file and has no real keyboard. This opens
 * every page that is drawn (scripts/browser/pages.ts) in Chromium, at both
 * sizes and in both looks, and walks through them by keyboard. What fails a
 * page is in scripts/browser/problems.ts.
 *
 * Needs `pnpm build` first, and Playwright's own Chromium or the browser that
 * NDX_APP_BROWSER names by its path. It never downloads one. `--list` asks for
 * every page and its files without a browser. ci.yml's `app-browser` job runs it.
 *
 * The rest is TypeScript, as the fake server it runs over is, so Vite loads it.
 */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const vite = await createServer({
  root, configFile: false, appType: "custom", logLevel: "error",
  server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true },
});
try {
  const { run } = await vite.ssrLoadModule("/scripts/browser/run.ts");
  process.exitCode = await run({ root, listOnly: process.argv.includes("--list"), browserPath: process.env.NDX_APP_BROWSER });
} finally {
  await vite.close();
}
