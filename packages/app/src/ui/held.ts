import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { Hold } from "./act-button.js";
import type { Req } from "./model.js";

/*
 * WHAT BECOMES OF A ROW ONCE ITS BUTTON WAS PRESSED, for every list whose rows
 * move on when their act is done: how long it stays to be read, and where the
 * keyboard goes when it leaves.
 */

/** Requests as they were when their button was pressed, while the act is on its way and until its refusal is dismissed. */
export function useHeld() {
  const [held, setHeld] = useState<ReadonlyMap<string, { r: Req; why: Hold }>>(new Map());
  const hold = (r: Req, why: Hold | undefined) => setHeld((was) => {
    const now = new Map(was);
    if (why) now.set(r.id, { r, why });
    else now.delete(r.id);
    return now;
  });
  return [held, hold] as const;
}

/** Where the keyboard goes from a row that left with it. */
export function usePlace<T extends HTMLElement>() {
  const place = useRef<T>(null), dropped = useRef(false);
  useLayoutEffect(() => {
    if (dropped.current) place.current?.focus();
    dropped.current = false;
  });
  return { place, dropped };
}

/** For the row itself: says so when it leaves with the keyboard in it. */
export function useDrops(dropped: RefObject<boolean>) {
  const row = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const drawn = row.current;
    return () => { if (drawn?.contains(document.activeElement)) dropped.current = true; };
  }, [dropped]);
  return row;
}

/**
 * Takes the keyboard to the page's heading when what had it is gone and nothing else took it, so the next Tab goes on from
 * the page and not from the top of the window. It watches the page itself: a button can go away without its page being drawn again.
 */
export function useKeyboardStays(page: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const main = page.current!;
    let had: Element | undefined;
    const note = (e: FocusEvent) => { had = e.target as Element; };
    // Somebody who pressed beside it has left it. A press on something that takes the keyboard says so right after.
    const left = () => { had = undefined; };
    const watch = new MutationObserver(() => {
      if (!had || had.isConnected) return;
      had = undefined;
      if (document.activeElement === document.body) (main.querySelector<HTMLElement>(".nx-heading") ?? main).focus();
    });
    main.addEventListener("focusin", note);
    document.addEventListener("pointerdown", left);
    watch.observe(main, { childList: true, subtree: true });
    return () => {
      main.removeEventListener("focusin", note);
      document.removeEventListener("pointerdown", left);
      watch.disconnect();
    };
  }, [page]);
}
