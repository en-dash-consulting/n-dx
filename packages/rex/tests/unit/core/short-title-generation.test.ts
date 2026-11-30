/**
 * Short titles of ten words or fewer: the ten-word bound, what a list shows
 * for an item, the clean-up of one a model proposed, how a proposal's short
 * title reaches the change made from it, the light-tier call that names an
 * item with no proposal call to ride on, and the setting that turns it off.
 */
import { describe, it, expect, vi } from "vitest";
import {
  MAX_SHORT_TITLE_WORDS,
  cleanGeneratedShortTitle,
  deriveShortTitle,
  displayTitle,
  dropClashingShortTitles,
  needsShortTitle,
} from "../../../src/core/short-title.js";
import { parseGenerateShortTitles } from "../../../src/core/short-title-policy.js";
import { PRD_SCHEMA, SHORT_TITLE_RULE, SHORT_TITLE_SCHEMA_FIELD, TASK_QUALITY_RULES, withoutShortTitleRequest } from "../../../src/analyze/analyze-shared.js";
import {
  cleanShortTitleAnswer,
  generateShortTitlesWith,
  parseShortTitlesAnswer,
  shortTitlePrompt,
  shortTitlesPrompt,
} from "../../../src/analyze/short-title-generate.js";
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

describe("displayTitle", () => {
  it("shows the stored short title, bounded to ten words", () => {
    expect(displayTitle({ title: LONG, shortTitle: " Apple Pay on Safari " })).toBe("Apple Pay on Safari");
    expect(displayTitle({ title: "T", shortTitle: LONG })).toBe(deriveShortTitle(LONG));
  });

  it("falls back to the whole title, never a ten-word cut of it", () => {
    expect(displayTitle({ title: LONG })).toBe(LONG);
    expect(displayTitle({ title: LONG, shortTitle: "  " })).toBe(LONG);
    expect(displayTitle({ title: LONG, shortTitle: null })).toBe(LONG);
  });
});

describe("needsShortTitle", () => {
  it("is true only past ten words", () => {
    expect(needsShortTitle("one two three four five six seven eight nine ten")).toBe(false);
    expect(needsShortTitle("  one two   three ")).toBe(false);
    expect(needsShortTitle("one two three four five six seven eight nine ten eleven")).toBe(true);
  });
});

describe("dropClashingShortTitles", () => {
  it("takes a generated short title off an item when an open item, or an earlier added one, shows it", () => {
    const existing = [{ id: "old", title: "Wallets", status: "pending" }, { id: "done", title: "Refunds", status: "completed" }];
    const added = [
      { id: "a", title: LONG, shortTitle: "wallets", status: "pending" },
      { id: "b", title: LONG, shortTitle: "Refunds", status: "pending", children: [{ id: "c", title: "Other long title", shortTitle: "refunds", status: "pending" }] },
    ];
    dropClashingShortTitles(existing, added);
    expect(added[0]).not.toHaveProperty("shortTitle");
    // A completed item does not hold its name.
    expect(added[1].shortTitle).toBe("Refunds");
    expect(added[1].children![0]).not.toHaveProperty("shortTitle");
  });
});

describe("rex.generateShortTitles", () => {
  it("is on unless a config says false; anything but a boolean is reported and read as on", () => {
    expect(parseGenerateShortTitles({})).toEqual({ enabled: true, warnings: [] });
    expect(parseGenerateShortTitles({ generateShortTitles: false })).toEqual({ enabled: false, warnings: [] });
    expect(parseGenerateShortTitles({ generateShortTitles: true }).enabled).toBe(true);
    const odd = parseGenerateShortTitles({ generateShortTitles: "off" });
    expect(odd.enabled).toBe(true);
    expect(odd.warnings[0]).toContain("rex.generateShortTitles");
  });
});

describe("the analyze prompts' short-title request", () => {
  it("is exactly the fragments withoutShortTitleRequest removes", () => {
    expect(PRD_SCHEMA.split(SHORT_TITLE_SCHEMA_FIELD)).toHaveLength(3);
    expect(TASK_QUALITY_RULES).toContain(SHORT_TITLE_RULE);
    const stripped = withoutShortTitleRequest(`${PRD_SCHEMA}\n\n${TASK_QUALITY_RULES}`);
    expect(stripped).not.toMatch(/short ?title/i);
    expect(stripped).toContain('"summary"?: string');
    expect(stripped).toContain("- Descriptions explain");
  });
});

describe("generateShortTitlesWith", () => {
  const TEN = "one two three four five six seven eight nine ten";

  it("makes no call for titles of ten words or fewer", async () => {
    const complete = vi.fn(async () => "x");
    expect(await generateShortTitlesWith(["Fix login", TEN], complete)).toEqual([undefined, undefined]);
    expect(complete).not.toHaveBeenCalled();
  });

  it("names one long title with one call", async () => {
    const complete = vi.fn(async (_prompt: string) => '"Apple Pay on Safari."\n');
    expect(await generateShortTitlesWith([LONG], complete)).toEqual(["Apple Pay on Safari"]);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(complete.mock.calls[0][0]).toBe(shortTitlePrompt(LONG));
  });

  it("names several long titles in one call and leaves the short ones out of it", async () => {
    const other = "Rework the nightly export so that finance can reconcile refunds against the ledger";
    const complete = vi.fn(async (_prompt: string) => "1. Apple Pay on Safari\n2) Nightly export for finance\n3. Not asked for");
    expect(await generateShortTitlesWith([LONG, "Fix login", other], complete)).toEqual(["Apple Pay on Safari", undefined, "Nightly export for finance"]);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(complete.mock.calls[0][0]).toBe(shortTitlesPrompt([LONG, other]));
    expect(complete.mock.calls[0][0]).not.toContain("Fix login");
  });

  it("leaves a title unnamed when the call fails, answers nothing, runs long or repeats the title", async () => {
    expect(await generateShortTitlesWith([LONG], async () => { throw new Error("no vendor"); })).toEqual([undefined]);
    expect(await generateShortTitlesWith([LONG], async () => "  \n")).toEqual([undefined]);
    expect(await generateShortTitlesWith([LONG], async () => `${LONG} and then some more words`)).toEqual([undefined]);
    expect(parseShortTitlesAnswer("1. Apple Pay\nnonsense", [LONG, LONG])).toEqual(["Apple Pay", undefined]);
  });

  it("cleans a labelled, quoted answer", () => {
    expect(cleanShortTitleAnswer("Short title: “Apple Pay on Safari”", LONG)).toBe("Apple Pay on Safari");
  });
});
