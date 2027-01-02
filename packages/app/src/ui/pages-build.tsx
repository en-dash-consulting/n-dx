import { Link, useParams } from "@graview/pages";
import { useState } from "react";
import { ActButton } from "./act-button.js";
import { Title } from "./ask-parts.js";
import { Build, Look } from "./board.js";
import {
  actsFor, againLine, besideOwn, endOf, headline, howOf, isGoing, OFFERS, openStep, setsAside, stepWord, titleOf, troubleOf, wayOn, whyOf,
  workOf, type How, type Offer,
} from "./build.js";
import { Icon } from "./icon.js";
import { Chip, Go, More, Page, Panel, useFew } from "./kit.js";
import { useLive } from "./live-context.js";
import { pathOf, useShop, type Ctx, type Req, type Run, type Shop, type Step } from "./model.js";
import { building, useStanding } from "./on-its-way.js";
import { NotSaved } from "./not-saved.js";
import { OwnFiles } from "./own-files.js";
import { RexScene } from "./rex/scene.js";
import { useSession } from "./session.js";
import { StepView, Still } from "./step-view.js";
import { StopButton, useToldOf } from "./stopped.js";
import { Story, storyOf } from "./story.js";
import { StopApp } from "./try-it.js";
import { NoPlan, Unread } from "./unread.js";
import { count, countText, figure, goneLine, lasted, momentOf, sentence, STANDING, toneOf, whereOf } from "./words.js";

/*
 * THE BUILDS, AND THE PAGE OF ONE. That page takes any request, whatever
 * became of its build: one that failed is back in line, and what went wrong
 * is said here. Rex moves only while a build is known to be going on.
 */
const BUILDS = { label: "Builds", to: "/building" };
/** What is shown before the rest is asked for. */
const ROWS = 5, STEPS = 8;
/** Said while a build is going on here, before anybody stops it. */
const HANDS_OFF = "Better not change anything in this folder while it builds. What you change there is saved with the build, "
  + "or set aside with it when you stop it.";

/* ---------------------------------------------------------------- the list */

export function Builds({ context }: { context: Ctx }) {
  const shop = useShop(context), failed = shop.pending.filter((r) => r.trouble), { calm } = useSession();
  const moving = shop.inFlight.some((r) => howOf(r) === "going");
  const sub = shop.inFlight.length ? `${countText(shop)}.` : shop.missing("runs") ? "" : "Nothing is being built right now.";
  return (
    <Page
      trail={[{ label: "Builds" }]} title="Builds" sub={sub}
      actions={<>{moving ? <Still /> : null}<Go to="/pending">See pending work</Go></>}
    >
      <StopApp shop={shop} />
      <Unread shop={shop} about={["runs"]} />
      {shop.inFlight.length ? (
        <section>
          <h2 className="sr">Not finished yet</h2>
          <ul className="nx-builds">
            {shop.inFlight.map((r) => (
              <li key={r.id}><RexScene work={workOf(r, openStep(r))} live={howOf(r) === "going" && !calm} /><Build r={r} /></li>
            ))}
          </ul>
        </section>
      ) : null}
      {failed.length ? <Rows id="builds-failed" title="Went wrong" shop={shop} of={failed} /> : null}
      {shop.trying.length ? <Rows id="builds-finished" title="Finished, waiting for you" shop={shop} of={shop.trying} /> : null}
    </Page>
  );
}

function Rows({ id, title, shop, of }: { id: string; title: string; shop: Shop; of: Req[] }) {
  const { few, more } = useFew(id, of, ROWS);
  return (
    <Panel title={title}>
      <ul className="nx-rows">
        {few.map((r) => {
          const began = r.runs[0]?.startedAt;
          const said = [r.trouble ? sentence(r.trouble) : "", began ? `Started ${momentOf(began, shop.now)}.` : ""];
          const tries = r.standing === "trying" && !r.trouble;
          return (
            <li key={r.id}>
              <div><Link to={pathOf(r)}>{r.label}</Link><p className="nx-dim">{said.filter(Boolean).join(" ")}</p></div>
              <Look primary={tries}>{tries ? "Try it" : "Look at it"}</Look>
            </li>
          );
        })}
      </ul>
      {more}
    </Panel>
  );
}

