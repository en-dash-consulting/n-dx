import type { AppGap, Planless } from "../contract.js";
import { useLive } from "./live-context.js";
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
  const gaps = shop.gaps.filter((gap) => about.includes(gap.about) && only(gap.said));
  const said = new Map(gaps.map((gap) => [gap.said, gap.about === "plan" ? shop.planless : undefined]));
  return [...said].map(([why, planless]) => (planless ? <GoesOn key={why} said={why} planless={planless} />
    : <p key={why} className="nx-strip" role="note">{why}</p>));
}

/** For a page that isn't about the plan, and has nothing to show without one. */
export const NoPlan = ({ shop }: { shop: Shop }) => (shop.planless ? <Unread shop={shop} about={["plan"]} /> : null);

/** What the button says, and the place on the dashboard it leads to. */
const WAYS: Record<Planless, { action: string; at: string }> = {
  "not set up": { action: "Set it up", at: "#get-started" },
  "no plan": { action: "Open the dashboard", at: "" },
  // With a plan in a single file, the dashboard's first page can be the form that sets n-dx up.
  "older plan": { action: "Open the dashboard", at: "plan" },
};
/** The dashboard is not one of these pages, so the button is a page load and no link of the router's. */
function GoesOn({ said, planless }: { said: string; planless: Planless }) {
  const { dashboard } = useLive(), { action, at } = WAYS[planless];
  return <div className="nx-strip" role="note"><p>{said}</p><a className="nx-btn" href={`${dashboard}${at}`}>{action}</a></div>;
}
