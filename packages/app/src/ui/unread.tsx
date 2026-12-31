import type { AppGap } from "../contract.js";
import type { Shop } from "./model.js";

/** What could not be read of the things a page is about. One reason can be behind two of them, and is said once. */
export function Unread({ shop, about }: { shop: Shop; about: AppGap["about"][] }) {
  const said = new Set(shop.gaps.filter((gap) => about.includes(gap.about)).map((gap) => gap.said));
  return [...said].map((why) => <p key={why} className="nx-strip" role="note">{why}</p>);
}
