import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fixture } from "../src/source/fixture.js";

const PACKAGE = join(import.meta.dirname, "..");
const filesIn = (dir: string): string[] =>
  readdirSync(join(PACKAGE, dir), { recursive: true }).map((f) => join(PACKAGE, dir, String(f))).filter((f) => statSync(f).isFile());

/* Reads what `pnpm --filter @n-dx/app build` wrote, so that has to run first. */
describe("the built site", () => {
  const built = filesIn("dist").map((file) => ({ file, text: readFileSync(file, "utf-8") }));

  it("holds nothing of the invented project the tests use", () => {
    // Its longer names only: a word like "Claude" or "Routes" is not the fixture's own.
    const names = fixture.nodes.map((n) => n.label).filter((label) => label.split(" ").length > 2 || label === "trailnotes");
    expect(names.length).toBeGreaterThan(10);
    for (const { file, text } of built) expect(names.filter((name) => text.includes(name)), file).toEqual([]);
  });

  it("holds nothing of the sample shop the prototype was drawn with", () => {
    const shop = /baker(y|ies)|sourdough|croissant|my-shop|practice-shop/gi;
    for (const { file, text } of built) expect(text.match(shop) ?? [], file).toEqual([]);
  });

  it("names every file relative to the page", () => {
    const page = readFileSync(join(PACKAGE, "dist/index.html"), "utf-8");
    const links = [...page.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]!).filter((link) => !link.startsWith("data:"));
    expect(links.length).toBeGreaterThan(1);
    expect(links.filter((link) => !link.startsWith("./assets/"))).toEqual([]);
  });
});

describe("the source", () => {
  it("keeps to 140 characters a line and imports no other n-dx package", () => {
    // Jeremy's file is used as he wrote it.
    for (const file of filesIn("src").filter((f) => !f.includes("drop-in"))) {
      const text = readFileSync(file, "utf-8");
      expect(text.split("\n").filter((line) => line.length > 140), file).toEqual([]);
      expect(text, file).not.toMatch(/(?:from|import)\s*\(?\s*["']@n-dx\//);
    }
  });
});
