import { useNavigate, useSearchParams } from "@graview/pages";
import { useEffect, useState, type ReactNode } from "react";
import { foundIn, FROM_NOTHING, SHARED, type Way } from "../data/projects.js";
import { Button, Chip, Dot, Icon } from "./kit.js";
import { act, count, hrefOf, share, useShop, type Ctx, type ShopWords } from "./model.js";
import { ProductMap } from "./product-map.js";
import { session, useSession } from "./session.js";
import { StageIcon } from "./stage-icon.js";

/*
 * THE FIRST VISIT. One thing to do at a time, each with one button, and no
 * terminal in any of them. An AI is found or fetched, a folder is chosen with
 * what it means to choose it, and then n-dx reads it where you can see.
 */
const WAYS: [Way, string, string, string, string][] = [
  ["practice", "Try the practice shop", "A small bakery's website to change however you like.", "best for a first try", "about"],
  ["folder", "Use a project you have", "A folder already on this computer.", "existing project", "folder"],
  ["new", "Start something new", "Say what it should do, in one sentence.", "from nothing", "plus"],
];
const asName = (typed: string) => typed.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

export function Welcome({ context }: { context: Ctx }) {
  const shop = useShop(context), s = useSession(), [query] = useSearchParams();
  const known = !!shop.project.id, ready = shop.assistants.find((a) => a["state"] === "connected"), asked = query.get("way") as Way | null;
  const [way, setWay] = useState<Way>(WAYS.some(([w]) => w === asked) ? asked! : "practice");
  if (s.settingUp) return <Reading shop={shop} way={s.settingUp} saying={s.saying} />;
  const start = (chosen: Way, name = "", saying = "") => {
    // This window already has a project open, so the next one opens in its own right.
    if (known) { window.location.href = chosen === "practice" && shop.others.some((p) => p.id === "sample") ? hrefOf("sample") : `/welcome?start=${chosen}${name ? `&name=${encodeURIComponent(name)}&say=${encodeURIComponent(saying)}` : ""}`; return; }
    if (act(context.store, "set-up", { found: foundIn(chosen, name, saying), ai: ready!.id })) session.set({ settingUp: chosen, saying });
  };
  const choose = <Choose shop={shop} shared={s.shared} way={way} setWay={setWay} known={known} ai={ready?.label ?? "AI"} start={start} />;
  if (known) return (
    <div className="nx-page narrow nx-welcome">
      <header><h1>Open another project</h1><p>{shop.project.label} stays as it is. Switch between them from its name at the top.</p></header>
      <section className="nx-panel">{choose}</section>
    </div>
  );
  return (
    <div className="nx-page narrow nx-welcome">
      <header><h1>Welcome to n-dx</h1>
        <ol className="nx-how" aria-label="How it works">
          <li><StageIcon kind="ideas" count={1} size={76} /><b>Say what you want</b></li>
          <li><StageIcon kind="building" progress={0.6} size={76} /><b>The AI builds it</b></li>
          <li><StageIcon kind="done" count={1} size={76} /><b>Try it, then keep it or undo it</b></li>
        </ol></header>
      <ol className="steps">
        <Step n={1} state={ready ? "done" : "now"} title="Connect your AI" {...(ready ? { said: `${ready.label} was found on this computer, already signed in.`, chip: <Chip tone="go"><Dot />connected</Chip> } : {})}>{ready ? null : <Connect context={context} shop={shop} />}</Step>
        <Step n={2} state={ready ? "now" : "next"} title="Choose a project" said="A project is a folder on your computer.">{ready ? choose : null}</Step>
        <Step n={3} state="next" title="Make your first change" said="You'll be shown the way." />
      </ol>
    </div>
  );
}

function Step({ n, state, title, said, chip, children }: { n: number; state: "done" | "now" | "next"; title: string; said?: string; chip?: ReactNode; children?: ReactNode }) {
  return <li className={state} {...(state === "now" ? { "aria-current": "step" as const } : {})}><i>{state === "done" ? <Icon name="check" size={15} /> : n}</i><div><h2>{title}{state === "done" ? <span className="sr"> (done)</span> : null}</h2>{said ? <p>{said}</p> : null}{children}</div>{chip}</li>;
}

/* ------------------------------------------------------- the AI */

