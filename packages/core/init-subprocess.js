/**
 * The work `ndx init`'s animated UI (cli-ink.js) runs in child processes, so
 * synchronous file I/O never freezes the animation. Run with n-dx's own Node,
 * `process.execPath`:
 *
 *   init-subprocess.js read-model <configFile> <provider>
 *   init-subprocess.js readme <dir>
 *   init-subprocess.js assistants <dir> <enabledJson> <optionsJson> <activeVendor|"">
 *
 * Each prints one JSON value on stdout. A script file, not `node -e`: the
 * standalone executable runs a script path as `node` would, but not `-e`, and
 * it has no `node` on PATH to fall back on.
 *
 * @module n-dx/init-subprocess
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The model pinned for `provider` in a config file, or null. */
export function readModel(configFile, provider) {
  const config = JSON.parse(readFileSync(configFile, "utf8"));
  return config?.llm?.[provider]?.model ?? null;
}

async function main([command, ...args]) {
  switch (command) {
    case "read-model": {
      const [configFile, provider] = args;
      process.stdout.write(JSON.stringify(readModel(configFile, provider)));
      return;
    }
    case "readme": {
      const { generateTargetReadme } = await import("./readme-generator.js");
      try {
        process.stdout.write(JSON.stringify(generateTargetReadme(args[0]) || {}));
      } catch {
        process.stdout.write("{}");
      }
      return;
    }
    case "assistants": {
      const [dir, enabledJson, optionsJson, activeVendor] = args;
      const { setupAssistantIntegrations, formatInitReport } = await import("./assistant-integration.js");
      try {
        const results = setupAssistantIntegrations(dir, JSON.parse(enabledJson), JSON.parse(optionsJson));
        const lines = formatInitReport(results, { activeVendor: activeVendor || null });
        process.stdout.write(JSON.stringify({ lines, results }));
      } catch (e) {
        process.stdout.write(JSON.stringify({ err: String((e && e.message) || e) }));
        process.exitCode = 1;
      }
      return;
    }
    default:
      process.stderr.write(`init-subprocess: unknown command ${JSON.stringify(command)}\n`);
      process.exitCode = 2;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main(process.argv.slice(2));
}
