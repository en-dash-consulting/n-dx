import { useLocation } from "@graview/pages";
import { useEffect, useRef, useSyncExternalStore, type RefObject } from "react";
import type { AppActName, AppActs, WayOn } from "../contract.js";
import type { Refusal } from "../source/live.js";
import { Button, Go, Noted } from "./kit.js";
import { useLive } from "./live-context.js";
import { letGoOf, pressedFor, useSavesOf, useWay, waitsOn, type Done, type Pressed, type Sending } from "./on-its-way.js";
import { SaveFiles, toldOf } from "./save-files.js";
import { tookOut } from "./session.js";

/*
 * SENDING AN ACT AND SAYING WHY IT WAS REFUSED, for a button (act-button.tsx)
 * and for a page that sends one by itself. A way on that is an act is sent
 * exactly as it came, and its reply is taken as any other reply to that act.
 *
 * A refusal with an `id` is one of the build alone: what was sent is saved. So
 * it counts as done here, and is said on the page of the request it became.
 */
/** The acts that save something and can go on to build it. */
const SAVES: AppActName[] = ["save", "ask-tweak"];
/** The acts that set something aside, which is said in the corner. */
const TAKES_OUT: AppActName[] = ["stop-build", "put-back"];

/** Why a page should keep a button drawn: its act is on its way, or the server refused it and that has to be read. */
export type Hold = "sending" | "refused";

export interface Acting {
  /** What was pressed here and is on its way. */
  sending: Pressed | undefined;
  /** Whatever is on its way for the same entry. Nothing else about it is sent meanwhile. */
  busy: Sending | undefined;
  /** Whether the same words are being saved with other answers. No other save of them is sent meanwhile. */
  saving: boolean;
  refused: Refusal | undefined;
  /** What was done from here last, when nothing else on the page shows it. */
  told: string | undefined;
  /** Around the refusal, to tell whether the keyboard is in it. */
  why: RefObject<HTMLDivElement | null>;
  ask: (from: Pressed, act: AppActName, args: object) => Promise<void>;
  dismiss: () => void;
}

interface Asked {
  /** What the refusal is about. Its ways on hold these arguments, so it is no longer said once they changed. */
  about: unknown;
  /** What it works on, when more than one button or more than one drawing of a page does, and which of them this is. */
  entry?: string | undefined;
  slot?: string | undefined;
  /** The words it would save, or its ways on would. */
  words?: string | undefined;
  /** Told once it was done, also when the page is gone by then. */
  onDone?: ((done: Done) => void) | undefined;
  onHold?: ((why: Hold | undefined) => void) | undefined;
  /** Where the keyboard goes when it was in a refusal that goes away. */
  place: RefObject<HTMLElement | null>;
}
export function useAct({ about, entry, slot = "", words, onDone, onHold, place }: Asked): Acting {
  const { send } = useLive(), its = JSON.stringify(about), why = useRef<HTMLDivElement>(null), way = useWay(entry);
  const { sending: busy, refused, told } = useSyncExternalStore(way.heard, way.get), last = refused[slot], saves = useSavesOf(words);
  const saving = useSyncExternalStore(saves.heard, saves.get).sending !== undefined && !busy;
  const leave = () => { if (why.current?.contains(document.activeElement)) place.current?.focus(); };
  useEffect(() => { way.latest.set(slot, its); });
  useEffect(() => way.drawn(slot), [way, slot]);
  /** A refusal of what has changed since it was sent is said all the same, without the ways on that would send the old arguments. */
  const lastOf = (refusal: Refusal) => {
    const now = way.latest.get(slot) ?? its;
    return { about: now, refusal: now === its ? refusal : { ...refusal, ways: refusal.ways.filter((w) => "open" in w) } };
  };
  return {
    busy, saving, sending: busy?.slot === slot ? busy.from : undefined, why, refused: last?.about === its ? last.refusal : undefined,
    told: told?.slot === slot ? told.said : undefined,
    async ask(from, act, args) {
      if (way.get().sending || (act === "save" && saves.get().sending)) return;
      pressedFor(send, String((args as Done["args"])["id"]));
      way.set({ ...way.get(), told: undefined, sending: { slot, from, act } });
      if (act === "save") saves.set({ refused: {}, sending: { slot, from, act } });
      onHold?.("sending");
      const reply = await send(act, args as AppActs[AppActName]);
      // The way on that was pressed goes away with its refusal.
      leave();
      if (act === "save") saves.set({ refused: {} });
      const unbuilt = !reply.ok && SAVES.includes(act) ? reply.id : undefined, sent = args as Done["args"];
      // Somebody who left the page meanwhile finds it as it is then.
      const said = reply.ok && way.isDrawn(slot) ? toldOf(act, sent) : undefined;
      way.set({
        refused: { ...way.get().refused, [slot]: reply.ok || unbuilt ? undefined : lastOf(reply) },
        ...(said ? { told: { slot, said } } : {}),
      });
      onHold?.(reply.ok || unbuilt || reply.unanswered ? undefined : "refused");
      if (!reply.ok) {
        if (!unbuilt) return;
        // Sending it once more would make a second request, or a second step.
        waitsOn(send, unbuilt, { ...reply, ways: reply.ways.filter((w) => "open" in w || w.act !== act) });
      }
      const done: Done = { act, args: sent, ...(reply.ok ? reply : { id: unbuilt!, unbuilt: true as const }) };
      letGoOf(send, String(sent["id"]), act);
      // The page that is open goes on first, and what was sent is let go of behind it.
      way.done.forEach((tell) => tell(done));
      onDone?.(done);
      // A way on can set aside another request than the one on the page, and what is said is about that one.
      if (TAKES_OUT.includes(act)) tookOut(String(sent["id"]));
    },
    dismiss() {
      // It leads there, whether it was pressed with the keyboard or not.
      place.current?.focus();
      way.set({ ...way.get(), refused: { ...way.get().refused, [slot]: undefined } });
      onHold?.(undefined);
    },
  };
}

