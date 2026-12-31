import { Fragment, useId, useState, type MouseEvent, type ReactNode } from "react";
import type { Changes, Trust } from "../source/trust.js";
import { Decide, Title } from "./ask-parts.js";
import { Icon } from "./icon.js";
import { Button, Dot, Page, Panel, useFew } from "./kit.js";
import { useShop, type Ctx } from "./model.js";
import { asText, isSerious, linesOf, type Line } from "./trust-lines.js";
import { isAsked, isOpen, useTrust, type Shown } from "./trusting.js";
import { dayHere, dayOf, figure } from "./words.js";

/*
 * WHAT A PROJECT MAY DO THAT IS WIDER THAN NORMAL, and the one place it is
 * allowed. A refused build leads here. Opening it allows nothing and starts
 * nothing: only its button does, for exactly what the page shows. Once that is
 * settled it asks about settings that changed since the last build.
 */
const NAME = "What your project may do";
/** Names in a sentence before it says how many more there are, and values under Details before a press shows them all. */
const FEW = 5;
const HOW_FAR = "This is for this folder on this computer, until these settings change.";
const NOT_UNTIL = "n-dx won't build here until this is allowed. The rest of the app works as before.";

export function TrustPage({ context }: { context: Ctx }) {
  const { now } = useShop(context), { shown, sending, back, ...press } = useTrust(), { round, trust, changes } = shown;
  const all = { shown, sending, onBack: back };
  if (!round) return <Standing {...all} sub="Reading its settings…" />;
  if (!trust) {
    return (
      <Standing {...all} sub="Your project's settings can't be read right now, so nothing can be allowed.">
        <Press sending={sending} busy="Reading…" onPress={() => void press.readAgain()}>Try again</Press>
      </Standing>
    );
  }
  if (isAsked(trust)) return <MayIt {...all} trust={trust} now={now} onAllow={() => void press.allowProject(trust)} />;
  if (isOpen(changes)) return <WhatChanged {...all} changes={changes} onAllow={() => void press.allowChanges(changes)} />;
  return <Settled {...all} trust={trust} known={!!changes} now={now} onRead={() => void press.readAgain()} />;
}

interface Asked { shown: Shown; sending: boolean; onBack: () => void }
interface FrameProps extends Asked { title?: string; sub: string; until?: string; body?: ReactNode; children?: ReactNode }

/** The page around either question. `children` is the button that answers it. */
function Standing({ shown: { round, said }, onBack, title = NAME, sub, until, body, children }: FrameProps) {
  return (
    <Page narrow trail={[{ label: NAME }]} title={<Title key={round}>{title}</Title>} sub={sub}>
      {body}
      <Decide {...(until ? { said: until } : {})}>
        <div className="nx-actions">
          {said ? <div className="nx-refused" role="alert"><p>{said}</p></div> : null}
          <Button onClick={onBack}>Go back</Button>
          {children}
        </div>
      </Decide>
    </Page>
  );
}

interface PressProps { sending: boolean; busy: string; onPress: () => void; children: ReactNode }
function Press({ sending, busy, onPress, children }: PressProps) {
  // The second click of a double one was not meant for whatever is under it by then.
  const press = (e: MouseEvent) => { if (e.detail < 2 && !sending) onPress(); };
  // `aria-disabled` and not `disabled`, which would drop the keyboard's place.
  return <Button look="primary" onClick={press} {...(sending ? { "aria-disabled": true } : {})}>{sending ? busy : children}</Button>;
}

/* ------------------------------------------------------- the two questions */

const whenOf = ({ trustedAt }: Trust, now: string) => (trustedAt ? ` on ${dayOf(dayHere(trustedAt), dayHere(now))}` : " before");

