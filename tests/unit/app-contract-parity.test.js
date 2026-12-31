/**
 * What a project's server sends the desktop pages is written down twice:
 *   - packages/app/src/contract.ts            (the pages, which import no
 *                                              @n-dx/* package)
 *   - packages/web/src/shared/app-contract.ts (the server)
 *
 * The two files are the same file. A difference means the pages read an answer
 * the server does not give, and neither package's own typecheck can see it.
 *
 * The server's copy lands with the change that answers `/api/app/state`. The
 * two changes are built side by side, so until both are in, the comparison is
 * skipped when the server's copy is absent. Once it is here, drop the
 * condition: a missing copy is then a failure.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../..");
const pages = join(ROOT, "packages/app/src/contract.ts");
const server = join(ROOT, "packages/web/src/shared/app-contract.ts");

describe("the desktop app's contract", () => {
  it("is in the pages package, with its number and where the pages are served", () => {
    const text = readFileSync(pages, "utf-8");
    expect(text).toMatch(/export const APP_CONTRACT = \d+;/);
    expect(text).toContain('export const APP_PAGES_PATH = "/app/";');
  });

  it.runIf(existsSync(server))("is the same file on the server's side", () => {
    expect(readFileSync(server, "utf-8")).toBe(readFileSync(pages, "utf-8"));
  });
});
