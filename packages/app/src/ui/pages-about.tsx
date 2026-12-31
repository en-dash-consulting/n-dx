import { Link, useParams, useSearchParams } from "@graview/pages";
import type { ReactNode } from "react";
import { Correct } from "./correct.js";
import { Button, Chip, Disclosure, Dot, Facts, Go, More, Page, Panel, Tick, useFew } from "./kit.js";
import { pathOf, useShop, type Ctx, type Does, type Part, type Shop } from "./model.js";
import { doesLine, MOST_PLOTS, ProductMap } from "./product-map.js";
import { session, useSession } from "./session.js";
import { Unread } from "./unread.js";
import { ago, brief, count, sentencesOf } from "./words.js";

/*
 * WHAT THE PROJECT IS, part by part. A field nobody recorded has no row. The
 * things a part does are said by name on the part's own page, so this one
 * reads the same with 3 parts and with 20.
 */
const nameOf = (shop: Shop) => (shop.project ? `About ${shop.project.label}` : "About this project");

export function About({ context }: { context: Ctx }) {
  const shop = useShop(context), { project, parts } = shop, [query, setQuery] = useSearchParams();
  const can = shop.can("correct-project") || shop.can("correct-part") || shop.can("add-part");
  const correcting = can && query.has("correct"), correct = (on: boolean) => setQuery(on ? { correct: "1" } : {}, { replace: true });
  const summary = project?.["summary"] as string | undefined, title = nameOf(shop), trail = [{ label: title }];
  if (correcting) {
    const sub = "Change what is wrong. It changes how your project is described here, never the code.";
    const done = <Button look="primary" onClick={() => correct(false)}>Done</Button>;
    return <Page trail={trail} title={title} sub={sub} actions={done}><Correct shop={shop} /></Page>;
  }
  const recorded = [["Who uses it", project?.["users"]], ["Where it runs", project?.["runsOn"]]] as [string, ReactNode][];
  const facts = recorded.filter(([, said]) => said);
  return (
    <Page
      trail={trail} title={title} sub={summary}
      actions={(
        <>
          {can ? <Button onClick={() => correct(true)}>Correct something</Button> : null}
          <Button look="primary" onClick={() => session.set({ guide: true })}>Ask about it</Button>
        </>
      )}
    >
      <Unread shop={shop} about={["plan"]} />
      <ProductMap parts={parts} />
      <Parts shop={shop} />
      <div className="nx-two">
        <Lately shop={shop} />
        <Careful shop={shop} />
      </div>
      {facts.length ? <Panel><Facts rows={facts} /></Panel> : null}
      <Records shop={shop} />
    </Page>
  );
}

/** Every part by name, with what it is for. More than the map can hold are shown on a press. */
function Parts({ shop }: { shop: Shop }) {
  const { few, more } = useFew("parts", shop.parts, MOST_PLOTS);
  if (!shop.parts.length) {
    return shop.missing("plan") ? null : <p className="nx-empty">No part of this project has been written down yet.</p>;
  }
  return (
    <section aria-label="Its parts" className="nx-parts">
      <h2>{count(shop.parts.length, "part")}</h2>
      <ul>
        {few.map((p) => (
          <li key={p.id}>
            <Link to={`/about/${p.id}`}><b>{p.label}</b>{p.one ? <span>{brief(p.one, 90)}</span> : null}<small>{doesLine(p)}</small></Link>
          </li>
        ))}
      </ul>
      {more}
    </section>
  );
}

function Lately({ shop }: { shop: Shop }) {
  const lately = shop.kept.slice(0, 4);
  const none = shop.missing("plan") ? "What was kept can't be read right now." : "Nothing has been kept yet.";
  return (
    <Panel title="What changed lately">
      {lately.length ? (
        <ul className="nx-doors">
          {lately.map((r) => (
            <li key={r.id}>
              <Dot />
              <span>
                <Link to={pathOf(r)}>{r.label}</Link>
                <small>{[r.part?.label, r.keptOn && `kept ${ago(r.keptOn, shop.now)}`].filter(Boolean).join(" · ")}</small>
              </span>
            </li>
          ))}
        </ul>
      ) : <p className="nx-dim">{none}</p>}
      {shop.kept.length ? <More to="/about/changes">See what changed</More> : null}
    </Panel>
  );
}