/* --------------------------------------------------------------- one build */

export function Building({ context }: { context: Ctx }) {
  const shop = useShop(context), id = useParams()["id"], r = shop.requests.find((x) => x.id === id);
  if (r) return <One key={r.id} shop={shop} r={r} />;
  const gone = "It may have been removed, or it is an older one that isn't listed.";
  return (
    <Page
      narrow trail={[BUILDS, { label: "Not here" }]} title="This build isn't here"
      sub={goneLine(shop, gone)} actions={<Go to="/building">See all builds</Go>}
    >
      <NoPlan shop={shop} />
    </Page>
  );
}

function One({ shop, r }: { shop: Shop; r: Req }) {
  const [picked, pick] = useState<string>();
  const how = howOf(r), at = openStep(r), seen = r.steps.find((s) => s.id === picked && s.stage) ?? at;
  const flying = how === "going" || how === "paused" || how === "queued";
  // What a refusal says is not said a second time.
  const why = [useToldOf(r).left ? "" : whyOf(besideOwn(r), shop.missing("runs")), againLine(shop, r)].filter(Boolean).join(" ");
  return (
    <Page
      trail={[BUILDS, { label: r.label }]} title={<Title>{titleOf(r)}</Title>} sub={why || r.plain} actions={<Acts shop={shop} r={r} />}
      chips={flying || how === "elsewhere" ? <><Chip tone={toneOf(r)}>{whereOf(r)}</Chip>{r.ai ? <Chip>{r.ai.label}</Chip> : null}</>
        : how === "finished" ? <Chip tone={STANDING[r.standing].tone}>{STANDING[r.standing].said}</Chip> : null}
    >
      {how === "going" || how === "quiet" ? <p className="nx-folder">{HANDS_OFF}</p> : null}
      <Next shop={shop} r={besideOwn(r)} />
      <OwnFiles shop={shop} r={r} />
      <NotSaved r={r} />
      <Unread shop={shop} about={["runs"]} />
      {how === "finished" && storyOf(r).length ? <Panel title="How it came together"><Story r={r} /></Panel> : null}
      <div className={r.steps.length ? "nx-split" : "nx-page-part"}>
        {seen ? <StepView key={seen.id} shop={shop} r={r} s={seen} back={at && seen !== at ? () => pick(undefined) : undefined} />
          : flying ? <Before r={r} how={how} /> : null}
        {r.steps.length ? <Steps r={r} seen={seen} pick={pick} /> : null}
      </div>
      {r.runs.length ? <Past shop={shop} r={r} how={how} /> : null}
      <More to={`/requests/${r.id}`}>See what was asked for</More>
    </Page>
  );
}

/** A build with nothing recorded about any step yet. */
function Before({ r, how }: { r: Req; how: How }) {
  const { calm } = useSession(), step = r.steps.find((s) => s.state === "working");
  return (
    <section className="nx-watch" aria-label="The build">
      <header>
        <h2>{step ? headline(r, step) : how === "queued" ? "Waiting for its turn" : how === "paused" ? "Paused" : "Starting"}</h2>
        {how === "going" ? <Still /> : null}
      </header>
      <div className="box"><RexScene work={workOf(r, undefined)} live={how === "going" && !calm} /></div>
    </section>
  );
}

/** What went wrong with a result, and what lets a build go on when there is no button for that. */
function Next({ shop, r }: { shop: Shop; r: Req }) {
  const { dashboard } = useLive(), way = wayOn(r, shop);
  if (howOf(r) === "finished" && r.trouble) return <p className="nx-strip stop">{troubleOf(r)}</p>;
  if (!way) return null;
  return (
    <div className="nx-strip">
      <p>{way.said}</p>
      {way.to ? <Go small to={way.to.path}>{way.to.label}</Go> : null}
      {way.dashboard ? <a className="nx-btn small" href={dashboard}>Open the dashboard</a> : null}
    </div>
  );
}

