import { useLocation, useNavigate } from "@graview/pages";
import { useLayoutEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { pathOf, type Shop } from "./model.js";

/*
 * WHAT FIND FOUND. The page is Graview's own, which opens every record at its
 * own address. A request that was built is better opened at its result, as its
 * card on Home does, so its link is pointed there. Every other link stays.
 */
const HIT = '[data-testid="search-hit"] a[href]';

/** Goes around Graview's page, inside the window. A route of our own would be told off for taking its place. */
export function Found({ shop, children }: { shop: Shop; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), go = useNavigate(), location = useLocation();
  const built = [...shop.trying, ...shop.kept];
  /** The result a link leads to, by either of its addresses. */
  const resultOf = (link: Element) => {
    const path = link.getAttribute("href")!, ends = (to: string) => path.endsWith(to);
    const r = built.find((x) => ends(`/requests/${encodeURIComponent(x.id)}`) || ends(`/result/${encodeURIComponent(x.id)}`));
    return r && pathOf(r);
  };
  // For a new tab, and for the address a browser shows. React writes an address again only when it is another one.
  useLayoutEffect(() => {
    for (const link of box.current!.querySelectorAll(HIT)) {
      if (resultOf(link)) link.setAttribute("href", link.getAttribute("href")!.replace(/\/requests\/([^/]+)$/, "/result/$1"));
    }
  });
  const open = (e: MouseEvent) => {
    const link = (e.target as Element).closest(HIT), to = link && resultOf(link);
    // Any other press is the browser's: a new tab, a new window.
    if (!to || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    // Like every link here: what is chosen takes the search's place, so Back goes to where Find was opened.
    go(to, { replace: (location.state as { found?: boolean } | null)?.found === true });
  };
  return <div className="nx-found" ref={box} onClickCapture={open}>{children}</div>;
}
