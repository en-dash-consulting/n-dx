/**
 * Short titles written by the model on the paths that have no proposal call
 * to ride on: `add_item`, `edit_item`, `rex add`, `rex update --title`, on
 * both layouts. A fake completer stands in for the light-tier model.
 *
 * What is held here: one call only when a title runs past ten words; none for
 * a shorter title, an explicit short title, or `rex.generateShortTitles`
 * off; a create that never fails or waits because no model answered; a title
 * edit that drops the stored short title and writes another; and a generated
 * name that never takes one an open item already shows.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { resolveStore, resolveRexPaths } from "../../src/store/index.js";
import { handleAddItem, handleEditItem } from "../../src/cli/mcp-tools/index.js";
import { cmdUpdate } from "../../src/cli/commands/update.js";
import { cmdAdd } from "../../src/cli/commands/add.js";
import {
  cmdAddChange,
  cmdAddChangesFromDescriptions,
  draftChangesWith,
  parseChangeDraft,
  summaryPrompt,
} from "../../src/cli/commands/add-change.js";
import { buildAcceptedItems } from "../../src/cli/commands/analyze.js";
import { PRD_SCHEMA, TASK_QUALITY_RULES } from "../../src/analyze/analyze-shared.js";
import { setClaudeClient, setLLMConfig, setProjectDir, spawnClaude } from "../../src/analyze/llm-bridge.js";
import {
  setShortTitleCompleterFactory,
  shortTitlePrompt,
  whenShortTitlesSettle,
  type ShortTitleCompleter,
} from "../../src/analyze/short-title-generate.js";
import { loadGenerateShortTitles } from "../../src/core/short-title-policy.js";
import { loadPrdModel } from "../../src/store/prd-model-reader.js";
import { indexTree } from "../../src/schema/v2-rules.js";
import { copyV2Fixture, FIXTURE_CHANGE, FIXTURE_TASK } from "../helpers/v2-fixture.js";
import { readPRD, writePRD } from "../helpers/rex-dir-test-support.js";
import type { PRDDocument } from "../../src/schema/index.js";

const CAPABILITY = "a0000000-0000-4000-8000-000000000002";
const LONG = "Add the Apple Pay button to the Safari checkout page for returning shoppers on mobile";
const LONG_2 = "Rework the nightly export so that finance can reconcile refunds against the ledger";
/** Past ten words, and under the 80 characters a description's first line keeps as its title. */
const DESC = "Let a shopper on a phone pay in one tap at the end of checkout";
const DESC_2 = "Send finance a nightly export so they can reconcile refunds to the ledger";
const quiet = { env: {}, warn: () => {} };
const text = (r: { content: { text: string }[] }) => r.content[0].text;

let tmp: string;
/** The model: answers every prompt with `answer`. */
let complete: ReturnType<typeof vi.fn<ShortTitleCompleter>>;
/** How many times a completer was asked for: zero means generation never reached the model. */
let factory: ReturnType<typeof vi.fn>;
let answer: string;

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), "rex-short-title-gen-"));
  vi.spyOn(console, "log").mockImplementation(() => {});
  answer = "Apple Pay on Safari";
  complete = vi.fn<ShortTitleCompleter>(async () => answer);
  factory = vi.fn(async () => complete);
  setShortTitleCompleterFactory(factory as never);
});
afterEach(async () => {
  await whenShortTitlesSettle();
  setShortTitleCompleterFactory(undefined);
  vi.restoreAllMocks();
  await rm(tmp, { recursive: true, force: true });
});

const turnOff = () => writeFile(join(tmp, ".n-dx.json"), JSON.stringify({ rex: { generateShortTitles: false } }));

