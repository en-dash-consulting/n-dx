// Run-file handles left open or closed, for tests/integration/run-file-guard.test.ts.
export default {
  test: {
    include: ["*.fixture.ts"],
    setupFiles: ["../../setup-run-file-guard.ts"],
  },
};
