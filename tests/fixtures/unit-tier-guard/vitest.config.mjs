// A unit tier run under the real guard, for tests/e2e/unit-tier-guard.test.js.
// Files end in .case.js so the root suite (tests/**/*.test.js) never collects
// them. The register is register.md beside this file, through
// NDX_UNIT_TIER_REGISTER, which the e2e test sets.
import { hiddenChildProcessAlias } from "../../hidden-child-process-alias.mjs";

export default {
  resolve: { alias: [...hiddenChildProcessAlias] },
  test: {
    include: ["tests/unit/**/*.case.js"],
    globalSetup: ["../../setup-hermetic-run.js"],
    setupFiles: ["../../setup-hermetic-env.js"],
  },
};
