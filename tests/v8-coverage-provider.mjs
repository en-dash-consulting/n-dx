/**
 * Vitest's stock v8 coverage provider, for configs whose root cannot resolve it.
 *
 * `coverage.provider: "v8"` makes vitest import `@vitest/coverage-v8` from the
 * project root. The packages declare it; the repository root does not, and
 * pnpm does not hoist it, so the root config names this module as a custom
 * provider instead. It re-exports the very module object the built-in "v8"
 * provider would load — the copy pnpm links beside vitest itself — so the
 * root suites get the same provider, `autoAttachSubprocess` included.
 *
 * It must stay inside the repository root (jsdom workers cannot load a
 * provider module from outside it), and its default export must stay the
 * stock object rather than a copy (shared workers keep their inspector
 * session on it). `tests/per-test-coverage-provider.mjs` builds on it.
 *
 * Neither module imports a Node built-in. Vitest loads a custom provider in
 * each worker through its module runner, and an isolated test file has its
 * modules reset before it runs, so the provider is evaluated again after that
 * file's `vi.mock("node:fs")` (or node:module, node:path, node:url) is in
 * place, and a static import would get the fake. {@link nodeBuiltin} goes
 * around the runner instead.
 *
 * @module tests/v8-coverage-provider
 */

/**
 * The real Node built-in `id`, whatever a test file has mocked.
 * `process.getBuiltinModule` arrived in Node 22.3; on an older Node this falls
 * back to an import, which a test file's fake of that module can still reach.
 */
export async function nodeBuiltin(id) {
  return process.getBuiltinModule?.(id) ?? (await import(id));
}

const { realpathSync } = await nodeBuiltin("node:fs");
const { createRequire } = await nodeBuiltin("node:module");
const { pathToFileURL } = await nodeBuiltin("node:url");

const fromVitest = createRequire(realpathSync(createRequire(import.meta.url).resolve("vitest/package.json")));

/** File URL of a module in the @vitest/coverage-v8 that vitest itself uses. */
export function stockCoverageUrl(specifier = "@vitest/coverage-v8") {
  return pathToFileURL(fromVitest.resolve(specifier)).href;
}

const stock = (await import(stockCoverageUrl())).default;

export default stock;