function MayIt({ trust, now, onAllow, ...asked }: Asked & { trust: Trust; now: string; onAllow: () => void }) {
  const { round, again } = asked.shown;
  return (
    <Standing
      {...asked} until={NOT_UNTIL}
      sub={`Its settings let the AI do more on your computer than is normal. Allow that only if you trust it. ${HOW_FAR}`}
      body={(
        <>
          {trust.state === "changed" ? (
            <p className="nx-strip ask">
              You allowed this project{whenOf(trust, now)}. Its settings are different now. What is different about them wasn't recorded.
            </p>
          ) : null}
          <Wider key={round} trust={trust} title="If you allow it" />
        </>
      )}
    >
      {/* A new list has a new button, so a key that is still held down doesn't press it. */}
      <Press key={round} sending={asked.sending} busy="Allowing…" onPress={onAllow}>{again ? "Try again" : "Allow this project"}</Press>
    </Standing>
  );
}

function WhatChanged({ changes: { paths, lost }, onAllow, ...asked }: Asked & { changes: Changes; onAllow: () => void }) {
  const { round, again } = asked.shown, what = lost ? "Allow them as they are" : "Allow these changes";
  return (
    <Standing
      {...asked} until={NOT_UNTIL} title={lost ? "Your project's settings may have changed" : "Your project's settings changed"}
      sub="These settings say what the AI may do here, and something other than n-dx may have changed them since the last build."
      body={lost ? (
        <p className="nx-strip ask">
          What changed isn't known: the record of the last build can't be read. Allow this only if you trust what is there.
        </p>
      ) : (
        <Panel title="What changed" sub="Only the names of the files are known, not what changed inside them.">
          <ul className="nx-lines">{paths.map((path) => <li key={path}><Written>{path}</Written></li>)}</ul>
        </Panel>
      )}
    >
      <Press key={round} sending={asked.sending} busy="Allowing…" onPress={onAllow}>{again ? "Try again" : what}</Press>
    </Standing>
  );
}

/** Nothing is asked. */
function Settled({ trust, known, now, onRead, ...asked }: Asked & { trust: Trust; known: boolean; now: string; onRead: () => void }) {
  const sub = trust.state === "baseline" ? "Nothing in this project's settings is wider than normal, so there is nothing to allow."
    : `You allowed this project${whenOf(trust, now)}. ${HOW_FAR}`;
  return (
    <Standing
      {...asked} sub={sub}
      body={(
        <>
          {known ? null : <p className="nx-strip" role="note">Whether its settings changed since the last build isn't known right now.</p>}
          {trust.state === "trusted" ? <Wider trust={trust} title="What you allowed" /> : null}
        </>
      )}
    >
      {known ? null : <Press sending={asked.sending} busy="Reading…" onPress={onRead}>Try again</Press>}
    </Standing>
  );
}

/* ------------------------------------------------- what the project says */

/** Something the project wrote: text and nothing else, kept apart from our own words around it. */
const Written = ({ children }: { children: string }) => <bdi className="nx-written">{asText(children)}</bdi>;

const Wider = ({ trust, title }: { trust: Trust; title: string }) => (
  <Panel title={title}><ul className="nx-wider">{linesOf(trust.findings).map((line, i) => <One key={i} line={line} />)}</ul></Panel>
);

function One({ line }: { line: Line }) {
  const { said, names, message, values, unknown = false } = line, [open, setOpen] = useState(unknown), id = useId();
  const more = names.length - FEW;
  return (
    <li>
      <Dot tone={isSerious(line) ? "stop" : "ask"} />
      <div>
        <p id={id}>
          {said}{names.slice(0, FEW).map((name, i) => <Fragment key={name}>{i ? ", " : " "}<Written>{name}</Written></Fragment>)}
          {more > 0 ? ` and ${figure(more)} more` : ""}
        </p>
        <button type="button" className="nx-more" aria-expanded={open} aria-describedby={id} onClick={() => setOpen(!open)}>
          Details<Icon name={open ? "fold" : "down"} size={13} />
        </button>
        {open ? <Details message={message} values={values} /> : null}
      </div>
    </li>
  );
}

function Details({ message, values }: Pick<Line, "message" | "values">) {
  const { few, more } = useFew(`wider-${useId()}`, values, FEW);
  return (
    <div className="nx-raw">
      <p>{message ? <Written>{message}</Written> : "Nothing more is said about it."}</p>
      {few.length ? <ul>{few.map((value, i) => <li key={i}><Written>{value}</Written></li>)}</ul> : null}
      {more}
    </div>
  );
}
