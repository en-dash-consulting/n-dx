import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import type { AppActName, AppActs } from "../contract.js";
import { Button, Noted, type Look } from "./kit.js";
import { useLive } from "./live-context.js";
import type { Done } from "./on-its-way.js";
import { Refused, useAct, type Hold } from "./refused.js";

export type { Hold };

interface ActButtonProps<Name extends AppActName> {
  act: Name;
  args: AppActs[Name];
  /** What it says while the act is on its way. */
  busy: string;
  /** What a screen reader calls it, when its own words don't say what it is about. */
  name?: string;
  /** What to know before it is pressed. */
  note?: string | undefined;
  children: ReactNode;
  disabled?: boolean;
  look?: Look;
  small?: boolean;
  /** Pressed by Enter in the form it is in. The form itself must send nothing. */
  submit?: boolean;
  /** What it works on, when other buttons do too, and which of them this is. One act at a time is sent for it (on-its-way.ts). */
  entry?: string;
  slot?: string;
  /** The words it saves, when other places can save them too. */
  words?: string;
  /** False where what it does can't be done anymore: only what came of pressing it is still said. */
  offered?: boolean;
  /** Told once the act was done and the page shows it. A way on that was pressed can have been another act. */
  onDone?: (done: Done) => void;
  /**
   * Told why the page should keep it drawn, and undefined once there is no reason to. An act that got no answer is
   * no reason: whether it was done is what the next read shows, and offering it again after that could do it twice.
   */
  onHold?: (why: Hold | undefined) => void;
  /** Where the keyboard goes from a refusal that goes away: the button, unless something else has to be chosen first. */
  place?: RefObject<HTMLElement | null>;
}

/**
 * A button that asks the project's server for one act. It is not drawn when
 * the server can't do it. While the act is on its way the button says so and
 * can't be pressed again; a refusal is said right under it, with its ways on.
 */
export function ActButton<Name extends AppActName>(props: ActButtonProps<Name>) {
  const { act, args, busy, name, note, children, disabled, submit, entry, slot, words, offered = true, ...rest } = props;
  const { onDone, onHold, place, ...looks } = rest;
  const { said } = useLive(), button = useRef<HTMLButtonElement>(null);
  const acting = useAct({ about: args, entry, slot, words, onDone, onHold, place: place ?? button });
  const mine = acting.sending === act || acting.saving;
  // `aria-disabled` and not `disabled` while something is on its way: a disabled button drops the keyboard's place.
  const onItsWay = acting.busy || acting.saving ? { "aria-disabled": true } : {};
  /** The button while it has the keyboard. */
  const had = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!had.current || had.current.isConnected) return;
    had.current = null;
    // It went away under the keyboard, which goes on from what took its place.
    if (document.activeElement === document.body) (button.current ?? acting.why.current?.querySelector<HTMLElement>("button, a"))?.focus();
  });
  return (
    <>
      {offered && said.can.includes(act) ? (
        <Noted note={note}>
          {(described) => (
            <Button
              ref={button} disabled={disabled} onClick={() => void acting.ask(act, act, args)} {...looks} {...onItsWay} {...described}
              onFocus={(e) => { had.current = e.currentTarget; }} onBlur={() => { had.current = null; }}
              {...(submit ? { type: "submit" as const } : {})} {...(name && !mine ? { "aria-label": name } : {})}
            >
              {mine ? busy : children}
            </Button>
          )}
        </Noted>
      ) : null}
      <Refused acting={acting} />
    </>
  );
}
