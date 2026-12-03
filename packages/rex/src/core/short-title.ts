/**
 * An item's short title and the name the dashboard shows for it.
 *
 * The shown name is the short title when an item has one, else its title. It
 * must be unique among open items (pending, in_progress, failing, blocked,
 * deferred):
 * a short title that matches another open item's shown name is refused,
 * naming that item, and so is a new title on an item whose title is its
 * name, a cleared short title, and a reopen ({@link nameCheckBeforeWrite}).
 * A duplicate that arrives with no check (a merge, an import, a hand edit) is
 * reported by `rex validate` and MCP health ({@link findSharedNames}).
 * Items in any other status (completed above all) are
 * exempt, so a follow-up to finished work may reuse its name. Names compare
 * as people see them: NFKC-normalized, zero-width characters removed,
 * trimmed, with runs of whitespace collapsed and case ignored.
 *
 * Works on v1 items and v2 change-layer nodes alike: both carry `id`,
 * `title`, `status` and `children`.
 *
 * @module rex/core/short-title
 */

/** Statuses whose items' shown names must be unique. A missing status reads as pending. */
export const NAME_HOLDING_STATUSES: ReadonlySet<string> = new Set(["pending", "in_progress", "failing", "blocked", "deferred"]);

/** The fields the name rule reads from an item or node. */
export interface NamedItem {
  id: string;
  title: string;
  shortTitle?: unknown;
  status?: string;
  displayId?: unknown;
  type?: unknown;
  level?: unknown;
  children?: readonly NamedItem[];
}

/** The most words a short title holds. */
export const MAX_SHORT_TITLE_WORDS = 10;

/** Whether `title` runs past {@link MAX_SHORT_TITLE_WORDS} words, so a list wants a short title for it. */
export function needsShortTitle(title: string): boolean {
  return title.trim().split(/\s+/).filter(Boolean).length > MAX_SHORT_TITLE_WORDS;
}

/**
 * `text` cut to {@link MAX_SHORT_TITLE_WORDS} words, with an ellipsis when
 * anything was cut. Bounds a short title (a generated one before it is stored,
 * a stored one before it is shown); never applied to a title, which is shown
 * whole when an item has no short title ({@link displayTitle}). Whitespace
 * runs collapse; a trailing comma, colon, semicolon or dash before the cut is
 * dropped.
 */
export function deriveShortTitle(text: string): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length <= MAX_SHORT_TITLE_WORDS) return words.join(" ");
  const kept = words.slice(0, MAX_SHORT_TITLE_WORDS).join(" ").replace(/[\s,;:\-–—]+$/u, "");
  return `${kept}…`;
}

/**
 * What a list shows for an item outside its open detail panel: its stored
 * short title, bounded to {@link MAX_SHORT_TITLE_WORDS} words, else its title
 * whole. The dashboard computes the same (the web package's
 * `components/impact-tags.ts`); a test there holds the two to one output.
 */
export function displayTitle(item: { title: string; shortTitle?: unknown }): string {
  const short = shortTitleOf(item);
  return short ? deriveShortTitle(short) : item.title;
}

/**
 * A short title an LLM proposed, made fit to store: trimmed and bounded to
 * {@link MAX_SHORT_TITLE_WORDS} words. Undefined when it is empty or just
 * repeats the title — an item without one shows its title.
 */
export function cleanGeneratedShortTitle(shortTitle: unknown, title: string): string | undefined {
  if (typeof shortTitle !== "string") return undefined;
  const cleaned = deriveShortTitle(shortTitle);
  if (!cleaned || cleaned === title.trim().replace(/\s+/g, " ")) return undefined;
  return cleaned;
}

/** The item's short title, trimmed, or undefined when it has none. */
export function shortTitleOf(item: { shortTitle?: unknown }): string | undefined {
  return typeof item.shortTitle === "string" && item.shortTitle.trim() ? item.shortTitle.trim() : undefined;
}

/** The name the UI shows: the short title, else the title. */
export function shownName(item: { title: string; shortTitle?: unknown }): string {
  return shortTitleOf(item) ?? item.title;
}

/** Whether an item in `status` holds its shown name against other open items. */
export function holdsName(status: string | undefined): boolean {
  return NAME_HOLDING_STATUSES.has(status ?? "pending");
}

/** Zero-width space, non-joiner and joiner, and the byte-order mark: invisible, so never part of a name. */
const ZERO_WIDTH = /[\u200B-\u200D\uFEFF]/g;

const nameKey = (name: string): string =>
  name.normalize("NFKC").replace(ZERO_WIDTH, "").trim().replace(/\s+/g, " ").toLowerCase();

/** The open item, other than `selfId`, whose shown name matches `name`. */
export function findNameCollision(items: readonly NamedItem[], name: string, selfId?: string): NamedItem | undefined {
  const key = nameKey(name);
  if (!key) return undefined;
  const stack = [...items];
  while (stack.length) {
    const item = stack.pop()!;
    if (item.id !== selfId && holdsName(item.status) && nameKey(shownName(item)) === key) return item;
    if (item.children) stack.push(...item.children);
  }
  return undefined;
}

/**
 * What gave an item the colliding name: a new short title, a new title (or a
 * cleared short title) on an item whose title is its name, or a reopen.
 */
export type NameCollisionCause = "shortTitle" | "title" | "reopen";

/** A name refused because an open item already shows it. */
export class ShortTitleCollisionError extends Error {
  /** The open item whose shown name matches. */
  readonly collidingId: string;