/** What to do about an AI that is missing or signed out. The page moves on by itself once it is there. */
function Connect({ context, shop }: { context: Ctx; shop: ShopWords }) {
  const out = shop.assistants.find((a) => a["state"] === "signed out");
  const [busy, setBusy] = useState<{ id: string; name: string; to: "signed out" | "connected" } | null>(null);
  useEffect(() => {
    if (!busy) return;
    const t = setTimeout(() => { act(context.store, "set-assistant", { id: busy.id, state: busy.to }); setBusy(null); }, 2600);
    return () => clearTimeout(t);
  }, [busy, context.store]);
  if (busy) return <p className="busy" role="status"><i className="nx-spin" aria-hidden="true" /><span><b>{busy.to === "connected" ? `Sign in to ${busy.name} in your browser.` : `${busy.name}'s download page is open in your browser.`}</b><br />{busy.to === "connected" ? "This page moves on by itself when you're done. n-dx never sees your password." : "Install it as usual. This page notices when it's there."}</span><Button small look="quiet" onClick={() => setBusy(null)}>Cancel</Button></p>;
  if (out) return <div className="nx-foot"><p>{out.label} is on this computer, but nobody is signed in.</p><Button look="primary" onClick={() => setBusy({ id: out.id, name: out.label, to: "connected" })}>Sign in to {out.label}</Button></div>;
  return <><p>n-dx has no AI of its own. It works with one you already pay for.</p>
    <div className="ways two">{[["claude", "Claude", "From Anthropic. Uses your Claude plan."], ["codex", "Codex", "From OpenAI. Uses your ChatGPT plan."]].map(([id, name, sub]) => <button type="button" key={id} onClick={() => setBusy({ id: id!, name: name!, to: "signed out" })}><Icon name="ai" size={26} /><b>Get {name}</b><span>{sub}</span></button>)}</div>
    <p>Not sure? Either one works, and you can add the other later.</p></>;
}

/* -------------------------------------------------- the project */

