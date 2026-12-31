// Files that leave work running for the next file in one shared worker, for
// tests/e2e/unit-tier-guard.test.js. One worker, isolation off, files in path
// order: each `*-leaks` file runs just before the file its leak lands in.
// Files end in .case.js so the root suite (tests/**/*.test.js) never collects
// them. The register is register.md beside this file, through
// NDX_UNIT_TIER_REGISTER, which the e2e test sets.
import { hiddenChildProcessAlias } from "../../hidden-child-process-alias.mjs";

class PathOrder {
  async shard(files) {
    return files;
  }
  async sort(files) {
    return [...files].sort((a, b) => a.moduleId.localeCompare(b.moduleId));
  }
}

export default {
  resolve: { alias: [...hiddenChildProcessAlias] },
  test: {
    include: ["tests/**/*.case.js"],
    isolate: false,
    maxWorkers: 1,
    fileParallelism: false,
    sequence: { sequencer: PathOrder },
    globalSetup: ["../../setup-hermetic-run.js"],
    setupFiles: ["../../setup-hermetic-env.js"],
  },
};
