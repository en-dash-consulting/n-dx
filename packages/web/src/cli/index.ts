#!/usr/bin/env node

/**
 * n-dx web dashboard CLI
 *
 * Commands:
 *   serve [dir]     - Start the web dashboard server
 *   hub             - Start the machine-wide hub (registry + one server per repo)
 *   features [dir]  - Print the feature toggles as GET /api/features returns them
 */

import { resolve } from "node:path";
import { disableCwdCommandSearch, suppressKnownDeprecations, setVerbose, setDebug, watchParentProcess } from "@n-dx/llm-client";
import { startServer } from "../server/start.js";
import { startHub, DEFAULT_HUB_PORT } from "../hub/index.js";
import { buildFeaturesResponse } from "../server/routes-features.js";
import type { ViewerScope } from "../shared/index.js";

suppressKnownDeprecations();
// Windows: no bare command (git, gh, cmd.exe) is looked up in a project's
// directory before PATH, in this process or any child it starts.
disableCwdCommandSearch();

const VALID_SCOPES = new Set<ViewerScope>(["sourcevision", "rex", "hench"]);

const args = process.argv.slice(2);
const command = args[0];

let port = DEFAULT_HUB_PORT;
let scope: ViewerScope | undefined;
let tokenFile: string | undefined;
let ndxCli: string | undefined;

for (const a of args.slice(1)) {
  if (a.startsWith("--ndx-cli=")) {
    ndxCli = a.slice("--ndx-cli=".length);
  } else if (a.startsWith("--token-file=")) {
    tokenFile = a.slice("--token-file=".length);
  } else if (a.startsWith("--port=")) {
    port = parseInt(a.split("=")[1], 10);
  } else if (a.startsWith("--scope=")) {
    const val = a.split("=")[1] as ViewerScope;
    if (!VALID_SCOPES.has(val)) {
      console.error(`Invalid scope: ${val} (valid: ${[...VALID_SCOPES].join(", ")})`);
      process.exit(1);
    }
    scope = val;
  }
}

const targetArg = args.slice(1).find((a) => !a.startsWith("-"));

setVerbose(args.includes("--verbose"));
setDebug(args.includes("--debug"));

if (command === "serve") {
  // setDebug() above intentionally sets process.env.NDX_DEBUG so a one-shot
  // CLI invocation's own debug tracing propagates to whatever it spawns —
  // but "serve" is a long-running server, not a one-shot invocation. Left
  // in place, every rex/hench/sourcevision subprocess *any* dashboard
  // request spawns for the rest of this process's life would silently
  // inherit it. Individual command triggers pass --verbose/--debug
  // explicitly to the specific command they spawn when requested (see
  // routes-commands.ts), so undo the global env mutation here — this
  // process's own isVerbose()/isDebug() flags (for its heartbeat/error
  // output) are unaffected, since those read module-local state, not env.
  delete process.env.NDX_DEBUG;

  // A starter that names itself in NDX_PARENT_PID (a test helper, a parentWatch
  // spawn) is watched: once it is gone, the server's children are stopped and
  // the server gets SIGTERM, so on macOS and Linux its graceful shutdown runs.
  // On Windows `taskkill /T /F` force-stops the server and its tree instead,
  // so the graceful shutdown never runs. A no-op otherwise,
  // so `ndx start`, the hub's project servers and a hand-started server are
  // unaffected. Not on `hub`: it outlives whatever started it by design.
  watchParentProcess();

  const dir = resolve(targetArg || ".");
  const dev = args.includes("--dev");
  await startServer(dir, port, { dev, scope, tokenFile });
} else if (command === "hub") {
  // Same reasoning as "serve": the hub is long-running and spawns a server
  // per project, all of which would otherwise inherit NDX_DEBUG.
  delete process.env.NDX_DEBUG;

  const hub = await startHub({ port, tokenFile, ndxCli, log: (message) => console.log(message) });
  console.log(`n-dx hub listening on http://127.0.0.1:${hub.port} (registry: ${hub.registryPath})`);

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[hub] ${signal} — stopping project servers`);
    hub.close({ stopChildren: true }).then(
      () => process.exit(0),
      () => process.exit(1),
    );
  };
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
} else if (command === "features") {
  // `ndx export` reads the registry here (tests/e2e/cli-export.test.js checks
  // the published file against it): packages/core spawns, never imports web.
  const dir = resolve(targetArg || ".");
  process.stdout.write(JSON.stringify(buildFeaturesResponse(dir, { staticExport: args.includes("--static-export") })) + "\n");
} else {
  console.log(`n-dx web dashboard

Commands:
  serve [dir]     Start the web dashboard server
  hub             Start the machine-wide hub: project registry, one dashboard server per repository
  features [dir]  Print the feature toggles as JSON, as GET /api/features returns them;
                  --static-export turns off every feature a static export cannot serve

Options:
  --port=N                  Port to listen on (default: 3117)
  --scope=<package>         Restrict to a single package (sourcevision, rex, hench)
  --dev                     Enable dev mode (live reload)
  --verbose                 Show periodic "still serving" heartbeat while running
  --debug                   Show verbose output plus stack traces on error
`);
  if (command) {
    console.error(`Unknown command: ${command}`);
    process.exit(1);
  }
}