  constructor(name: string, other: NamedItem, cause: NameCollisionCause = "shortTitle") {
    const kind = typeof other.type === "string" ? other.type : typeof other.level === "string" ? other.level : "item";
    const ref = typeof other.displayId === "string" ? `${other.displayId}, ${other.id}` : other.id;
    const title = shortTitleOf(other) ? `"${shownName(other)}" (${other.title})` : `"${other.title}"`;
    const holder = `open ${kind} ${title} [${ref}], status ${other.status ?? "pending"}`;
    const rule = "Names must be unique among pending, in-progress, failing, blocked and deferred items";
    super(
      cause === "reopen"
        ? `Reopening this item would make its name "${name}" clash with ${holder}. ${rule}; give it a new short title first or in the same update, or rename the other item.`
        : cause === "title"
          ? `Title "${name}" would be this item's name, and is already the name of ${holder}. ${rule}; choose another title, or give this item a short title.`
          : `Short title "${name}" is already the name of ${holder}. ${rule}; choose another short title.`,
    );
    this.name = "ShortTitleCollisionError";
    this.collidingId = other.id;
  }
}

/**
 * Refuse `shortTitle` for the item `selfId` (absent for a new item) when an
 * open item in `items` already shows that name. A blank short title clears it
 * and is always accepted, as is any short title on an item whose own status
 * does not hold a name (`selfStatus`, pending when absent).
 */
export function assertShortTitleAvailable(
  items: readonly NamedItem[],
  shortTitle: string | undefined,
  self: { id?: string; status?: string } = {},
): void {
  const name = shortTitle?.trim();
  if (!name || !holdsName(self.status)) return;
  const other = findNameCollision(items, name, self.id);
  if (other) throw new ShortTitleCollisionError(name, other);
}

/**
 * Take off `added` — items about to be written, with their descendants — each
 * short title an open item in `existing`, or an earlier item of `added`,
 * already shows. For short titles a model wrote: a clash must not refuse the
 * work, so the item shows its title instead. Mutates `added`.
 */
export function dropClashingShortTitles(existing: readonly NamedItem[], added: readonly NamedItem[]): void {
  const taken: NamedItem[] = [...existing];
  const visit = (item: NamedItem): void => {
    const short = shortTitleOf(item);
    if (short && holdsName(item.status) && findNameCollision(taken, short, item.id)) delete item.shortTitle;
    taken.push({ id: item.id, title: item.title, shortTitle: item.shortTitle, status: item.status });
    for (const child of item.children ?? []) visit(child);
  };
  for (const item of added) visit(item);
}

/** The fields of an update that can change an item's shown name, or whether it holds one. */
export interface NameUpdate {
  title?: string;
  /** Present with no value (or a blank one) clears it, so the title becomes the name. */
  shortTitle?: string;
  status?: string;
}

/**
 * Refuse `updates` to `self` when they would give it a name another open item
 * already shows: a new short title, a new title on an item with no short
 * title, a cleared short title, or a reopen (from completed or cancelled to an
 * open status). An update that keeps the item's name and leaves it as open as
 * it was is not checked, so re-saving an unchanged name passes even where a
 * duplicate arrived by a path with no check (a merge, an import, a hand edit);
 * `rex validate` reports those ({@link findSharedNames}).
 */
export function assertNameUpdateAllowed(items: readonly NamedItem[], self: NamedItem, updates: NameUpdate): void {
  if (!holdsName(updates.status ?? self.status)) return;
  const next = {
    title: updates.title ?? self.title,
    shortTitle: "shortTitle" in updates ? updates.shortTitle : self.shortTitle,
  };
  const name = shownName(next);
  const reopening = !holdsName(self.status);
  if (!reopening && nameKey(name) === nameKey(shownName(self))) return;
  const other = findNameCollision(items, name, self.id);
  if (other) throw new ShortTitleCollisionError(name, other, reopening ? "reopen" : shortTitleOf(next) ? "shortTitle" : "title");
}

/** Every item in the tree, parents before their children, in document order. */
function flatten(items: readonly NamedItem[]): NamedItem[] {
  const out: NamedItem[] = [];
  const visit = (list: readonly NamedItem[]) => {
    for (const item of list) {
      out.push(item);
      if (item.children) visit(item.children);
    }
  };
  visit(items);
  return out;
}

/**
 * The name check for writing `updates` to item `id`, run against the items as
 * they stand (a store's `assertBeforeWrite`, under the PRD lock), or undefined
 * when the update touches neither the title, the short title nor the status.
 */
export function nameCheckBeforeWrite(
  id: string,
  updates: NameUpdate,
): ((items: readonly NamedItem[]) => void) | undefined {
  if (!("title" in updates) && !("shortTitle" in updates) && !("status" in updates)) return undefined;
  return (items) => {
    const self = flatten(items).find((item) => item.id === id);
    if (self) assertNameUpdateAllowed(items, self, updates);
  };
}

/** Open items that show the same name, in groups of two or more, in document order. */
export function findSharedNames(items: readonly NamedItem[]): NamedItem[][] {
  const byName = new Map<string, NamedItem[]>();
  for (const item of flatten(items)) {
    if (!holdsName(item.status)) continue;
    const key = nameKey(shownName(item));
    if (!key) continue;
    const group = byName.get(key);
    if (group) group.push(item);
    else byName.set(key, [item]);
  }
  return [...byName.values()].filter((g) => g.length > 1);
}

function describeItem(item: NamedItem): string {
  const kind = typeof item.type === "string" ? item.type : typeof item.level === "string" ? item.level : "item";
  const ref = typeof item.displayId === "string" ? `${item.displayId}, ${item.id}` : item.id;
  return `${kind} "${item.title}" [${ref}]`;
}

/** One line per group of open items sharing a shown name, naming each item. */
export function describeSharedNames(groups: readonly NamedItem[][]): string[] {
  return groups.map(
    (g) => `Open items share the name "${shownName(g[0])}": ${g.map(describeItem).join(", ")}. Give each but one a different short title.`,
  );
}
