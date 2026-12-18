// For tests/e2e/per-test-coverage-provider.test.js: the shape of the web
// package's two projects (tests/vitest-isolation.mjs). The shared one runs in
// jsdom with isolation off, files sharing one worker, plus a test that spawns
// a CLI, for subprocess coverage. The isolated one holds the file that fakes
// Node built-ins: an isolated file has its modules reset before it runs, so
// vitest re-imports the provider after that file's mocks are in place.
const FAKES_BUILTINS = "fake-builtins.fixture.js";

export default {
  test: {
    maxWorkers: 1,
    coverage: {
      include: ["src/**"],
      autoAttachSubprocess: true,
      reporter: ["json"],
    },
    // Each project names its own files: `extends` concatenates `include`.
    projects: [
      {
        extends: true,
        test: { name: "shared", include: ["*.fixture.js"], exclude: [FAKES_BUILTINS], environment: "jsdom", isolate: false },
      },
      { extends: true, test: { name: "isolated", include: [FAKES_BUILTINS] } },
    ],
  },
};
