// Vitest setup file: tags every node process a test spawns with the test file
// that spawned it, by preloading argv-trace.mjs through NODE_OPTIONS.
//
// Reconstructed after the review; the original was not kept and this version
// has not been re-run.
import { fileURLToPath } from "node:url";
import { expect } from "vitest";

const trace = fileURLToPath(new URL("./argv-trace.mjs", import.meta.url));
process.env.NDX_AUDIT_TEST = expect.getState().testPath ?? "unknown";
process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ""} --import ${trace}`.trim();
