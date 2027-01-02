import type { Facts } from "./problems.js";

/*
 * WHAT IS ASKED INSIDE THE PAGE. Playwright sends each of these functions there
 * as text, so none may use anything from outside itself.
 */

export function lookAt(): Facts {
  const seen = (what: string) =>
    [...document.querySelectorAll<HTMLElement>(what)].filter((e) => e.checkVisibility({ visibilityProperty: true }));
  // One pixel is what rounding a width can come to.
  const wide = (e: Element) => e.scrollWidth > e.clientWidth + 1;
  const mains = seen("main, [role=main]");
  // Text of its own, or something that is there to be seen without any.
  const shows = (e: Element) => e.matches("img, svg, canvas, video, input, select, textarea")
    || [...e.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && !!n.textContent?.trim());
  // `.nx-head` is a page's title block, and `.sr` is only read aloud (src/ui/kit.tsx, src/ui/css/frame.css).
  const filled = seen("*").some((e) => mains[0]?.contains(e) && !e.closest("h1, nav, style, .nx-head, .sr") && shows(e));
  return {
    mains: mains.length, headings: seen("h1").length, empty: !filled,
    sideways: [
      ...(wide(document.documentElement) || wide(document.body) ? ["the page"] : []),
      ...(mains.some(wide) ? ["its main area"] : []),
    ],
  };
}

type Tabbed = typeof globalThis & { unreached?: Map<Element, string> };

/**
 * Notes every visible control, crosses each off as the keyboard comes to it,
 * and puts the keyboard at the top of the page. Answers how many there are.
 * A picture that is hidden from a screen reader says what the links beside it
 * say (src/ui/product-map.tsx), so its links are not counted.
 */
export function noteControls(): number {
  const controls = "a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [tabindex='0']";
  const unreached = new Map<Element, string>();
  for (const e of document.querySelectorAll<HTMLElement>(controls)) {
    const { width, height } = e.getBoundingClientRect();
    if (!width || !height || !e.checkVisibility({ visibilityProperty: true })) continue;
    if (e.matches(":disabled") || e.closest("[aria-hidden=true], [inert]")) continue;
    const said = e.getAttribute("aria-label") || e.textContent?.trim() || e.getAttribute("placeholder") || e.id;
    unreached.set(e, `"${said}" (${e.tagName.toLowerCase()})`);
  }
  (globalThis as Tabbed).unreached = unreached;
  document.body.tabIndex = -1;
  document.body.focus();
  document.body.removeAttribute("tabindex");
  document.addEventListener("focusin", (e) => void unreached.delete(e.target as Element));
  return unreached.size;
}

/** The ones it has not come to that are still there. */
export function stillUnreached(): string[] {
  const left = [...(globalThis as Tabbed).unreached ?? []];
  return left.filter(([e]) => e.checkVisibility({ visibilityProperty: true })).map(([, name]) => name);
}
