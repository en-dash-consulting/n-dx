import { useId, useState } from "react";
import { ActButton } from "./act-button.js";
import { sendNothing } from "./ask-parts.js";
import { Discarded } from "./discarded.js";
import { useTab } from "./kept.js";
import { Button } from "./kit.js";
import { isLeft, type Req, type Shop } from "./model.js";
import { useSending } from "./on-its-way.js";
import { discardTweak, tweaking, tweakSent, useTweak, type BringBack } from "./unsaved.js";
import { NOT_HERE } from "./words.js";

/*
 * ONE MORE THING ABOUT A RESULT. What is typed is kept until it was sent or
 * discarded, whatever becomes of the request meanwhile, so the box stays for as
 * long as there are words in it.
 */

/** Said under every button that starts a build while none may start. */
export const NO_PLAN = "This week's plan is used up. New builds wait until the week starts again.";

/** Why the words can't be sent right now, or undefined when they can. */
function pastOf(shop: Shop, r: Req, gone: boolean): string | undefined {
  const kept = "What you typed is kept here.";
  if (shop.planless) return NOT_HERE;
  if (shop.missing("plan")) return `This can't be sent while the plan can't be read. ${kept}`;
  if (gone) return `The request isn't in the list anymore. ${kept}`;
  if (isLeft(r)) return `The build of this was stopped, so nothing can be added to it right now. ${kept}`;
  if (r.standing === "out") return `This was set aside, so nothing can be added to it right now. ${kept}`;
  if (shop.inFlight.includes(r)) return `This is being built right now, so nothing can be added to it yet. ${kept}`;
  if (r.standing !== "trying" && r.standing !== "kept") return `This isn't built, so there is nothing to change yet. ${kept}`;
  return shop.can("ask-tweak") ? undefined : `This can't be sent right now. ${kept}`;
}

export function Tweak({ shop, r, gone }: { shop: Shop; r: Req; gone: boolean }) {
  const [text, type] = useTweak(r.id, r.label), field = useId(), tab = useTab(), entry = tweaking(r.id), said = text.trim();
  const sending = useSending(entry), locked = sending?.slot === "tweak", past = locked ? undefined : pastOf(shop, r, gone);
  const [back, setBack] = useState<BringBack>();
  /** Somebody is in the box, so it isn't taken away while they empty it. */
  const [inIt, setInIt] = useState(false);
  /** It is offered for a result that waits. Anywhere else the box is only there for the words in it. */
  const offered = r.standing === "trying" && !past;
  const discard = () => {
    const bringBack = discardTweak(r.id, tab);
    setBack(() => () => {
      bringBack();
      setBack(undefined);
    });
  };
  const discarded = back ? <Discarded onBack={back} /> : null;
  if (!offered && !text && !locked && !inIt) return discarded;
  return (
    <>
      {discarded}
      <form className="nx-panel" onSubmit={sendNothing}>
        <h2><label htmlFor={field}>What should be different?</label></h2>
        <textarea
          id={field} className="nx-field" rows={2} readOnly={locked} value={text} placeholder="For example: make the button bigger"
          onChange={(e) => type(e.target.value)} onFocus={() => setInIt(true)} onBlur={() => setInIt(false)}
        />
        {past ? <p role="status">{past}</p> : null}
        {!past && text && r.standing === "kept" ? (
          <p role="status">This was kept in the meantime. You can still ask for the tweak.</p>
        ) : null}
        {!past && shop.stopped ? <p className="nx-dim">{NO_PLAN}</p> : null}
        <div className="nx-actions">
          <ActButton
            submit act="ask-tweak" args={{ id: r.id, said }} busy="Starting…" disabled={!said || shop.stopped} offered={!past}
            entry={entry} slot="tweak" onDone={({ act }) => { if (act === "ask-tweak") tweakSent(r.id, said, tab); }}
          >
            Build the tweak
          </ActButton>
          {past ? <Button small onClick={discard}>Discard it</Button> : null}
        </div>
      </form>
    </>
  );
}