function Choose({ shop, shared, way, setWay, known, ai, start }: { shop: ShopWords; shared: boolean; way: Way; setWay: (w: Way) => void; known: boolean; ai: string; start: (w: Way, name?: string, saying?: string) => void }) {
  const go = useNavigate();
  const [folder, setFolder] = useState(""), [picking, setPicking] = useState(false), [name, setName] = useState(""), [said, setSaid] = useState(""), [link, setLink] = useState<string | null>(null);
  const linked = link !== null && link.trim().replace(/^https?:\/\//, "").replace(/(\.git)?\/?$/, "") === SHARED.link;
  /** Somebody already set this one up, so everything they know about it is in the folder. */
  const theirs = way === "folder" && (link === null ? shared && folder === SHARED.id : linked);
  const label = way === "practice" ? "practice-shop" : way === "folder" ? (theirs ? SHARED.id : link === null ? folder : "") : asName(name), here = known && way === "folder" && folder === shop.project.label;
  const ready = way === "practice" || (way === "folder" ? label === "my-shop" : !!label && said.trim().length > 3);
  return <>
    <div className="ways" role="radiogroup" aria-label="Choose a project">{WAYS.map(([id, t, sub, tag, icon]) => <button type="button" role="radio" aria-checked={way === id} key={id} onClick={() => setWay(id)}><Icon name={icon} size={26} /><b>{t}</b><span>{sub}</span><Chip tone={id === "practice" ? "go" : ""}>{tag}</Chip></button>)}</div>
    {way === "folder" && link !== null ? <div className="where">
      <label htmlFor="link">Paste the link you were sent</label><input id="link" className="nx-field" value={link} autoComplete="off" spellCheck={false} placeholder={SHARED.link} onChange={(e) => setLink(e.target.value)} />
      <div className="nx-foot"><p>{linked ? <>It will be copied to Documents/{SHARED.id}.</> : link.trim() ? "Prototype: only the example link leads somewhere." : "It's the address of the project on GitHub."}</p>{link.trim() ? null : <Button small onClick={() => setLink(SHARED.link)}>Use the example</Button>}<Button small look="quiet" onClick={() => setLink(null)}>Choose a folder instead</Button></div>
    </div> : null}
    {way === "folder" && link === null ? <div className="where">
      <div className="nx-foot"><p>{folder ? <><b>{folder}</b><br />{folder === "my-shop" ? "In Projects. A website, 240 files." : "This holds many different things. Choose the folder of one project."}</> : "Choose the folder your project is in."}</p><Button {...(folder ? {} : { look: "primary" as const })} aria-expanded={picking} onClick={() => setPicking(!picking)}>{folder ? "Choose another" : "Choose a folder"}</Button></div>
      {picking ? <div className="nx-folders" role="group" aria-label="Folders"><small>Prototype: your computer's own folder window opens here.</small>{[["Desktop", "31 items"], ["my-shop", "In Projects"]].map(([f, sub]) => <button type="button" key={f} onClick={() => { setFolder(f!); setPicking(false); }}><Icon name="folder" size={17} /><b>{f}</b><span>{sub}</span></button>)}</div> : null}
      {folder ? null : <p>Not on this computer yet? <button type="button" className="nx-inline" onClick={() => setLink("")}>Paste a link you were sent</button></p>}
    </div> : null}
    {theirs ? <section className="nx-theirs" aria-live="polite"><i className="nx-face" aria-hidden="true">{SHARED.by[0]}</i><p><b>{SHARED.by} already set this up.</b><br />What it does, {count(SHARED.changes, "change")} so far and the plan come with it. There is nothing to set up again.</p></section> : null}
    {way === "new" ? <div className="where">
      <label htmlFor="say">What should it do?</label><input id="say" className="nx-field" value={said} autoComplete="off" placeholder={FROM_NOTHING[0]![0]} onChange={(e) => setSaid(e.target.value)} />
      <div className="nx-chips">{FROM_NOTHING.map(([x, short]) => <button type="button" className="nx-pick" key={x} onClick={() => { setSaid(x); setName(short); }}>{x}</button>)}</div>
      <label htmlFor="name">What should its folder be called?</label><input id="name" className="nx-field" value={name} autoComplete="off" placeholder="recipes" onChange={(e) => setName(e.target.value)} />
      <p>{label ? `It goes in Documents/${label}.` : "It goes in your Documents."}</p>
    </div> : null}
    <ul className="means">
      {theirs ? <><li><Icon name="team" size={15} /><span><b>This is your own copy.</b> Nothing you do changes {SHARED.by}'s until you send it.</span></li>
        <li><Icon name="folder" size={15} /><span><b>The AI works in this folder only.</b> It may run what {SHARED.by} set up for it: the tests, and the shop itself.</span></li></>
      : <><li><Icon name="folder" size={15} /><span><b>It works in this folder only.</b> {way === "practice" ? "The shop is copied to Documents/practice-shop, and nothing in it is real." : "The AI can't change files anywhere else."}</span></li>
      <li><Icon name="undo" size={15} /><span><b>Nothing is final until you keep it.</b> Your project is saved before every build, so you can always go back.</span></li></>}
      <li><Icon name="usage" size={15} /><span><b>It uses your own {ai} plan.</b> A first change takes about {share(shop.typical)} of a week, and {theirs ? "nobody else sees what you use" : "you can set a limit"}.</span></li>
    </ul>
    <div className="nx-foot"><p>{here ? "This is the project you have open." : theirs ? "Opens right away." : ready ? "Takes less than a minute." : way === "folder" ? (folder ? "" : "No folder chosen yet.") : "Say what it should do and give it a name."}</p>
      <Button look={ready ? "primary" : ""} disabled={!ready} onClick={() => { if (here) go("/"); else if (theirs) window.location.href = `/about?joined=1${session.get().scheme === "light" ? "&theme=light" : ""}`; else start(way, label, said.trim()); }}>{theirs ? `Open ${SHARED.id}` : here ? `Go to ${folder}` : way === "practice" ? (known && shop.others.some((p) => p.id === "sample") ? "Open the practice shop" : "Set up the practice shop") : way === "folder" ? "Set up this folder" : "Create it"}</Button></div>
  </>;
}

/* ------------------------------------------------- reading it */

const BEAT = 700;
/** n-dx reads the folder, and the map fills in with what it finds. */
function Reading({ shop, way, saying }: { shop: ShopWords; way: Way; saying: string }) {
  const go = useNavigate(), name = shop.project.label, does = shop.parts.flatMap((p) => p.does);
  const lines = [
    way === "practice" ? "Copied the shop to Documents/practice-shop" : way === "new" ? `Made the folder Documents/${name}` : `Opened ${name}`,
    "Turned on save points, so everything can be undone",
    ...(way === "new" ? ["Nothing to read yet. Your first request starts it"] : [`Read ${count(shop.files, "file")}`, `Found ${count(shop.parts.length, "part")} and ${count(does.length, "thing")} it does`]),
  ];
  const beats = lines.length + (does.length ? Math.max(0, does.length - 2) : 0), [at, setAt] = useState(0), done = at > beats;
  useEffect(() => { if (done) return; const t = setTimeout(() => setAt(at + 1), at < 2 ? BEAT : does.length > 9 ? 260 : 420); return () => clearTimeout(t); }, [at, done, does.length]);
  // The first two lines come first, then a block for each thing found, and the count of them last.
  const seen = done ? does.length : Math.max(0, at - 2), told = (i: number) => done || (i < 2 ? at > i : i < lines.length - 1 ? at > 2 : false);
  const next = () => { session.set({ settingUp: "", ...(way === "folder" ? { first: "owner" as const } : {}) }); go(way === "folder" ? "/about" : way === "new" ? `/ask?say=${encodeURIComponent(saying)}` : "/"); };
  return (
    <div className="nx-page narrow nx-welcome reading">
      <header><h1>{done ? `${name} is ready` : `Setting up ${name}`}</h1></header>
      {does.length ? <ProductMap parts={shop.parts} hidden={new Set(does.slice(seen).map((d) => d.id))} {...(seen && !done ? { landed: does[seen - 1]!.id } : {})} /> : null}
      <section className="nx-panel"><ul className="nx-told-lines" aria-live="polite">{lines.map((x, i) => <li key={x} className={told(i) ? "in" : ""}>{told(i) ? <Icon name="check" size={15} /> : <i className={i === 0 || told(i - 1) ? "nx-spin" : ""} aria-hidden="true" />}<span>{told(i) || i < 2 ? x : i === 2 ? "Reading what is there" : "Working out what it does"}</span></li>)}</ul>
        <div className="nx-foot"><p className="nx-dim">{!done ? "" : way === "folder" ? "Take a quick look, so requests land in the right place." : way === "new" ? "Your sentence is the first request. Check it before anything is built." : "Each block is something the shop does. Your changes will show up here too."}</p><Button look={done ? "primary" : ""} disabled={!done} onClick={next}>{way === "folder" ? "See what it found" : way === "new" ? "See the first request" : "Make your first change"}</Button></div></section>
    </div>
  );
}
