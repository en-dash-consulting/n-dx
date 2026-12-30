import { expect, it, vi } from "vitest";

// Fakes the built-ins a coverage provider module resolves itself with, the way
// some package tests do. Vitest loads a custom provider inside each worker
// through the module runner, so these fakes reach the provider's own imports
// unless it obtains its built-ins around the runner.
vi.mock("node:module", async (importOriginal) => ({
  ...(await importOriginal()),
  createRequire: () => ({ resolve: (id) => `/fake/${id}` }),
}));
vi.mock("node:fs", async (importOriginal) => ({
  ...(await importOriginal()),
  realpathSync: () => "/fake",
}));
vi.mock("node:path", () => ({}));
vi.mock("node:url", () => ({}));

const { sub } = await import("./src/math.js");

it("runs with node:module, node:fs, node:path and node:url faked", async () => {
  const { createRequire } = await import("node:module");
  expect(createRequire(import.meta.url).resolve("vitest")).toBe("/fake/vitest");
  expect(sub(3, 1)).toBe(2);
});
