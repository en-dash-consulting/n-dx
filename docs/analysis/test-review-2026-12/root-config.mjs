// Root vitest config for the review: the repository's own config, plus
// subprocess coverage, the per-test recorder and argv tracing of spawned CLIs.
//
// Run from the repository root with NDX_AUDIT_OUT set to an output directory
// and NDX_AUDIT_DIR set to an in-repo copy of this folder (see README.md).
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const out = process.env.NDX_AUDIT_OUT;
const dir = process.env.NDX_AUDIT_DIR;
if (!out || !dir) throw new Error("Set NDX_AUDIT_OUT and NDX_AUDIT_DIR");

const base = (await import(pathToFileURL(join(root, "vitest.config.js")).href)).default;

export default {
  ...base,
  test: {
    ...base.test,
    setupFiles: [...base.test.setupFiles, resolve(dir, "trace-setup.mjs")],
    coverage: {
      provider: "custom",
      customProviderModule: resolve(dir, "per-test-provider.mjs"),
      enabled: true,
      autoAttachSubprocess: true,
      include: ["packages/core/**/*.js", "scripts/**/*.mjs", "packages/*/dist/**/*.js", "packages/*/src/**/*.{ts,tsx}"],
      exclude: ["**/node_modules/**", "**/*.d.ts", "packages/web/dist/viewer/**"],
      reporter: ["json", "json-summary"],
      reportsDirectory: join(out, "cov", "root"),
      reportOnFailure: true,
    },
  },
};
