/**
 * An item's short title and the name the dashboard shows for it.
 *
 * The shown name is the short title when an item has one, else its title. It
 * must be unique among open items (pending, in_progress, failing, blocked,
 * deferred):
 * a short title that matches another open item's shown name is refused,
 * naming that item. Items in any other status (completed above all) are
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

/** A short title refused because an open item already shows that name. */
export class ShortTitleCollisionError extends Error {
  /** The open item whose shown name matches. */
  readonly collidingId: string;

  constructor(shortTitle: string, other: NamedItem) {
    const kind = typeof other.type === "string" ? other.type : typeof other.level === "string" ? other.level : "item";
    const ref = typeof other.displayId === "string" ? `${other.displayId}, ${other.id}` : other.id;
    const title = shortTitleOf(other) ? `"${shownName(other)}" (${other.title})` : `"${other.title}"`;
    super(
      `Short title "${shortTitle}" is already the name of open ${kind} ${title} [${ref}], status ${other.status ?? "pending"}. ` +
        "Names must be unique among pending, in-progress, failing, blocked and deferred items; choose another short title.",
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
