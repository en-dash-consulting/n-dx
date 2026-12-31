import { useRef } from "react";
import type { Draft } from "../contract.js";
import { Decide, Lines, NEW, PartChoice, Title, TypedWords, type StateProps } from "./ask-parts.js";
import { keyOf, linesOf, sentAs } from "./asking.js";
import { useTab } from "./kept.js";
import { Button, Page, Panel } from "./kit.js";
import { Refused, useAct } from "./refused.js";
import { giveBack, isChanging, linesIn, saved } from "./unsaved.js";

/*
 * WHAT WAS UNDERSTOOD, to be checked and put right before anything is saved.
 * Whether it is a fix is not on the page: it goes back exactly as it came,
 * and the server asks when it matters and nobody could tell.
 */
export function DraftPage({ draft, ...state }: StateProps & { draft: Draft }) {
  const { shop, kept, keep, locked } = state, { typed } = kept, tab = useTab(), entry = keyOf(typed);
  const lines = linesIn(kept, draft), done = linesOf(lines), save = useRef<HTMLButtonElement>(null);
  const { part: read, ...rest } = draft, picked = kept.part ?? read, part = shop.parts.find((p) => p.id === picked)?.id;
  const args = { ...sentAs(typed), draft: { ...rest, done, ...(part ? { part } : {}) } };
  const acting = useAct({
    about: args, entry, slot: "save", words: typed.said, place: save,
    onDone: (it) => { if (it.act === "save") saved(entry, typed, it.args as unknown as typeof args, it.id, tab); },
  });
  const { sending, saving, ask } = acting, off = acting.busy || saving ? { "aria-disabled": true } : {};
  const limited = shop.can("build-now") && shop.stopped, builds = shop.can("build-now") && !limited;
  const saveNow = () => void ask("save", "save", args), buildNow = () => void ask("build", "save", { ...args, build: true });
  const write = (next: string[]) => {
    giveBack(kept, lines, next, tab);
    keep({ done: next });
  };
  const foot = limited ? "This week's plan is used up, so it can only be saved for now." : "Nothing is saved until you say so.";
  return (
    <Page {...NEW} title={<Title>Is this right?</Title>}>
      <TypedWords {...state} />
      <section className="nx-would">
        <h2 className="nx-eyebrow">What will be different</h2>
        <p>{draft.plain}</p>
        {draft.assumed ? <p className="nx-granted"><b>Taken for granted:</b> {draft.assumed}</p> : null}
      </section>
      <Panel title="It's done when" sub="Change a line, add one, or take one out.">
        <Lines lines={lines} locked={locked} onChange={write} />
        {done.length ? null : <p role="status">Say at least one way to know it's finished.</p>}
      </Panel>
      {draft.plan.length ? (
        <Panel title="The steps">
          <ol className="nx-lines">{draft.plan.map((x, i) => <li key={i}><i aria-hidden="true">{i + 1}</i><span>{x}</span></li>)}</ol>
        </Panel>
      ) : null}
      {shop.parts.length ? (
        <Panel>
          <PartChoice
            shop={shop} none="Not sure yet" part={part ?? ""} locked={locked} onPick={(next) => keep({ part: next, chosen: Date.now() })}
          />
        </Panel>
      ) : null}
      {shop.can("save") ? (
        <Decide said={foot} changing={isChanging(kept)}>
          <div className="nx-actions">
            <Button ref={save} look={builds ? "" : "primary"} disabled={!done.length} onClick={saveNow} {...off}>
              {sending === "save" || saving ? "Saving…" : builds ? "Save for later" : "Save"}
            </Button>
            {builds ? (
              <Button look="primary" disabled={!done.length} onClick={buildNow} {...off}>
                {sending === "build" ? "Starting…" : "Build now"}
              </Button>
            ) : null}
          </div>
          <Refused acting={acting} />
        </Decide>
      ) : null}
    </Page>
  );
}
