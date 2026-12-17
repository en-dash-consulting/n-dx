#!/usr/bin/env node
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { startServer } from "../src/server.js";

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  console.log("ndx simple [dir] [--port=N]\n\nA plain-language front end for n-dx. Runs on 127.0.0.1 only.");
  process.exit(0);
}
const portArg = args.find((a) => a.startsWith("--port="));
const port = portArg ? Number(portArg.slice(7)) : 0;
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error("Port must be a number between 0 and 65535.");
  process.exit(2);
}
const projectDir = resolve(args.find((a) => !a.startsWith("--")) ?? ".");
if (!existsSync(resolve(projectDir, ".ndx")) && !existsSync(resolve(projectDir, ".rex"))) {
  console.error(`No n-dx project in ${projectDir}. Run "ndx init" there first.`);
  process.exit(2);
}

const { url, server } = await startServer({ projectDir, port });
console.log(`\nSimple is running for ${projectDir}\n\n  Open: ${url}\n\nOnly this computer can reach it. Press Ctrl+C to stop.\n`);
const stop = () => server.close(() => process.exit(0));
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