describe("generated short titles on a v2 tree", () => {
  let rexDir: string;
  beforeEach(async () => {
    rexDir = await copyV2Fixture(join(tmp, ".rex"), "lf");
  });

  const add = async (args: Parameters<typeof handleAddItem>[3]) => handleAddItem(await resolveStore(rexDir), tmp, rexDir, args);
  const edit = async (args: Parameters<typeof handleEditItem>[2]) => handleEditItem(await resolveStore(rexDir), tmp, args);
  async function nodeById(id: string) {
    const model = await loadPrdModel(rexDir, quiet);
    return indexTree(model.tree, { includeTombstones: true }).resolve(id);
  }
  async function nodeByTitle(title: string) {
    const model = await loadPrdModel(rexDir, quiet);
    return indexTree(model.tree).entries.find((e) => e.node.title === title)?.node;
  }

  it("add_item answers before the model does, then stores the short title it wrote", async () => {
    let release!: () => void;
    complete.mockImplementationOnce(() => new Promise<string>((resolve) => { release = () => resolve(answer); }));
    const res = await add({ type: "change", title: LONG, touches: [CAPABILITY] });
    expect(res.isError).toBeFalsy();
    const { id } = JSON.parse(text(res));
    // The item exists while the model is still thinking.
    expect(await nodeById(id)).toMatchObject({ title: LONG });
    expect(await nodeById(id)).not.toHaveProperty("shortTitle");
    await vi.waitFor(() => expect(complete).toHaveBeenCalledTimes(1));
    release();
    await whenShortTitlesSettle();
    expect((await nodeById(id))?.shortTitle).toBe("Apple Pay on Safari");
    expect(complete).toHaveBeenCalledWith(shortTitlePrompt(LONG));
  });

  it("add_item makes no call for a title of ten words or fewer", async () => {
    const res = await add({ type: "change", title: "Let shoppers pay with a phone wallet", touches: [CAPABILITY] });
    await whenShortTitlesSettle();
    expect(res.isError).toBeFalsy();
    expect(factory).not.toHaveBeenCalled();
    expect(await nodeById(JSON.parse(text(res)).id)).not.toHaveProperty("shortTitle");
  });

  it("add_item keeps a short title it was given and makes no call", async () => {
    const res = await add({ type: "change", title: LONG, shortTitle: "Wallets", touches: [CAPABILITY] });
    await whenShortTitlesSettle();
    expect(factory).not.toHaveBeenCalled();
    expect((await nodeById(JSON.parse(text(res)).id))?.shortTitle).toBe("Wallets");
  });

  it("add_item creates the item without a short title when no model is configured or the call fails", async () => {
    factory.mockResolvedValueOnce(undefined);
    const noModel = await add({ type: "change", title: LONG, touches: [CAPABILITY] });
    await whenShortTitlesSettle();
    expect(noModel.isError).toBeFalsy();
    expect(await nodeById(JSON.parse(text(noModel)).id)).not.toHaveProperty("shortTitle");

    complete.mockRejectedValueOnce(new Error("claude: not logged in"));
    const failed = await add({ type: "change", title: LONG_2, touches: [CAPABILITY] });
    await whenShortTitlesSettle();
    expect(failed.isError).toBeFalsy();
    expect(await nodeById(JSON.parse(text(failed)).id)).toMatchObject({ title: LONG_2 });
    expect(await nodeById(JSON.parse(text(failed)).id)).not.toHaveProperty("shortTitle");
  });

  it("makes no call anywhere once rex.generateShortTitles is false", async () => {
    await turnOff();
    expect(await loadGenerateShortTitles(rexDir)).toBe(false);
    const res = await add({ type: "change", title: LONG, touches: [CAPABILITY] });
    await cmdAddChange(tmp, "task", { title: LONG_2, parent: FIXTURE_CHANGE });
    await whenShortTitlesSettle();
    expect(factory).not.toHaveBeenCalled();
    expect(await nodeById(JSON.parse(text(res)).id)).not.toHaveProperty("shortTitle");
  });

  it("reads the setting from rex's own config.json too, the project config winning", async () => {
    await writeFile(join(rexDir, "config.json"), JSON.stringify({ schema: "rex/v1", project: "t", adapter: "file", generateShortTitles: false }));
    expect(await loadGenerateShortTitles(rexDir)).toBe(false);
    await writeFile(join(tmp, ".n-dx.json"), JSON.stringify({ rex: { generateShortTitles: true } }));
    expect(await loadGenerateShortTitles(rexDir)).toBe(true);
  });

  it("drops a generated name an open item already shows, rather than refusing or duplicating it", async () => {
    answer = "Add Apple Pay"; // CH-1's title, and so its name
    const res = await add({ type: "change", title: LONG, touches: [CAPABILITY] });
    await whenShortTitlesSettle();
    expect(res.isError).toBeFalsy();
    expect(complete).toHaveBeenCalledTimes(1);
    expect(await nodeById(JSON.parse(text(res)).id)).not.toHaveProperty("shortTitle");
  });

  it("does not write a short title for a title that was edited while the model was answering", async () => {
    let release!: () => void;
    complete.mockImplementationOnce(() => new Promise<string>((resolve) => { release = () => resolve(answer); }));
    const { id } = JSON.parse(text(await add({ type: "change", title: LONG, touches: [CAPABILITY] })));
    await vi.waitFor(() => expect(complete).toHaveBeenCalledTimes(1));
    await edit({ id, title: "Apple Pay", shortTitle: "" });
    release();
    await whenShortTitlesSettle();
    expect(await nodeById(id)).toMatchObject({ title: "Apple Pay" });
    expect(await nodeById(id)).not.toHaveProperty("shortTitle");
  });

  it("edit_item with a new title drops the stored short title and writes another", async () => {
    await edit({ id: FIXTURE_CHANGE, shortTitle: "Old name" });
    answer = "Apple Pay for returning shoppers";
    const res = await edit({ id: FIXTURE_CHANGE, title: LONG });
    expect(res.isError).toBeFalsy();
    expect(JSON.parse(text(res)).item).not.toHaveProperty("shortTitle");
    await whenShortTitlesSettle();
    expect(await nodeById(FIXTURE_CHANGE)).toMatchObject({ title: LONG, shortTitle: "Apple Pay for returning shoppers" });
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it("edit_item with a new short title clears the stale one and asks nothing when the new title is short", async () => {
    await edit({ id: FIXTURE_CHANGE, shortTitle: "Old name" });
    await edit({ id: FIXTURE_CHANGE, title: "Add Apple Pay to checkout" });
    await whenShortTitlesSettle();
    expect(await nodeById(FIXTURE_CHANGE)).not.toHaveProperty("shortTitle");
    expect(factory).not.toHaveBeenCalled();
  });

  it("edit_item keeps a short title given in the same edit, and one untouched by an edit of other fields", async () => {
    await edit({ id: FIXTURE_CHANGE, title: LONG, shortTitle: "Wallets" });
    await whenShortTitlesSettle();
    expect((await nodeById(FIXTURE_CHANGE))?.shortTitle).toBe("Wallets");
    // Same title again, and another field: neither is a retitle.
    await edit({ id: FIXTURE_CHANGE, title: LONG, summary: "Pay by phone." });
    await whenShortTitlesSettle();
    expect((await nodeById(FIXTURE_CHANGE))?.shortTitle).toBe("Wallets");
    expect(factory).not.toHaveBeenCalled();
  });

  it("edit_item with the setting off clears the stale short title and makes no call", async () => {
    await edit({ id: FIXTURE_CHANGE, shortTitle: "Old name" });
    await turnOff();
    await edit({ id: FIXTURE_CHANGE, title: LONG });
    await whenShortTitlesSettle();
    expect(await nodeById(FIXTURE_CHANGE)).toMatchObject({ title: LONG });
    expect(await nodeById(FIXTURE_CHANGE)).not.toHaveProperty("shortTitle");
    expect(factory).not.toHaveBeenCalled();
  });

  it("rex add --title names a long title, and --no-short-title skips it", async () => {
    await cmdAddChange(tmp, "task", { title: LONG, parent: FIXTURE_CHANGE });
    await whenShortTitlesSettle();
    expect((await nodeByTitle(LONG))?.shortTitle).toBe("Apple Pay on Safari");
    expect(complete).toHaveBeenCalledTimes(1);

    await cmdAddChange(tmp, "task", { title: LONG_2, parent: FIXTURE_CHANGE, "no-short-title": "true" });
    await whenShortTitlesSettle();
    expect(await nodeByTitle(LONG_2)).not.toHaveProperty("shortTitle");
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it('rex add "<description>" names every long title it created in one call', async () => {
    answer = "1. One-tap phone checkout\n2. Nightly export for finance";
    await cmdAddChangesFromDescriptions(tmp, [DESC, "Fix login", DESC_2], {});
    await whenShortTitlesSettle();
    expect(complete).toHaveBeenCalledTimes(1);
    expect((await nodeByTitle(DESC))?.shortTitle).toBe("One-tap phone checkout");
    expect(await nodeByTitle("Fix login")).not.toHaveProperty("shortTitle");
    expect((await nodeByTitle(DESC_2))?.shortTitle).toBe("Nightly export for finance");
  });

  it("the Quick Add accept stores the short title the preview's call drafted, with no second call", async () => {
    await cmdAddChangesFromDescriptions(tmp, [DESC], { "generated-short-title": "  One-tap   phone checkout ", "no-short-title": "true" });
    await whenShortTitlesSettle();
    expect((await nodeByTitle(DESC))?.shortTitle).toBe("One-tap phone checkout");
    expect(factory).not.toHaveBeenCalled();
  });

  it("a passed-back short title an open item already shows is dropped, and the change is still added", async () => {
    await cmdAddChangesFromDescriptions(tmp, [DESC], { "generated-short-title": "Add Apple Pay", "no-short-title": "true" });
    expect(await nodeByTitle(DESC)).toBeDefined();
    expect(await nodeByTitle(DESC)).not.toHaveProperty("shortTitle");
  });

  it("rex update --title drops the stored short title and writes another; --short-title in the same update wins", async () => {
    await cmdUpdate(tmp, FIXTURE_TASK, { "short-title": "Button", quiet: "true" });
    await cmdUpdate(tmp, FIXTURE_TASK, { title: LONG, quiet: "true" });
    expect(await nodeById(FIXTURE_TASK)).not.toHaveProperty("shortTitle");
    await whenShortTitlesSettle();
    expect((await nodeById(FIXTURE_TASK))?.shortTitle).toBe("Apple Pay on Safari");
    expect(complete).toHaveBeenCalledTimes(1);

    await cmdUpdate(tmp, FIXTURE_TASK, { title: LONG_2, "short-title": "Export", quiet: "true" });
    await whenShortTitlesSettle();
    expect(await nodeById(FIXTURE_TASK)).toMatchObject({ title: LONG_2, shortTitle: "Export" });
    expect(complete).toHaveBeenCalledTimes(1);
  });
});

describe("generated short titles on a v1 folder tree", () => {
  beforeEach(() => {
    writePRD(tmp, {
      schema: "rex/v1",
      title: "test",
      items: [{
        id: "epic-1", title: "Epic", level: "epic", status: "pending",
        children: [{
          id: "feature-1", title: "Feature", level: "feature", status: "pending",
          children: [{ id: "task-a", title: "Add the refund button", shortTitle: "Refund button", level: "task", status: "pending" }],
        }],
      }],
    } as PRDDocument);
  });

  const find = (match: (item: PRDDocument["items"][number]) => boolean) => {
    const walk = (items: PRDDocument["items"]): PRDDocument["items"][number] | undefined => {
      for (const i of items) {
        if (match(i)) return i;
        const hit = i.children && walk(i.children);
        if (hit) return hit;
      }
      return undefined;
    };
    return walk(readPRD(tmp).items);
  };

  it("add_item names a long title after the write, and a short one not at all", async () => {
    const { rexDir } = resolveRexPaths(tmp);
    const store = await resolveStore(rexDir);
    const long = await handleAddItem(store, tmp, rexDir, { title: LONG, level: "task", parentId: "feature-1" });
    const short = await handleAddItem(store, tmp, rexDir, { title: "Fix login", level: "task", parentId: "feature-1" });
    await whenShortTitlesSettle();
    expect(long.isError).toBeFalsy();
    expect(short.isError).toBeFalsy();
    expect(find((i) => i.title === LONG)?.shortTitle).toBe("Apple Pay on Safari");
    expect(find((i) => i.title === "Fix login")).not.toHaveProperty("shortTitle");
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it("rex add names a long title, and creates the item when no model answers", async () => {
    await cmdAdd(tmp, "task", { title: LONG, parent: "feature-1", "no-reshape": "true" });
    await whenShortTitlesSettle();
    expect(find((i) => i.title === LONG)?.shortTitle).toBe("Apple Pay on Safari");

    factory.mockResolvedValueOnce(undefined);
    await cmdAdd(tmp, "task", { title: LONG_2, parent: "feature-1", "no-reshape": "true" });
    await whenShortTitlesSettle();
    expect(find((i) => i.title === LONG_2)).toBeDefined();
    expect(find((i) => i.title === LONG_2)).not.toHaveProperty("shortTitle");
  });

  it("edit_item and rex update drop the stored short title on a retitle and write another", async () => {
    const store = await resolveStore(resolveRexPaths(tmp).rexDir);
    await handleEditItem(store, tmp, { id: "task-a", title: LONG });
    expect(find((i) => i.id === "task-a")).not.toHaveProperty("shortTitle");
    await whenShortTitlesSettle();
    expect(find((i) => i.id === "task-a")?.shortTitle).toBe("Apple Pay on Safari");

    await cmdUpdate(tmp, "task-a", { title: "Refunds", quiet: "true" });
    await whenShortTitlesSettle();
    expect(find((i) => i.id === "task-a")).toMatchObject({ title: "Refunds" });
    expect(find((i) => i.id === "task-a")).not.toHaveProperty("shortTitle");
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it("an accepted analyze proposal keeps the short title its own call wrote", async () => {
    const { items } = await buildAcceptedItems([{
      epic: { title: "Payments", source: "test" },
      features: [{
        title: LONG_2, shortTitle: "Finance export", source: "test", description: "d",
        tasks: [
          { title: LONG, shortTitle: "Apple Pay on Safari", source: "test", sourceFile: "", description: "d", acceptanceCriteria: ["c"] },
          { title: "Fix login", shortTitle: "Fix login", source: "test", sourceFile: "", description: "d", acceptanceCriteria: ["c"] },
        ],
      }],
    }] as never);
    const feature = items[0].children![0];
    expect(feature.shortTitle).toBe("Finance export");
    expect(feature.children![0].shortTitle).toBe("Apple Pay on Safari");
    // One that only repeats the title is not stored.
    expect(feature.children![1]).not.toHaveProperty("shortTitle");
  });
});

describe("the summary draft that also names the change", () => {
  it("asks for a Short title line only when told to, and reads it back", async () => {
    expect(summaryPrompt("text")).toContain("Reply with the sentences only.");
    expect(summaryPrompt("text", true)).toContain("Short title:");

    const prompts: string[] = [];
    const drafts = await draftChangesWith(
      [LONG, "Fix login"],
      async (prompt) => {
        prompts.push(prompt);
        return prompt.includes("Short title:") ? "Lets shoppers pay in one tap.\nShort title: Apple Pay on Safari" : "Lets people sign in again.";
      },
      (t) => t === LONG,
    );
    expect(prompts).toHaveLength(2);
    expect(drafts).toEqual([
      { summary: "Lets shoppers pay in one tap.", shortTitle: "Apple Pay on Safari" },
      { summary: "Lets people sign in again." },
    ]);
  });

  it("keeps the summary when the model leaves the short title out or runs it long", () => {
    expect(parseChangeDraft("Lets shoppers pay in one tap.", LONG, true)).toEqual({ summary: "Lets shoppers pay in one tap." });
    expect(parseChangeDraft(`Pay in one tap.\nShort title: ${LONG} and more`, LONG, true)).toEqual({ summary: "Pay in one tap." });
  });
});

describe("the analyze prompts under rex.generateShortTitles", () => {
  const PROMPT = `${PRD_SCHEMA}\n\n${TASK_QUALITY_RULES}`;
  const capture = () => {
    const prompts: string[] = [];
    setClaudeClient({ mode: "cli", complete: async ({ prompt }: { prompt: string }) => { prompts.push(prompt); return { text: "[]" }; } } as never);
    return prompts;
  };

  beforeEach(() => {
    setLLMConfig({ vendor: "claude" });
    setProjectDir(tmp, "test");
  });
  // The bridge is module state: point it back at the inherited cwd before the
  // outer afterEach deletes tmp, or a later file in this worker spawns there.
  afterEach(() => setProjectDir(process.cwd()));

  it("ask for a short title by default", async () => {
    const prompts = capture();
    await spawnClaude(PROMPT, "m");
    expect(prompts[0]).toBe(PROMPT);
    expect(prompts[0]).toContain('"shortTitle"');
  });

  it("stop asking once the setting is false", async () => {
    await turnOff();
    const prompts = capture();
    await spawnClaude(PROMPT, "m");
    expect(prompts[0]).not.toMatch(/short ?title/i);
    expect(prompts[0]).toContain('"summary"?: string');
  });
});
