import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { GLOSSARY_TERMS, getGlossaryDefinition } from "../../../src/viewer/components/glossary-terms.js";
import { childTypeOf } from "../../../src/shared/item-type.js";

const REQUIRED_TERMS = [
  "zone",
  "zone pin",
  "enrichment pass",
  "archetype",
  "guard rail",
  "epic / feature / task",
  "Change",
  "Task",
  "Subtask",
  "Inbox",
  "area scan",
  "Runs as one task",
  "worktree anchor",
  "cohesion",
  "coupling",
  "cross-zone import",
];

describe("GLOSSARY_TERMS", () => {
  it("holds exactly the required terms, each with a non-empty definition", () => {
    const terms = GLOSSARY_TERMS.map((t) => t.term);
    expect(new Set(terms)).toEqual(new Set(REQUIRED_TERMS));
    // No duplicates.
    expect(terms.length).toBe(new Set(terms).size);
    for (const t of GLOSSARY_TERMS) {
      expect(t.definition.trim().length).toBeGreaterThan(0);
    }
  });
});

/**
 * The PRD-hierarchy definition has to describe the hierarchy the tree can
 * actually render. It first shipped saying "The three levels of the PRD
 * hierarchy" while `prd-tree` renders four level badges — Epic, Feature,
 * Task and Subtask — so a reader looking at a subtask was told it did not
 * exist. The chain is read from `childTypeOf`, the helper the tree itself
 * uses, rather than restated here: add a type there and this fails until the
 * definition accounts for it.
 *
 * The walk stops on a repeat rather than on `null`, because a type may hold
 * its own kind — rex allows a subtask under a subtask, so `subtask`'s child
 * type is `subtask`.
 */
describe("epic / feature / task definition matches the rendered hierarchy", () => {
  function levelChain(): string[] {
    const chain: string[] = ["epic"];
    for (let next = childTypeOf("epic"); next && !chain.includes(next); next = childTypeOf(next)) {
      chain.push(next);
    }
    return chain;
  }

  it("names every level the PRD tree can render", () => {
    const definition = getGlossaryDefinition("epic / feature / task")!;
    const unmentioned = levelChain().filter(
      (level) => !definition.toLowerCase().includes(level),
    );
    expect(unmentioned).toEqual([]);
  });

  it("does not claim a level count that contradicts the hierarchy", () => {
    const definition = getGlossaryDefinition("epic / feature / task")!;
    const claimed = definition.match(/\b(two|three|four|five)\s+levels\b/i)?.[1];
    if (claimed) {
      const asNumber = { two: 2, three: 3, four: 4, five: 5 }[claimed.toLowerCase()];
      expect(asNumber).toBe(levelChain().length);
    }
  });
});

describe("getGlossaryDefinition", () => {
  it("returns the definition for a known term", () => {
    expect(getGlossaryDefinition("zone")).toBe(
      GLOSSARY_TERMS.find((t) => t.term === "zone")!.definition,
    );
  });

  it("returns undefined for an unknown term", () => {
    expect(getGlossaryDefinition("not-a-real-term")).toBeUndefined();
  });
});

/**
 * Every glossary term must be rendered by at least one view or component —
 * otherwise the glossary is dead copy nobody sees. `GlossaryLine` is always
 * invoked as `h(GlossaryLine, { term: "<term>" })`, so a term "is rendered"
 * when that literal string appears as a `term` prop somewhere under
 * `src/viewer/`. This is a textual scan (same technique as
 * `boundary-check.test.ts`) rather than a render pass, so it also catches a
 * term that was added to the glossary but never wired into any view.
 */
describe("glossary term coverage", () => {
  const VIEWER_SRC = join(import.meta.dirname!, "..", "..", "..", "src", "viewer");

  function collectTsFiles(dir: string): string[] {
    const files: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        files.push(...collectTsFiles(full));
      } else if (entry.isFile() && /\.tsx?$/.test(entry.name)) {
        files.push(full);
      }
    }
    return files;
  }

  function findGlossaryLineTerms(): Set<string> {
    const used = new Set<string>();
    // A term is wired by a visible GlossaryLine or by an InfoTip (the ⓘ) — both
    // read the same definition, so either one puts it in front of a reader.
    const re = /(?:GlossaryLine|InfoTip),\s*\{\s*term:\s*"([^"]+)"/g;
    for (const file of collectTsFiles(VIEWER_SRC)) {
      const content = readFileSync(file, "utf-8");
      let m: RegExpExecArray | null;
      while ((m = re.exec(content)) !== null) {
        used.add(m[1]!);
      }
    }
    return used;
  }

  it("every glossary term is referenced by at least one view", () => {
    const used = findGlossaryLineTerms();
    const missing = REQUIRED_TERMS.filter((t) => !used.has(t));
    expect(missing).toEqual([]);
  });

  it("has no GlossaryLine call for a term the glossary does not define", () => {
    const used = findGlossaryLineTerms();
    const known = new Set(GLOSSARY_TERMS.map((t) => t.term));
    const unknown = [...used].filter((t) => !known.has(t));
    expect(unknown).toEqual([]);
  });
});
