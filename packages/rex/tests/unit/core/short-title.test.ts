import { describe, it, expect } from "vitest";
import {
  assertNameUpdateAllowed,
  assertShortTitleAvailable,
  describeSharedNames,
  findNameCollision,
  findSharedNames,
  nameCheckBeforeWrite,
  holdsName,
  shownName,
  ShortTitleCollisionError,
  type NamedItem,
} from "../../../src/core/short-title.js";

const item = (id: string, title: string, status: string, extra: Partial<NamedItem> = {}): NamedItem => ({ id, title, status, ...extra });

describe("shownName", () => {
  it("is the short title when there is one, trimmed", () => {
    expect(shownName({ title: "Add Apple Pay to the checkout page", shortTitle: "  Apple Pay " })).toBe("Apple Pay");
  });

  it("falls back to the title when the short title is absent, blank or not a string", () => {
    expect(shownName({ title: "Add Apple Pay" })).toBe("Add Apple Pay");
    expect(shownName({ title: "Add Apple Pay", shortTitle: "   " })).toBe("Add Apple Pay");
    expect(shownName({ title: "Add Apple Pay", shortTitle: 3 })).toBe("Add Apple Pay");
  });
});

describe("holdsName", () => {
  it("holds for pending, in_progress, failing, blocked and deferred, and a missing status", () => {
    for (const s of ["pending", "in_progress", "failing", "blocked", "deferred", undefined]) expect(holdsName(s)).toBe(true);
  });

  it("does not hold for completed, cancelled or deleted", () => {
    for (const s of ["completed", "cancelled", "deleted"]) expect(holdsName(s)).toBe(false);
  });
});

describe("findNameCollision", () => {
  const items: NamedItem[] = [
    item("a", "Add Apple Pay to checkout", "in_progress", {
      shortTitle: "Apple Pay",
      children: [item("a1", "Wire the button", "pending")],
    }),
    item("b", "Refunds", "completed"),
    item("c", "Gift cards", "deferred"),
  ];

  it("matches an open item's short title, ignoring case and extra whitespace", () => {
    expect(findNameCollision(items, " apple   PAY ")?.id).toBe("a");
  });

  it("matches an open item's title when it has no short title, nested ones included", () => {
    expect(findNameCollision(items, "Gift cards")?.id).toBe("c");
    expect(findNameCollision(items, "wire the button")?.id).toBe("a1");
  });

  it("does not match the full title of an item whose shown name is its short title", () => {
    expect(findNameCollision(items, "Add Apple Pay to checkout")).toBeUndefined();
  });

  it("exempts completed items", () => {
    expect(findNameCollision(items, "Refunds")).toBeUndefined();
  });

  it("treats names that differ only in Unicode normalization form as equal", () => {
    const open = [item("n", "Caf\u00e9 menu", "pending")]; // NFC: precomposed é
    expect(findNameCollision(open, "Cafe\u0301 menu")?.id).toBe("n"); // NFD: e + combining acute
    expect(findNameCollision([item("w", "\uFF37allets", "pending")], "Wallets")?.id).toBe("w"); // fullwidth W (NFKC)
  });

  it("treats names that differ only by zero-width characters as equal", () => {
    const open = [item("z", "Wallets", "pending")];
    for (const zw of ["\u200B", "\u200C", "\u200D", "\uFEFF"]) {
      expect(findNameCollision(open, `Wal${zw}lets`)?.id).toBe("z");
    }
    expect(findNameCollision([item("z2", "Wal\u200Blets", "pending")], "Wallets")?.id).toBe("z2");
  });

  it("skips the item itself", () => {
    expect(findNameCollision(items, "Apple Pay", "a")).toBeUndefined();
  });
});

