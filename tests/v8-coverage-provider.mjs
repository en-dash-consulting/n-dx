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
 * @module tests/v8-coverage-provider
 */

import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const fromVitest = createRequire(realpathSync(createRequire(import.meta.url).resolve("vitest/package.json")));

/** File URL of a module in the @vitest/coverage-v8 that vitest itself uses. */
export function stockCoverageUrl(specifier = "@vitest/coverage-v8") {
  return pathToFileURL(fromVitest.resolve(specifier)).href;
}

const stock = (await import(stockCoverageUrl())).default;

export default stock;