const BUSY: Partial<Record<AppActName, string>> = { read: "Reading…", save: "Saving…" };

/**
 * The ways on, as they came, each with its note beside it. One that is an act this server can't do is not drawn.
 * `lead`: they are what the page is for.
 */
export function Ways({ acting, lead }: { acting: Acting; lead?: boolean }) {
  const { said } = useLive(), { pathname } = useLocation(), { sending, busy, saving, refused, ask, dismiss } = acting;
  const ways = refused?.ways.filter((way) => "open" in way || said.can.includes(way.act)) ?? [];
  const draw = (way: WayOn, i: number) => {
    const looks = lead ? { look: i ? "" as const : "primary" as const } : { small: true };
    if ("open" in way) {
      // The page it leads to is this one, which is right behind the refusal.
      if (way.open === pathname) return <Button key={i} {...looks} onClick={dismiss}>{way.label}</Button>;
      return <Go key={i} {...looks} to={way.open}>{way.label}</Go>;
    }
    const held = saving && way.act === "save", off = busy || held ? { "aria-disabled": true } : {};
    return (
      <Noted key={i} note={way.note}>
        {(described) => (
          <Button {...looks} {...described} {...off} onClick={() => void ask(i, way.act, way.args)}>
            {sending === i || held ? BUSY[way.act] ?? "Asking…" : way.label}
          </Button>
        )}
      </Noted>
    );
  };
  return ways.length ? <div className="nx-actions nx-ways" ref={lead ? acting.why : undefined}>{ways.map(draw)}</div> : null;
}

/** The request a refusal is about, by its ways on. None once what it was about has changed, and they are gone. */
const requestOf = ({ ways }: Refusal) =>
  ways.flatMap((way) => ("act" in way && typeof way.args["id"] === "string" ? [way.args["id"]] : []))[0];

/** Why it was refused, or that it was done when nothing else says so. */
export function Refused({ acting }: { acting: Acting }) {
  const { refused, told, why } = acting;
  if (!refused) return told ? <p className="nx-told" role="status">{told}</p> : null;
  const id = requestOf(refused);
  return (
    <div className="nx-refused" role="alert" ref={why}>
      <p>{refused.said}</p>
      {refused.canSave && id ? <SaveFiles id={id} of={refused.canSave} acting={acting} /> : null}
      <Ways acting={acting} />
    </div>
  );
}
