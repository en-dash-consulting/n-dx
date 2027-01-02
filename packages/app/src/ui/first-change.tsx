import { wasStopped } from "./build.js";
import { Icon } from "./icon.js";
import { Go } from "./kit.js";
import { canBuild, pathOf, type Req, type Shop } from "./model.js";
import { session } from "./session.js";

/*
 * THE FIRST CHANGE. Until a first result is kept, one line at the top of
 * every page says where the person is and what to do next. It is worked out
 * from the records, so it is never a step behind, and it is gone for good
 * once something was kept.
 */
const STEPS = ["Ask", "Build", "Try it", "Keep it or undo it"];
/** Where a request has a page. The one where it is asked about, /ask, speaks for itself. */
const PAGES = ["/requests", "/building", "/result"];

/** Whether nothing was ever kept, which only a plan that was read can say. */
export const isFirst = (shop: Shop) =>
  shop.can("build-now") && !shop.missing("plan") && !shop.kept.length && !shop.more("request") && !shop.project?.["firstKept"];

/** `to` is left out when the person is there already. */
export interface Next { at: number; said: string; to?: string; action?: string }

export function nextFor(shop: Shop, path: string): Next {
  const done = shop.trying[0], going = shop.inFlight[0];
  const at = (step: number, to: string, action: string, there: string, here: string): Next =>
    (path === to ? { at: step, said: here } : { at: step, said: there, to, action });
  if (done) {
    return at(2, pathOf(done), "Try it", `“${done.label}” is built and waiting for you.`, "Try it out, then keep it or undo it.");
  }
  if (going) {
    const said = going.standing === "paused" ? "It's paused." : "It's being built. You can do something else meanwhile.";
    return at(1, pathOf(going), "Watch it", said, said);
  }
  if (path.startsWith("/ask/")) return { at: 0, said: "Say what is still missing. Nothing is built until you say so." };
  if (path === "/ask") return { at: 0, said: "Check what was understood. Nothing is built until you say so." };
  const halted = shop.out.find((r) => r.outWas === "building"), isOn = (r: Req) => PAGES.some((page) => path === `${page}/${r.id}`);
  // "Carry on" is on these pages already.
  if (halted && isOn(halted)) return { at: 1, said: `It ${wasStopped(shop, halted)}` };
  const ideas = shop.pending.filter(canBuild), pick = ideas.length > 0;
  // "Build it" is on these pages already.
  if (ideas.some((r) => path === `/requests/${r.id}` || path === pathOf(r))) return { at: 1, said: "Build it when you're ready." };
  if (pick && path === "/pending") return { at: 1, said: "Pick an idea to build." };
  if (halted && !pick) {
    return { at: 1, said: `“${halted.label}” ${wasStopped(shop, halted)}`, to: pathOf(halted), action: "Look at it" };
  }
  const ask = shop.can("read") ? "Say what you want, in your own words." : "Nothing is ready to build yet.";
  const said = pick ? "Pick an idea to build." : ask;
  return at(pick ? 1 : 0, "/", "Go to Home", said, said);
}

export function FirstChange({ shop, path }: { shop: Shop; path: string }) {
  const next = nextFor(shop, path);
  return (
    <section className="nx-first" aria-label="Your first change">
      <b>Your first change</b>
      <ol>
        {STEPS.map((step, i) => (
          <li key={step} className={i < next.at ? "past" : i === next.at ? "now" : ""} aria-current={i === next.at ? "step" : undefined}>
            <i aria-hidden="true">{i < next.at ? <Icon name="check" size={12} /> : i + 1}</i><span>{step}</span>
          </li>
        ))}
      </ol>
      <p aria-live="polite">{next.said}</p>
      {next.to ? <Go small look="primary" to={next.to}>{next.action}</Go> : null}
      <button type="button" className="icon" aria-label="Hide these steps" onClick={() => session.set({ alone: true })}>
        <Icon name="close" size={14} />
      </button>
    </section>
  );
}
