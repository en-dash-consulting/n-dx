import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // Map local .js imports to .ts files, as the sibling packages do.
    alias: [{ find: /^(\..+)\.js$/, replacement: "$1.ts" }],
  },
  test: {
    include: ["tests/**/*.test.ts"],
    silent: "passed-only",
  },
});
