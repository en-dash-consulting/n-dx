import { useNavigate } from "@graview/pages";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { TODAY } from "../data/seed.js";
import { checking, minutes } from "../data/words.js";
import { PACE, watch } from "./builder.js";
import { Button, Chip, Disclosure, Go, Icon, Page, Panel } from "./kit.js";
import { act, type Ctx, type Req, type ShopWords } from "./model.js";
import { session } from "./session.js";
import { ShopPreview } from "./shop-preview.js";
import { Sketch } from "./sketch.js";
import { Story } from "./story.js";
import { Held } from "./usage.js";

/*
 * A CHANGE SOMEBODY ELSE MADE, waiting for you. What you need to know comes
 * before what you can do: whether it fits with what you have, whether the
 * tests pass with it in, and whether it lets the AI run anything new. None of
 * their work runs on this computer until you press Try it, and then only in a
 * separate copy.
 */
/** Somebody's own words, ended like a sentence so the next one can follow. */
const quoted = (said: string) => `“${said}${/[.!?]$/.test(said) ? "" : "."}”`;
const OPENING = ["Making a separate copy", "Running the tests with it in", "Opening it"];

export function Sent({ context, shop, r }: { context: Ctx; shop: ShopWords; r: Req }) {
  const go = useNavigate(), who = r.from!, name = shop.project.label, mine = r.overlaps[0], c = checking(r);
  const [saying, setSaying] = useState<"" | "asked" | "left out">(""), [says, setSays] = useState(""), [ticked, setTicked] = useState<number[]>([]);
  /** How far opening it has got, or null when it is not being opened. */
  const [opening, setOpening] = useState<number | null>(null);
  useEffect(() => {
    if (opening === null) return;
    const t = setTimeout(() => { if (opening + 1 < OPENING.length) return setOpening(opening + 1); act(context.store, "try-here", { id: r.id }); setOpening(null); }, 1100 / PACE);
    return () => clearTimeout(t);
  }, [opening, context.store, r.id]);

  if (r.standing !== "arrived") return (
    <Page trail={[{ label: r.label }]} title={r.reply === "asked" ? `${r.label} is back with ${who}` : `${r.label} is left out`}
      sub={r.reply === "asked" ? "You'll be told when they send it again." : `${who} was told. The idea stays in Pending work, and ${who} still has it in their own copy.`} actions={<><Go to="/pending">Pending work</Go><Go look="primary" to="/">Go to Home</Go></>}>
      {r.replySays ? <blockquote className="nx-said"><span className="nx-eyebrow">{r.reply === "asked" ? "You asked for" : "You said"}</span><p>{r.replySays}</p></blockquote> : null}
      <SeeAs as={who} r={r} />
    </Page>
  );
  const build = (name: string, args: Record<string, unknown>) => { if (act(context.store, name, { id: r.id, ...args })) { watch(r.id); go(`/building/${r.id}`); } };
  const tell = (e: FormEvent) => { e.preventDefault(); const said = says.trim(); if (saying === "asked") { if (said) act(context.store, "send-back", { id: r.id, says: said }); } else act(context.store, "leave-out", { id: r.id, ...(said ? { says: said } : {}) }); };
  const start = (what: typeof saying) => { setSays(""); setSaying(saying === what ? "" : what); };
  const added = () => { if (act(context.store, "add-it", { id: r.id, on: TODAY })) go(`/result/${r.id}?kept=1`); };
  return (
    <Page trail={[{ label: r.label }]} title={`${who} sent you ${r.label}`} sub={r.source.startsWith("You") ? <>You asked for it: “{r.said}”</> : r.plain}
      actions={<><Button aria-expanded={saying === "left out"} onClick={() => start("left out")}>Leave it out</Button><Button aria-expanded={saying === "asked"} onClick={() => start("asked")}>Ask for a change</Button>{r.testedHere ? <Button look="primary" onClick={added}>Add it to {name}</Button> : null}</>}>
      {saying ? <form className="nx-strip" onSubmit={tell} key={saying}>
        <label className="sr" htmlFor="says">{saying === "asked" ? "What should be different?" : `Why? ${who} will see this.`}</label>
        <input id="says" className="nx-field" autoFocus value={says} maxLength={200} placeholder={saying === "asked" ? "What should be different? For example: make the button say Sign me up" : `Why? ${who} will see this. You can leave it empty.`} onChange={(e) => setSays(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setSaying(""); }} />
        {saying === "asked" ? <><Button look="primary" type="submit" disabled={!says.trim()} title={`${who} changes it, on their plan`}>Send it back to {who}</Button><Button disabled={!says.trim() || !!shop.stopped} title="Built here, on your plan" onClick={() => build("ask-tweak", { tweak: says.trim().slice(0, 78) })}>Change it here</Button></> : <Button look="primary" type="submit">Leave it out</Button>}
      </form> : null}
      {mine ? <><Held context={context} shop={shop} /><section className="nx-strip ask"><p><b>It changes the same place as your “{mine.label}”.</b> {shop.builder.label} can fit the two together in about {minutes(1)} minutes. Neither one is lost, and you try the result before anything is added.</p><Button look="primary" disabled={!!shop.stopped} onClick={() => build("fit-in", {})}>Fit them together</Button></section></> : null}
      <div className="nx-try">
        {r.testedHere ? <ShopPreview request={r} shop={shop} /> : <section className="nx-cover" aria-label="Try it">
          <Sketch large r={r} />
          {opening !== null ? <ol role="status">{OPENING.map((x, i) => <li key={x} className={i < opening ? "past" : i === opening ? "now" : ""}>{i < opening ? <Icon name="check" size={15} /> : i === opening ? <i className="nx-spin" aria-hidden="true" /> : <i className="ring" aria-hidden="true" />}{x}</li>)}</ol>
            : mine ? <p>You can try it once the two fit together.</p>
            : <><Button look="primary" onClick={() => setOpening(0)}>Try it</Button><p>It opens in a separate copy, so yours isn't touched. Nothing from {who} runs on this computer until you press this.</p></>}
        </section>}
        <aside>
          <Panel title="Does it fit?"><ul className="nx-fits">
            {mine ? <Fit tone="ask" said={`It changes the same place as your “${mine.label}”`} /> : <Fit tone="go" said="Nothing of yours is in the way" more="Checked against what you have and what is being built." />}
            {r.testedHere ? <Fit tone="go" said="Every test passes with it in" more="They ran here, in the separate copy." /> : <Fit tone="" said="The tests run when you try it" />}
            {r.wouldRun ? <Fit tone="ask" said="It lets the AI run something new" more={<><code>{r.wouldRun}</code> You'll be asked before anything uses it.</>} /> : <Fit tone="go" said="It doesn't let the AI run anything new" />}
          </ul><p className="nx-dim">{mine ? "Fitting them together uses a little of your plan. Trying it and adding it use none." : "Trying it and adding it use none of your plan."}</p></Panel>
          {r.testedHere && c.steps.length ? <Panel title="How to check it" sub="Written for this change."><ol className="nx-checks">{c.steps.map(([x, y], i) => <li key={x}><label><input type="checkbox" checked={ticked.includes(i)} onChange={() => setTicked(ticked.includes(i) ? ticked.filter((n) => n !== i) : [...ticked, i])} /><span>{x}{y ? <small>{y}</small> : null}</span></label></li>)}</ol></Panel>
            : <Panel title="What it changes"><ul className="nx-fits">{c.changed.map(([x, y]) => <li key={x}><Icon name="plus" size={15} /><span><b>{x}</b> <span className="nx-dim">{y}</span></span></li>)}</ul></Panel>}
        </aside>
      </div>
      <Disclosure id="result-details" title="How this came together" sub={`What ${who}'s builds and reviews came to`}><Story r={r} saves={shop.saves(r.id).reduce((n, x) => n + x.saves.length, 0)} /></Disclosure>
    </Page>
  );
}
const Fit = ({ tone, said, more }: { tone: "" | "go" | "ask"; said: string; more?: ReactNode }) => <li className={tone}>{tone ? <Icon name={tone === "go" ? "check" : "alert"} size={15} /> : <i className="ring" aria-hidden="true" />}<span>{said}{more ? <small>{more}</small> : null}</span></li>;

/* ------------------------------------------------- the other side of it */

/** Prototype only: the same change, on the other person's computer. */
export function SeeAs({ as, r }: { as: string; r: Req }) {
  const q = new URLSearchParams(r.from ? { joined: "1", reply: r.reply ?? "added", ...(r.replySays ? { says: r.replySays } : {}) } : { sent: "1" });
  if (session.get().scheme === "light") q.set("theme", "light");
  return <div className="nx-protos start"><button type="button" className="nx-proto" onClick={() => { window.location.href = `/?${q}`; }}>Prototype: see what {as} sees</button></div>;
}
/** What came back about something you sent, said on its own page. */
export function Reply({ context, shop, r }: { context: Ctx; shop: ShopWords; r: Req }) {
  const go = useNavigate();
  if (r.from || !r.reply || r.reply === "added") return null;
  const build = () => { if (act(context.store, "ask-tweak", { id: r.id, tweak: r.replySays!.slice(0, 78) })) { watch(r.id); go(`/building/${r.id}`); } };
  return r.reply === "asked" ? <><Held context={context} shop={shop} /><section className="nx-strip ask"><p><b>{r.sentTo} asked for a change.</b> {quoted(r.replySays ?? "")}</p><Button look="primary" disabled={!!shop.stopped} onClick={build}>Build it</Button></section></>
    : <section className="nx-strip"><p><b>{r.sentTo} left this one out.</b> {r.replySays ? `${quoted(r.replySays)} ` : ""}It is still in your copy.</p></section>;
}
/** Good or bad news with nothing to do about it: said once on Home, then gone. */
export function News({ shop, quiet }: { shop: ShopWords; quiet: readonly string[] }) {
  const go = useNavigate(), r = shop.kept.find((x) => !x.from && x.sentTo && (x.reply === "added" || x.reply === "left out") && !quiet.includes(`heard-${x.id}`));
  if (!r) return null;
  const heard = () => session.set((was) => ({ quiet: [...was.quiet, `heard-${r.id}`] }));
  return (
    <section className={`nx-strip ${r.reply === "added" ? "go" : ""}`} aria-label={`From ${r.sentTo}`}>
      <span className="nx-eyebrow">From {r.sentTo}</span>
      <p>{r.reply === "added" ? <><b>{r.label} is in everybody's {shop.project.label} now.</b> {r.sentTo} added it.</> : <><b>{r.sentTo} left out {r.label}.</b> {r.replySays ? `${quoted(r.replySays)} ` : ""}It is still in your copy.</>}</p>
      <Button onClick={() => { heard(); go(`/result/${r.id}`); }}>See it</Button><Button look="quiet" onClick={heard}>Got it</Button>
    </section>
  );
}
export const ReplyChip = ({ r }: { r: Req }) => r.reply === "added" ? <Chip tone="go">everybody has it</Chip> : r.reply === "asked" ? <Chip tone="ask">change asked for</Chip> : r.reply === "left out" ? <Chip>in your copy only</Chip> : null;
