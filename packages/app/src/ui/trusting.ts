import { useLocation, useNavigate } from "@graview/pages";
import { useEffect, useRef, useState } from "react";
import { acceptChanges, allow, readChanges, readTrust, type Changes, type Trust } from "../source/trust.js";
import { useLive } from "./live-context.js";

/*
 * THE TWO QUESTIONS OF /trust, ONE AFTER THE OTHER. What is on the page is what
 * was read when it opened and stays until something is pressed, so a press can
 * only ever allow what somebody could see.
 */

/** What is on the page. */
export interface Shown {
  /** Another number for everything new that is shown. Nothing was read yet at 0. */
  round: number;
  /** Undefined when it can't be read. */
  trust?: Trust | undefined;
  /** Undefined when nobody knows whether anything changed. */
  changes?: Changes | undefined;
  /** What came of the last press, when that has to be said. */
  said?: string;
  /** The same can be pressed again. */
  again?: boolean;
}

export const isAsked = (trust: Trust) => trust.state === "untrusted" || trust.state === "changed";
export const isOpen = (changes: Changes | undefined): changes is Changes => !!changes && (changes.lost || changes.paths.length > 0);

const CHANGED = "These settings changed while you were reading.";
const MORE = "What your project may do is allowed now. There is one more question before it can build.";
const SAID = {
  failed: "That didn't work, so this may not be allowed yet.",
  unanswered: "Your project didn't answer, so this may not have been done.",
  building: "n-dx is building here. You can allow this when it's done.",
};

/** What the page shows once the settings changed, or that it can't show it. */
function nowShown(trust: Trust | undefined, changes: Changes | undefined) {
  if (!trust || (!isAsked(trust) && !changes)) return "What is different now can't be read yet.";
  if (isAsked(trust) || !isOpen(changes)) return "This is how they are now.";
  return changes.lost ? "Which ones isn't known." : "This is what changed by now.";
}

export function useTrust() {
  const { call } = useLive(), go = useNavigate(), { key } = useLocation();
  const [shown, setShown] = useState<Shown>({ round: 0 }), [sending, setSending] = useState(false);
  /** Whether the page is still open: an answer that comes later moves nobody. */
  const here = useRef(true), busy = useRef(false);

  /** Puts something new on the page. */
  const show = (next: Omit<Shown, "round">) => setShown(({ round }) => ({ ...next, round: round + 1 }));
  /** `refused` is what came of a press, and `listed` the new list when its reply had one. */
  const read = async (refused?: string, listed?: Changes) => {
    const [trust, changes] = await Promise.all([readTrust(call), listed ?? readChanges(call)]);
    show({ trust, changes, ...(refused ? { said: `${refused} ${nowShown(trust, changes)}` } : {}) });
  };
  /** One thing at a time. */
  const during = async (work: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    await work();
    busy.current = false;
    setSending(false);
  };
  /** To the page they came from, or Home when this one was opened by its address. */
  const back = () => (key === "default" ? go("/", { replace: true }) : go(-1));
  const leave = () => { if (here.current) back(); };
  const stay = (why: keyof typeof SAID) => setShown((was) => ({ ...was, said: SAID[why], again: true }));

  useEffect(() => {
    here.current = true;
    void during(read);
    return () => { here.current = false; };
    // Once for each time the page is opened. It is never read again by itself.
  }, []);

  return {
    shown, sending, back,
    readAgain: () => during(read),
    allowProject: ({ digest }: Trust) => during(async () => {
      const reply = await allow(call, digest);
      if (reply.of === "changed") return read(`${CHANGED} Nothing was allowed.`);
      if (reply.of === "failed" || reply.of === "unanswered") return stay(reply.of);
      const changes = await readChanges(call), { trust } = reply;
      if (reply.of === "others") {
        return show({ trust, changes, said: `${CHANGED} They were allowed as they are now, which is what you see here.` });
      }
      // The press worked, and the page still asks something: without this it reads as if nothing had happened.
      if (isOpen(changes)) return show({ trust, changes, said: MORE });
      leave();
    }),
    allowChanges: (changes: Changes) => during(async () => {
      const reply = await acceptChanges(call, changes);
      if (reply.of === "accepted") return leave();
      if (reply.of !== "changed") return stay(reply.of);
      // What the project may do can have changed along with them, and is asked first.
      return read(CHANGED, reply.changes);
    }),
  };
}