/**
 * The acts that fit how the build stands. One that was pressed stays while it has something to say, though the build has
 * moved on, also for somebody who left meanwhile and comes back. One that got no answer isn't offered on that account:
 * whether it was done is what the records show next.
 */
function Acts({ shop, r }: { shop: Shop; r: Req }) {
  const { sending, refused, told } = useStanding(building(r.id)), fit = actsFor(r), how = howOf(r);
  const says = (act: Offer["act"]) => sending?.slot === act || told?.slot === act || (!!refused[act] && !refused[act].refusal.unanswered);
  return (
    <>
      {OFFERS.filter(({ act }) => fit.includes(act) || says(act)).map(({ act, said, busy }) => (
        <ActButton
          key={act} act={act} args={{ id: r.id }} busy={busy} look="primary" disabled={shop.stopped} entry={building(r.id)} slot={act}
          offered={!setsAside(r)}
        >
          {act === "build-now" && r.runs.length ? "Build it again" : said}
        </ActButton>
      ))}
      <StopButton r={r} look={setsAside(r) ? "primary" : ""} />
      {how === "finished" ? <Go look="primary" to={pathOf(r)}>{r.standing === "trying" ? "Try it" : "See the result"}</Go> : null}
    </>
  );
}

/** Every step on one line. One with something recorded opens in place of the one that is open. */
function Steps({ r, seen, pick }: { r: Req; seen: Step | undefined; pick: (id: string) => void }) {
  const done = r.steps.filter((s) => s.state === "done").length;
  const { few, start, more } = useFew(`plan-${r.id}`, r.steps, STEPS, seen ? Math.max(0, r.steps.indexOf(seen) - 2) : 0);
  return (
    <Panel title={`${count(r.steps.length, "step")}${done ? `, ${done === r.steps.length ? "all" : figure(done)} done` : ""}`}>
      <ol className="nx-plan" start={start + 1}>
        {few.map((s, i) => {
          const line = (
            <>
              <i aria-hidden="true">{s.state === "done" ? <Icon name="check" size={14} /> : start + i + 1}</i>
              <span><b>{s.label}</b><small>{stepWord(r, s)}</small></span>
            </>
          );
          return (
            <li key={s.id} className={isGoing(r, s) ? "working" : s.state === "done" ? "done" : ""}>
              {s.stage ? <button type="button" aria-pressed={s === seen} onClick={() => pick(s.id)}>{line}</button> : <div>{line}</div>}
            </li>
          );
        })}
      </ol>
      {more}
      {howOf(r) === "going" ? (
        <p className="nx-stay"><b>You don't need to stay.</b> This keeps going if you close the window.</p>
      ) : null}
    </Panel>
  );
}

/** Its builds, newest first. Which step each one built is not recorded, so it is not said. */
function Past({ shop, r, how }: { shop: Shop; r: Req; how: How }) {
  const { few, more } = useFew(`past-${r.id}`, r.runs, ROWS);
  return (
    <Panel title={r.runs.length === 1 ? "Its build" : `Its ${figure(r.runs.length)} builds`}>
      <ul className="nx-past">{few.map((run) => <PastBuild key={run.id} shop={shop} run={run} how={how} />)}</ul>
      {more}
    </Panel>
  );
}

function PastBuild({ shop, run, how }: { shop: Shop; run: Run; how: How }) {
  const { said, tone } = endOf(run, how), when = run.startedAt ? momentOf(run.startedAt, shop.now) : "When it ran isn't recorded";
  return (
    <li data-run={run.id}>
      <span>{when[0]!.toUpperCase()}{when.slice(1)}</span>
      <span className="nx-dim">{run.seconds === undefined ? "" : lasted(run.seconds)}</span>
      <Chip tone={tone}>{said}</Chip>
      {run.saves.map((x) => <details key={x.id}><summary>Saved <code>{x.ref}</code></summary><p>{x.label}</p></details>)}
    </li>
  );
}