/** Only where the code was read: without that there is nothing to say about it, good or bad. */
function Careful({ shop }: { shop: Shop }) {
  // A gap beside groups of code is about something else, such as the release checklist, and is said on Project health.
  const open = shop.findings.filter((f) => f["state"] === "open"), missing = shop.missing("code") && !shop.code.length;
  if (!missing && !shop.code.length && !open.length) return null;
  return (
    <Panel title="Where to be careful">
      {open.length ? (
        <ul className="nx-doors">
          {open.slice(0, 2).map((f) => (
            <li key={f.id}>
              <Dot tone={f["weight"] === "serious" ? "stop" : "ask"} />
              <span><b>{f.label}</b>{f["why"] ? <small>{String(f["why"])}</small> : null}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {missing ? <Unread shop={shop} about={["code"]} /> : open.length ? null : <p className="nx-dim">Nothing worth fixing was found.</p>}
      <More to="/health">Open Project health</More>
    </Panel>
  );
}

function Records({ shop }: { shop: Shop }) {
  const does = shop.parts.reduce((n, p) => n + p.does.length, 0), rules = shop.parts.reduce((n, p) => n + p.rules.length, 0);
  const older = shop.more("request");
  const unlisted = older ? ` and ${count(older, "older one that isn't", "older ones that aren't")} listed` : "";
  const files = shop.code.reduce((n, c) => n + Number(c["files"]), 0);
  if (!shop.parts.length && !shop.requests.length) return null;
  return (
    <Disclosure id="records" title="How n-dx keeps track of this" sub="The records behind this page. You don't need them to use n-dx.">
      <ul className="nx-doors">
        <Door
          to="/parts-of-the-product" title="The parts"
          sub={`${count(shop.parts.length, "part")}, ${count(does, "thing")} they do and ${count(rules, "rule")}.`}
        />
        <Door
          to="/requests" title="Every request"
          sub={`${count(shop.requests.length, "request")}${unlisted}.`}
        />
        {shop.code.length ? (
          <Door
            to="/groups-of-code" title="The code"
            sub={`${count(files, "file")} in ${count(shop.code.length, "group")}, and what relies on what.`}
          />
        ) : null}
      </ul>
    </Disclosure>
  );
}
const Door = ({ to, title, sub }: { to: string; title: string; sub: string }) => (
  <li><span><Link to={to}>{title}</Link><small>{sub}</small></span></li>
);

/* ----------------------------------------------------------- one part */

/** What is shown before the rest is asked for. One real part does 41 things, and is described in 1,313 characters. */
const THINGS = 12, SENTENCES = 2;

export function PartPage({ context }: { context: Ctx }) {
  const shop = useShop(context), id = useParams()["part"], part = shop.parts.find((p) => p.id === id);
  const about = { label: nameOf(shop), to: "/about" };
  if (!part) {
    return (
      <Page
        narrow trail={[about, { label: "Not here" }]} title="This part isn't here" actions={<Go to="/about">See the parts</Go>}
        sub={shop.missing("plan") ? "The plan can't be read right now." : "It may have been removed, or left out of the project."}
      />
    );
  }
  const pending = shop.pending.filter((r) => r.part?.id === part.id).length, works = part.does.filter((d) => d.state === "works");
  const coming = part.does.filter((d) => d.state !== "works");
  return (
    <Page
      key={part.id} trail={[about, { label: part.label }]} title={part.label}
      sub={part.one ? <Described id={part.id} one={part.one} /> : undefined}
      actions={(
        <>
          {pending ? <Go to={`/pending?part=${encodeURIComponent(part.id)}`}>See {pending} pending</Go> : null}
          {shop.can("read") ? <Go look="primary" to="/">Ask for a change here</Go> : null}
        </>
      )}
    >
      <div className="nx-part">
        <ProductMap small parts={[part]} />
        <div>
          {coming.length ? <Things id={`coming-${part.id}`} title="Still to come" things={coming} /> : null}
          {works.length ? <Things id={`works-${part.id}`} title="What it does" things={works} /> : null}
          {part.does.length ? null : <p className="nx-empty">Nothing it does has been written down yet.</p>}
          <Rules part={part} />
        </div>
      </div>
    </Page>
  );
}

/** What it is for: the first sentences, and the rest on a press. */
function Described({ id, one }: { id: string; one: string }) {
  const key = `one-${id}`, all = sentencesOf(one), open = !!useSession().showing[key];
  return (
    <>
      {open ? one : all.slice(0, SENTENCES).join(" ")}{" "}
      {all.length > SENTENCES ? (
        <button type="button" className="nx-more" aria-expanded={open} onClick={() => session.show(key)}>
          {open ? "Show less" : "Show the rest"}
        </button>
      ) : null}
    </>
  );
}

const LEADS: Record<Does["state"], string> = { works: "", building: "Watch", trying: "Try it", planned: "See the request" };
const CHIP: Record<Does["state"], ReactNode> = {
  works: null, building: <Chip tone="go">being built</Chip>, trying: <Chip tone="ask">ready to try</Chip>, planned: <Chip>planned</Chip>,
};
function Things({ id, title, things }: { id: string; title: string; things: Does[] }) {
  const { few, more } = useFew(id, things, THINGS);
  return (
    <Panel title={`${title} · ${things.length}`}>
      <ul className="nx-does">
        {few.map(({ id: key, label, state, request }) => (
          <li key={key}>
            <i className={state} aria-hidden="true" /><span>{label}</span>{CHIP[state]}
            {request && state !== "works" ? <More to={pathOf(request)}>{LEADS[state]}</More> : null}
          </li>
        ))}
      </ul>
      {more}
    </Panel>
  );
}

function Rules({ part }: { part: Part }) {
  if (!part.rules.length) return null;
  return (
    <Panel title="Rules it always keeps">
      <ul className="nx-lines">{part.rules.map((r) => <Tick key={r.id}>{r.label}</Tick>)}</ul>
    </Panel>
  );
}
