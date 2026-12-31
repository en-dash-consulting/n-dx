import { useLocation } from "@graview/pages";
import { useEffect, useRef, useSyncExternalStore, type RefObject } from "react";
import type { AppActName, AppActs, WayOn } from "../contract.js";
import type { Refusal } from "../source/live.js";
import { Button, Go } from "./kit.js";
import { useLive } from "./live-context.js";
import { useWay, type Done, type Pressed, type Sending } from "./on-its-way.js";

/*
 * SENDING AN ACT AND SAYING WHY IT WAS REFUSED, for a button (act-button.tsx)
 * and for a page that sends one by itself. A way on that is an act is sent
 * exactly as it came, and its reply is taken as any other reply to that act.
 */

/** Why a page should keep a button drawn: its act is on its way, or the server refused it and that has to be read. */
export type Hold = "sending" | "refused";

export interface Acting {
  /** What was pressed here and is on its way. */
  sending: Pressed | undefined;
  /** Whatever is on its way for the same entry. Nothing else about it is sent meanwhile. */
  busy: Sending | undefined;
  refused: Refusal | undefined;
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
  /** Told once it was done, also when the page is gone by then. */
  onDone?: ((done: Done) => void) | undefined;
  onHold?: ((why: Hold | undefined) => void) | undefined;
  /** Where the keyboard goes when it was in a refusal that goes away. */
  place: RefObject<HTMLElement | null>;
}
export function useAct({ about, entry, slot = "", onDone, onHold, place }: Asked): Acting {
  const { send } = useLive(), its = JSON.stringify(about), why = useRef<HTMLDivElement>(null), way = useWay(entry);
  const { sending: busy, refused } = useSyncExternalStore(way.heard, way.get), last = refused[slot];
  const leave = () => { if (why.current?.contains(document.activeElement)) place.current?.focus(); };
  useEffect(() => { way.latest.set(slot, its); });
  useEffect(() => way.drawn(), [way]);
  /** A refusal of what has changed since it was sent is said all the same, without the ways on that would send the old arguments. */
  const lastOf = (refusal: Refusal) => {
    const now = way.latest.get(slot) ?? its;
    return { about: now, refusal: now === its ? refusal : { ...refusal, ways: refusal.ways.filter((w) => "open" in w) } };
  };
  return {
    busy, sending: busy?.slot === slot ? busy.from : undefined, why, refused: last?.about === its ? last.refusal : undefined,
    async ask(from, act, args) {
      if (way.get().sending) return;
      way.set({ ...way.get(), sending: { slot, from, act } });
      onHold?.("sending");
      const reply = await send(act, args as AppActs[AppActName]);
      // The way on that was pressed goes away with its refusal.
      leave();
      way.set({ refused: { ...way.get().refused, [slot]: reply.ok ? undefined : lastOf(reply) } });
      onHold?.(reply.ok || reply.unanswered ? undefined : "refused");
      if (!reply.ok) return;
      const done: Done = { act, args: args as Done["args"], ...reply };
      // The page that is open goes on first, and what was sent is let go of behind it.
      way.done.forEach((tell) => tell(done));
      onDone?.(done);
    },
    dismiss() {
      leave();
      way.set({ ...way.get(), refused: { ...way.get().refused, [slot]: undefined } });
      onHold?.(undefined);
    },
  };
}

const BUSY: Partial<Record<AppActName, string>> = { read: "Reading…", save: "Saving…" };

/** The ways on, as they came. One that is an act this server can't do is not drawn. `lead`: they are what the page is for. */
export function Ways({ acting, lead }: { acting: Acting; lead?: boolean }) {
  const { said } = useLive(), { pathname } = useLocation(), { sending, busy, refused, ask, dismiss } = acting;
  const ways = refused?.ways.filter((way) => "open" in way || said.can.includes(way.act)) ?? [];
  const draw = (way: WayOn, i: number) => {
    const looks = lead ? { look: i ? "" as const : "primary" as const } : { small: true };
    if ("open" in way) {
      // The page it leads to is this one, which is right behind the refusal.
      if (way.open === pathname) return <Button key={i} {...looks} onClick={dismiss}>{way.label}</Button>;
      return <Go key={i} {...looks} to={way.open}>{way.label}</Go>;
    }
    return (
      <Button key={i} {...looks} onClick={() => void ask(i, way.act, way.args)} {...(busy ? { "aria-disabled": true } : {})}>
        {sending === i ? BUSY[way.act] ?? "Asking…" : way.label}
      </Button>
    );
  };
  return ways.length ? <div className="nx-actions nx-ways" ref={lead ? acting.why : undefined}>{ways.map(draw)}</div> : null;
}

export function Refused({ acting }: { acting: Acting }) {
  if (!acting.refused) return null;
  return <div className="nx-refused" role="alert" ref={acting.why}><p>{acting.refused.said}</p><Ways acting={acting} /></div>;
}
