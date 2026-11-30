/**
 * Short titles of ten words or fewer: the deterministic truncation, the
 * clean-up of one a model proposed, and how a proposal's short title reaches
 * the change made from it.
 */
import { describe, it, expect } from "vitest";
import {
  MAX_SHORT_TITLE_WORDS,
  cleanGeneratedShortTitle,
  deriveShortTitle,
} from "../../../src/core/short-title.js";
import { parseProposalResponse } from "../../../src/analyze/reason.js";
import { addProposedChanges, changeInputsFromProposals } from "../../../src/recommend/changes-from-proposals.js";
import type { RuleNode, V2Tree } from "../../../src/schema/v2-rules.js";

const LONG = "Add the Apple Pay button to the Safari checkout page for returning shoppers on mobile";

describe("deriveShortTitle", () => {
  it("keeps a title of ten words or fewer whole, with whitespace collapsed", () => {
    expect(deriveShortTitle("  Add   Apple Pay ")).toBe("Add Apple Pay");
    const ten = "one two three four five six seven eight nine ten";
    expect(deriveShortTitle(ten)).toBe(ten);
  });

  it("cuts a longer title to ten words and marks the cut", () => {
    const out = deriveShortTitle(LONG);
    expect(out).toBe("Add the Apple Pay button to the Safari checkout page…");
    expect(out.split(/\s+/)).toHaveLength(MAX_SHORT_TITLE_WORDS);
  });

  it("drops punctuation left dangling at the cut", () => {
    expect(deriveShortTitle("one two three four five six seven eight nine ten, eleven")).toBe("one two three four five six seven eight nine ten…");
    expect(deriveShortTitle("one two three four five six seven eight nine — ten eleven")).toBe("one two three four five six seven eight nine…");
  });

  it("is deterministic", () => {
    expect(deriveShortTitle(LONG)).toBe(deriveShortTitle(LONG));
  });
});

describe("cleanGeneratedShortTitle", () => {
  it("keeps a model's short title, bounded to ten words", () => {
    expect(cleanGeneratedShortTitle(" Apple Pay on Safari ", LONG)).toBe("Apple Pay on Safari");
    expect(cleanGeneratedShortTitle(LONG, "Something else")).toBe(deriveShortTitle(LONG));
  });

  it("drops one that is empty, not a string, or just the title again", () => {
    expect(cleanGeneratedShortTitle("  ", LONG)).toBeUndefined();
    expect(cleanGeneratedShortTitle(undefined, LONG)).toBeUndefined();
    expect(cleanGeneratedShortTitle(7, LONG)).toBeUndefined();
    expect(cleanGeneratedShortTitle("Add Apple Pay", " Add  Apple Pay")).toBeUndefined();
  });
});

describe("a proposal's generated short title", () => {
  it("is read from the model's response, cleaned", () => {
    const [proposal] = parseProposalResponse(JSON.stringify([{
      epic: { title: "Payments" },
      features: [{
        title: "Wallet payments",
        shortTitle: "Wallets",
        tasks: [
          { title: LONG, shortTitle: "  Apple Pay on Safari  ", description: "d", acceptanceCriteria: ["c"] },
          { title: "Short one", description: "d", acceptanceCriteria: ["c"] },
        ],
      }],
    }]));
    expect(proposal.features[0].shortTitle).toBe("Wallets");
    expect(proposal.features[0].tasks[0].shortTitle).toBe("Apple Pay on Safari");
    expect(proposal.features[0].tasks[1]).not.toHaveProperty("shortTitle");
  });

  it("is carried onto the change made from the proposal", () => {
    const [input] = changeInputsFromProposals([{ title: LONG, shortTitle: "Apple Pay on Safari" }]);
    expect(input.shortTitle).toBe("Apple Pay on Safari");
  });

  it("is dropped, not refused, when an open item already shows that name", () => {
    const existing = { id: "old", type: "change", title: "Apple Pay on Safari", slug: "old", status: "pending" } as unknown as RuleNode;
    const tree: V2Tree = { product: [], changes: [existing] };
    let n = 0;
    const { nodes } = addProposedChanges(
      tree,
      changeInputsFromProposals([
        { title: LONG, shortTitle: "Apple Pay on Safari" },
        { title: "Another long proposal title that clearly runs on past the ten word limit", shortTitle: "Another proposal" },
      ]),
      { now: new Date("2026-11-30T00:00:00Z"), newId: () => `new-${++n}` },
    );
    expect(nodes).toHaveLength(2);
    expect(nodes[0]).not.toHaveProperty("shortTitle");
    expect(nodes[1]).toMatchObject({ shortTitle: "Another proposal" });
  });
});
