// For tests/e2e/per-test-coverage-provider.test.js: the shape of the web
// package's shared project (jsdom, isolation off, files sharing one worker),
// plus a test that spawns a CLI, for subprocess coverage.
export default {
  test: {
    include: ["*.fixture.js"],
    environment: "jsdom",
    isolate: false,
    maxWorkers: 1,
    coverage: {
      include: ["src/**"],
      autoAttachSubprocess: true,
      reporter: ["json"],
    },
  },
};
