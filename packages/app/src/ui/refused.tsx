import { useLocation } from "@graview/pages";
import { useEffect, useRef, useState, type RefObject } from "react";
import type { AppActName, AppActs, Reading, WayOn } from "../contract.js";
import type { Refusal } from "../source/live.js";
import { Button, Go } from "./kit.js";
import { useLive } from "./live-context.js";

/*
 * SENDING AN ACT AND SAYING WHY IT WAS REFUSED, for a button (act-button.tsx)
 * and for a page that sends one by itself. A way on that is an act is sent
 * exactly as it came, and its reply is taken as any other reply to that act.
 */

/** Why a page should keep a button drawn: its act is on its way, or the server refused it and that has to be read. */
export type Hold = "sending" | "refused";
/** An act that was done, and what the server said of it. A way on can be another act than the one that was refused. */
export interface Done { act: AppActName; args: Record<string, unknown>; id?: string; reading?: Reading }
/** What was pressed: a way on by its place in the refusal, or a button by its name. */
type Pressed = number | string;

export interface Acting {
  sending: Pressed | undefined;
  refused: Refusal | undefined;
  /** Around the refusal, to tell whether the keyboard is in it. */
  why: RefObject<HTMLDivElement | null>;
  ask: (from: Pressed, act: AppActName, args: object) => Promise<void>;
  dismiss: () => void;
}

interface Asked {
  /** What the refusal is about. Its ways on hold these arguments, so it is no longer said once they changed. */
  about: unknown;
  onDone?: ((done: Done) => void) | undefined;
  onHold?: ((why: Hold | undefined) => void) | undefined;
  /** Where the keyboard goes when it was in a refusal that goes away. */
  place: RefObject<HTMLElement | null>;
}
export function useAct({ about, onDone, onHold, place }: Asked): Acting {
  const { send } = useLive(), its = JSON.stringify(about), why = useRef<HTMLDivElement>(null);
  const [sending, setSending] = useState<Pressed>(), [last, setLast] = useState<{ about: string; refusal: Refusal }>();
  const leave = () => { if (why.current?.contains(document.activeElement)) place.current?.focus(); };
  const latest = useRef(its);
  useEffect(() => { latest.current = its; });
  /** A refusal of what has changed since it was sent is said all the same, without the ways on that would send the old arguments. */
  const lastOf = (refusal: Refusal) => {
    const about = latest.current;
    return { about, refusal: about === its ? refusal : { ...refusal, ways: refusal.ways.filter((way) => "open" in way) } };
  };
  return {
    sending, why, refused: last?.about === its ? last.refusal : undefined,
    async ask(from, act, args) {
      if (sending !== undefined) return;
      setSending(from);
      onHold?.("sending");
      const reply = await send(act, args as AppActs[AppActName]);
      // The way on that was pressed goes away with its refusal.
      leave();
      setLast(reply.ok ? undefined : lastOf(reply));
      setSending(undefined);
      onHold?.(reply.ok || reply.unanswered ? undefined : "refused");
      if (reply.ok) onDone?.({ act, args: args as Done["args"], ...reply });
    },
    dismiss() {
      leave();
      setLast(undefined);
      onHold?.(undefined);
    },
  };
}

const BUSY: Partial<Record<AppActName, string>> = { read: "Reading…", save: "Saving…" };

/** The ways on, as they came. One that is an act this server can't do is not drawn. `lead`: they are what the page is for. */
export function Ways({ acting, lead }: { acting: Acting; lead?: boolean }) {
  const { said } = useLive(), { pathname } = useLocation(), { sending, refused, ask, dismiss } = acting;
  const ways = refused?.ways.filter((way) => "open" in way || said.can.includes(way.act)) ?? [];
  const draw = (way: WayOn, i: number) => {
    const looks = lead ? { look: i ? "" as const : "primary" as const } : { small: true };
    if ("open" in way) {
      // The page it leads to is this one, which is right behind the refusal.
      if (way.open === pathname) return <Button key={i} {...looks} onClick={dismiss}>{way.label}</Button>;
      return <Go key={i} {...looks} to={way.open}>{way.label}</Go>;
    }
    return (
      <Button
        key={i} {...looks} onClick={() => void ask(i, way.act, way.args)} {...(sending === undefined ? {} : { "aria-disabled": true })}
      >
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
