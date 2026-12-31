import type { Rec } from "../domain/usage.js";
import { Icon } from "./icon.js";
import { Chip, Dot, Page, Panel, type Tone } from "./kit.js";
import { useShop, type Ctx, type Program, type Shop } from "./model.js";
import { session, useSession } from "./session.js";
import { isAboutAis, Unread } from "./unread.js";
import { count, figure, gigabytes, momentOf } from "./words.js";

/*
 * THIS COMPUTER, TO READ AND NOTHING MORE: what n-dx has running, under what
 * started it, and the copies of the project on the disk. No page here stops
 * or deletes anything. Whether a copy's work is anywhere else is not known,
 * so no word, color or mark may suggest that one can go; the `tier` of a
 * record is left out for that reason.
 */
const isAboutCopies = (said: string) => /\bcopies\b/i.test(said);
const isAboutPrograms = (said: string) => !isAboutCopies(said) && !isAboutAis(said);

export function Computer({ context }: { context: Ctx }) {
  const shop = useShop(context), { behind } = shop.machine, worth = shop.running.filter((r) => r["state"] === "worth a look").length;
  const look = [
    behind ? `${count(behind, "program")} ${behind === 1 ? "was" : "were"} left behind by something that has ended.` : "",
    worth ? `${count(worth, "thing")} ${worth === 1 ? "is" : "are"} worth a look.` : "",
    "This page only shows what is here. It changes nothing.",
  ].filter(Boolean).join(" ");
  return (
    <Page trail={[{ label: "This computer" }]} title="This computer" sub={look}>
      <Tiles shop={shop} />
      <Panel title="Running now" sub="What n-dx has running. Each program is under the one that started it.">
        <Unread shop={shop} about={["computer"]} only={isAboutPrograms} />
        {shop.programs.length ? <Programs of={shop.programs} now={shop.now} />
          : shop.gaps.some(({ about, said }) => about === "computer" && isAboutPrograms(said)) ? null
            : <p className="nx-empty">Nothing that n-dx started is running.</p>}
      </Panel>
      <Copies shop={shop} />
    </Page>
  );
}

/** Only what is known: no total for memory unless every program's was read, and no zero for what nobody could count. */
function Tiles({ shop }: { shop: Shop }) {
  const { programs, memory, ports, copies } = shop.machine;
  const tiles: [string, string][] = [];
  if (programs) tiles.push([figure(programs), programs === 1 ? "program" : "programs"]);
  if (programs && memory !== undefined) tiles.push([gigabytes(memory), "memory in use"]);
  if (ports) tiles.push([figure(ports), ports === 1 ? "port in use" : "ports in use"]);
  if (copies) tiles.push([figure(copies), copies === 1 ? "copy of this project" : "copies of this project"]);
  if (!tiles.length) return null;
  return <dl className="nx-tiles">{tiles.map(([value, name]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>;
}

const TONES: Record<Program["state"], Tone | "off"> = { fine: "go", idle: "off", "worth a look": "ask", "left behind": "stop" };

function Programs({ of, now }: { of: Program[]; now: string }) {
  return (
    <ul className="nx-programs">
      {of.map((p) => (
        <li key={p.id}>
          <div>
            <Dot tone={TONES[p.state]} />
            <span><b>{p.label}</b>{p.note ? <small>{p.note}</small> : null}</span>
            {p.state === "fine" ? null : <Chip tone={p.state === "idle" ? "" : "ask"}>{p.state}</Chip>}
            <small>{factsOf(p, now)}</small>
          </div>
          {p.started.length ? <Programs of={p.started} now={now} /> : null}
        </li>
      ))}
    </ul>
  );
}
function factsOf({ count: programs, memory, port, since }: Program, now: string): string {
  return [
    programs > 1 ? count(programs, "program") : "",
    memory === undefined ? "" : gigabytes(memory),
    port ? `${/^\d+$/.test(port) ? "port" : "ports"} ${port}` : "",
    since ? `since ${momentOf(since, now)}` : "",
  ].filter(Boolean).join(" · ");
}

function Copies({ shop }: { shop: Shop }) {
  const unread = shop.gaps.some(({ about, said }) => about === "computer" && isAboutCopies(said));
  // The server asks git about them only every ten minutes.
  const age = shop.leftovers.length ? " What is known about unsaved work in them can be ten minutes old." : "";
  return (
    <Panel
      title="Copies of this project"
      sub={`Other folders on this computer that hold this project, each with its own work in it.${age}`}
    >
      <Unread shop={shop} about={["computer"]} only={isAboutCopies} />
      {shop.leftovers.length ? <ul className="nx-copies">{shop.leftovers.map((l) => <Copy key={l.id} l={l} />)}</ul>
        : unread ? null : <p className="nx-empty">No other copy was found.</p>}
    </Panel>
  );
}
function Copy({ l }: { l: Rec }) {
  const key = `copies-${l.id}`, open = !!useSession().showing[key], names = (l["examples"] ?? []) as string[];
  return (
    <li>
      <b>{l.label}</b>
      {l["why"] ? <p>{String(l["why"])}</p> : null}
      {names.length ? (
        <button
          type="button" className="nx-more" aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} the names: ${l.label}`}
          onClick={() => session.show(key)}
        >
          {open ? "Hide" : "Show"} the names<Icon name={open ? "fold" : "down"} size={13} />
        </button>
      ) : null}
      {open && names.length ? <ul>{names.map((name) => <li key={name}>{name}</li>)}</ul> : null}
    </li>
  );
}
