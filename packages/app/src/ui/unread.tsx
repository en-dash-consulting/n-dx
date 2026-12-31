import type { AppGap } from "../contract.js";
import type { Shop } from "./model.js";

/** A gap about this computer can be about the AIs on it, which Usage shows and This computer doesn't. */
export const isAboutAis = (said: string) => /\bAIs\b/.test(said);

interface UnreadProps {
  shop: Shop;
  about: AppGap["about"][];
  /** The sentences that belong in this place, when a page has a place for each. */
  only?: (said: string) => boolean;
}
/** What could not be read of the things a page is about. One reason can be behind two of them, and is said once. */
export function Unread({ shop, about, only = () => true }: UnreadProps) {
  const said = new Set(shop.gaps.filter((gap) => about.includes(gap.about) && only(gap.said)).map((gap) => gap.said));
  return [...said].map((why) => <p key={why} className="nx-strip" role="note">{why}</p>);
}