describe("assertShortTitleAvailable", () => {
  const items: NamedItem[] = [
    item("a", "Add Apple Pay to checkout", "blocked", { shortTitle: "Apple Pay", displayId: "CH-1", type: "change" }),
    item("b", "Refunds", "completed"),
    item("f", "Gift cards", "failing"),
  ];

  it("refuses a failing item's shown name", () => {
    expect(() => assertShortTitleAvailable(items, "gift cards", { id: "x" })).toThrow(ShortTitleCollisionError);
  });

  it("refuses a failing item an open item's shown name", () => {
    expect(() => assertShortTitleAvailable(items, "Apple Pay", { id: "f", status: "failing" })).toThrow(/Apple Pay/);
  });

  it("refuses a short title an open item shows, naming that item", () => {
    let error: unknown;
    try {
      assertShortTitleAvailable(items, "Apple Pay", { id: "x" });
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(ShortTitleCollisionError);
    expect((error as ShortTitleCollisionError).collidingId).toBe("a");
    expect((error as Error).message).toContain("Apple Pay");
    expect((error as Error).message).toContain("Add Apple Pay to checkout");
    expect((error as Error).message).toContain("CH-1");
    expect((error as Error).message).toContain("change");
  });

  it("accepts a short title only completed items show", () => {
    expect(() => assertShortTitleAvailable(items, "Refunds", { id: "x" })).not.toThrow();
  });

  it("accepts a blank short title, which clears it", () => {
    expect(() => assertShortTitleAvailable(items, "  ", { id: "x" })).not.toThrow();
    expect(() => assertShortTitleAvailable(items, undefined)).not.toThrow();
  });

  it("accepts the item keeping its own name", () => {
    expect(() => assertShortTitleAvailable(items, "Apple Pay", { id: "a" })).not.toThrow();
  });

  it("does not hold a completed item's own short title against open items", () => {
    expect(() => assertShortTitleAvailable(items, "Apple Pay", { id: "b", status: "completed" })).not.toThrow();
  });
});

describe("assertNameUpdateAllowed", () => {
  const items: NamedItem[] = [
    item("a", "Add Apple Pay to checkout", "pending", { shortTitle: "Apple Pay" }),
    item("b", "Refunds", "pending"),
    item("c", "Gift cards", "completed"),
    item("d", "Store credit", "cancelled"),
  ];
  const self = (id: string) => items.find((i) => i.id === id)!;

  it("refuses a new title an open item shows, on an item whose title is its name", () => {
    expect(() => assertNameUpdateAllowed(items, self("b"), { title: "apple pay" })).toThrow(/Title "apple pay".*Apple Pay/);
  });

  it("accepts a new title on an item whose short title is its name", () => {
    expect(() => assertNameUpdateAllowed(items, self("a"), { title: "Refunds" })).not.toThrow();
  });

  it("refuses clearing a short title when the title it falls back to is taken", () => {
    const withShort = [...items, item("e", "Refunds", "pending", { shortTitle: "Money back" })];
    expect(() => assertNameUpdateAllowed(withShort, withShort[4], { shortTitle: undefined })).toThrow(ShortTitleCollisionError);
  });

  it("refuses reopening a completed or cancelled item whose name an open item now shows", () => {
    const open = [...items, item("g", "Gift cards v2", "pending", { shortTitle: "Gift cards" }), item("s", "Store credit", "pending")];
    for (const [id, status] of [["c", "pending"], ["c", "failing"], ["d", "pending"]] as const) {
      let error: unknown;
      try {
        assertNameUpdateAllowed(open, open.find((i) => i.id === id)!, { status });
      } catch (err) {
        error = err;
      }
      expect(error).toBeInstanceOf(ShortTitleCollisionError);
      expect((error as Error).message).toMatch(/^Reopening this item/);
      expect((error as Error).message).toContain("new short title");
    }
  });

  it("accepts a reopen that brings a new short title, and a reopen with no clash", () => {
    const open = [...items, item("g", "Gift cards v2", "pending", { shortTitle: "Gift cards" })];
    expect(() => assertNameUpdateAllowed(open, self("c"), { status: "pending", shortTitle: "Gift cards, first try" })).not.toThrow();
    expect(() => assertNameUpdateAllowed(items, self("c"), { status: "pending" })).not.toThrow();
  });

  it("does not check an update that keeps the name of an item that stays open", () => {
    const dup = [item("x", "Wallets", "pending"), item("y", "Wallets", "pending")];
    expect(() => assertNameUpdateAllowed(dup, dup[0], { title: "Wallets", status: "in_progress" })).not.toThrow();
  });

  it("does not check an update that closes the item", () => {
    expect(() => assertNameUpdateAllowed(items, self("b"), { title: "Apple Pay", status: "completed" })).not.toThrow();
  });
});

describe("nameCheckBeforeWrite", () => {
  it("is undefined for an update that touches no name field or status", () => {
    expect(nameCheckBeforeWrite("b", { priority: "high" } as never)).toBeUndefined();
  });

  it("finds the item in the tree it is given and checks it there", () => {
    const tree: NamedItem[] = [item("p", "Parent", "pending", { children: [item("k", "Kid", "completed"), item("o", "Other", "pending")] })];
    expect(() => nameCheckBeforeWrite("k", { title: "other", status: "pending" })!(tree)).toThrow(/Other/);
    expect(() => nameCheckBeforeWrite("k", { title: "other" })!(tree)).not.toThrow();
  });
});

describe("findSharedNames", () => {
  it("groups open items that show one name, ignoring closed ones, and names each in the message", () => {
    const tree: NamedItem[] = [
      item("a", "Let shoppers pay by phone", "pending", { shortTitle: "Wallets", type: "change", displayId: "CH-1" }),
      item("b", "Phone wallets", "in_progress", { shortTitle: "wallets", type: "task" }),
      item("c", "Wallets", "completed"),
      item("d", "Refunds", "pending", { children: [item("e", "Refunds", "blocked")] }),
      item("f", "Gift cards", "pending"),
    ];
    const groups = findSharedNames(tree);
    expect(groups.map((g) => g.map((i) => i.id))).toEqual([["a", "b"], ["d", "e"]]);
    const [wallets] = describeSharedNames(groups);
    expect(wallets).toContain('"Wallets"');
    expect(wallets).toContain("CH-1, a");
    expect(wallets).toContain('"Phone wallets" [b]');
    expect(wallets).not.toContain("[c]");
  });

  it("is empty when every open name is unique", () => {
    expect(findSharedNames([item("a", "One", "pending"), item("b", "One", "completed")])).toEqual([]);
  });
});
