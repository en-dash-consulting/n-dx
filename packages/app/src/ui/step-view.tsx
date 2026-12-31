import { useEffect, useState, type CSSProperties } from "react";
import type { StageName } from "../domain/schema.js";
import { headline, isGoing, markOf, stagesOf, workOf } from "./build.js";
import { Icon, type IconName } from "./icon.js";
import { Button, Disclosure } from "./kit.js";
import type { Req, Shop, Step } from "./model.js";
import { RexScene, Sign, useCanMove } from "./rex/scene.js";
import type { Sign as SignName } from "./rex/signs.js";
import { Reviews } from "./reviews.js";
import { session, useSession } from "./session.js";
import { Unread } from "./unread.js";
import { count, lasted, sentence, soFar } from "./words.js";

/*
 * THE STEP THAT IS OPEN on a build's page: what it is doing or came to, the
 * picture of that, the stages its build recorded, and what the reviewers said.
 * A stage nobody recorded is not drawn, not even as one to come: a build can
 * skip some, and nothing says beforehand which.
 */
const STAGES: Record<StageName, { name: string; sign: SignName; icon: IconName }> = {
  looking: { name: "Looking", sign: "look", icon: "look" },
  building: { name: "Building", sign: "build", icon: "building" },
  reviewing: { name: "Reviewing", sign: "review", icon: "people" },
  fixing: { name: "Fixing", sign: "fix", icon: "wrench" },
  checking: { name: "Checking the fix", sign: "check", icon: "look" },
  "second opinion": { name: "Second opinion", sign: "second", icon: "people" },
  testing: { name: "Testing", sign: "test", icon: "check" },
  saving: { name: "Saving", sign: "save", icon: "flag" },
};

/** `back` goes to the step the build is on, when another one was opened. */
export function StepView({ shop, r, s, back }: { shop: Shop; r: Req; s: Step; back?: (() => void) | undefined }) {
  const { calm } = useSession(), going = isGoing(r, s), said = going ? s.log.at(-1)?.said : undefined;
  return (
    <section className="nx-watch" aria-label={`Step ${r.steps.indexOf(s) + 1}: ${s.label}`} data-step={s.id}>
      <header>
        <div>
          <p className="nx-eyebrow">Step {r.steps.indexOf(s) + 1} of {r.steps.length} · {s.label}</p>
          <h2 aria-live="polite">{headline(r, s)}</h2>
          {said ? <p>{sentence(said)}</p> : null}
          {s.undone ? <p>The fix was undone. The change itself is as it was. {sentence(s.undone)}</p> : null}
          {going && s.startedAt ? <Clock shop={shop} from={s.startedAt} /> : null}
          {s.state !== "working" && s.seconds !== undefined ? <p className="nx-dim">It took {lasted(s.seconds)}.</p> : null}
          {s.note ? <p className="nx-dim">{sentence(s.note)}</p> : null}
        </div>
        {back ? <Button small onClick={back}>Back to where the build is</Button> : null}
        {going ? <Still /> : null}
      </header>
      <div className="box"><RexScene work={workOf(r, s)} live={going && !calm} /></div>
      <Strip r={r} s={s} />
      <div className="told">
        <Reviews s={s} going={going} />
        {s.log.length ? <Log s={s} /> : s.stage ? <Unread shop={shop} about={["logs"]} /> : null}
      </div>
    </section>
  );
}

/** How many share a row, so that none is left alone on the next one. */
const across = (stages: number) => (stages <= 5 ? stages : Math.ceil(stages / 2));

/** Only where there is a picture that moves. */
export function Still() {
  const { calm } = useSession(), can = useCanMove();
  if (!can) return null;
  return (
    <button type="button" className="still" onClick={() => session.set({ calm: !calm })}>
      {calm ? "Let the picture move" : "Hold the picture still"}
    </button>
  );
}

/** How long the build of this step has been going, by the server's clock. It counts in minutes, so it is looked at only now and then. */
function Clock({ shop, from }: { shop: Shop; from: string }) {
  const [, look] = useState(0);
  useEffect(() => {
    const often = setInterval(() => look((n) => n + 1), 10_000);
    return () => clearInterval(often);
  }, []);
  const now = Date.parse(shop.now) + Date.now() - shop.heardAt;
  return <p className="nx-dim nx-clock">{soFar(Math.max(0, now - Date.parse(from)) / 1000)}</p>;
}

function Strip({ r, s }: { r: Req; s: Step }) {
  const { calm } = useSession(), stages = stagesOf(s);
  if (!stages.length) return null;
  return (
    <ol className="nx-stages" aria-label="Stages" style={{ "--across": across(stages.length) } as CSSProperties}>
      {stages.map((stage) => {
        const { name, sign, icon } = STAGES[stage], { mark, said } = markOf(r, s, stage), now = mark === "now";
        return (
          <li key={stage} className={mark} data-stage={stage} {...(now ? { "aria-current": "step" as const } : {})}>
            <Sign sign={sign} live={now && !calm} instead={<Icon name={icon} size={24} />} />
            <span><b>{name}</b><small>{said}</small></span>
          </li>
        );
      })}
    </ol>
  );
}

const Log = ({ s }: { s: Step }) => (
  <Disclosure id={`log-${s.id}`} title="What it did" sub={`${count(s.log.length, "line")} it wrote down as it went`}>
    <ul className="nx-log">
      {s.log.map(({ at, stage, said }, i) => (
        <li key={i}>{at ? <time>{at}</time> : null}<span>{stage ? <span className="nx-dim">{stage}: </span> : null}{said}</span></li>
      ))}
    </ul>
  </Disclosure>
);
