import { useRef, useState, type ReactNode } from "react";
import type { AppActName, AppActs, WayOn } from "../contract.js";
import type { Refusal } from "../source/live.js";
import { Button, Go, type Look } from "./kit.js";
import { useLive } from "./live-context.js";

/** Why a page should keep a button drawn: its act is on its way, or the server refused it and that has to be read. */
export type Hold = "sending" | "refused";

interface ActButtonProps<Name extends AppActName> {
  act: Name;
  args: AppActs[Name];
  /** What it says while the act is on its way. */
  busy: string;
  /** What a screen reader calls it, when its own words don't say what it is about. */
  name?: string;
  children: ReactNode;
  disabled?: boolean;
  look?: Look;
  small?: boolean;
  /** Pressed by Enter in the form it is in. The form itself must send nothing. */
  submit?: boolean;
  /** Told once the act was done and the page shows it. */
  onDone?: () => void;
  /**
   * Told why the page should keep it drawn, and undefined once there is no reason to. An act that got no answer is
   * no reason: whether it was done is what the next read shows, and offering it again after that could do it twice.
   */
  onHold?: (why: Hold | undefined) => void;
}

/**
 * A button that asks the project's server for one act. It is not drawn when
 * the server can't do it. While the act is on its way the button says so and
 * can't be pressed again; a refusal is said right under it, with its ways on.
 */
export function ActButton<Name extends AppActName>(props: ActButtonProps<Name>) {
  const { act, args, busy, name, children, disabled, submit, onDone, onHold, ...looks } = props;
  const { said, send } = useLive();
  /** The label of the way on that was pressed, or "" for the button itself. */
  const [sending, setSending] = useState<string>(), [refused, setRefused] = useState<Refusal>();
  const button = useRef<HTMLButtonElement>(null), why = useRef<HTMLDivElement>(null);

  const ask = async <Asked extends AppActName>(from: string, asked: Asked, its: AppActs[Asked]) => {
    if (sending !== undefined) return;
    setSending(from);
    onHold?.("sending");
    const reply = await send(asked, its);
    // The way on that was pressed goes away with its refusal, so the keyboard goes back to the button.
    if (why.current?.contains(document.activeElement)) button.current?.focus();
    setRefused(reply.ok ? undefined : reply);
    setSending(undefined);
    onHold?.(reply.ok || reply.unanswered ? undefined : "refused");
    if (reply.ok) onDone?.();
  };

  // `aria-disabled` and not `disabled` while it is on its way: a disabled button drops the keyboard's place.
  const onItsWay = sending === undefined ? {} : { "aria-disabled": true };
  const wayOn = (way: WayOn) => {
    if ("open" in way) return <Go key={way.label} small to={way.open}>{way.label}</Go>;
    if (!said.can.includes(way.act)) return null;
    const press = () => void ask(way.label, way.act, way.args as unknown as AppActs[AppActName]);
    return <Button key={way.label} small onClick={press} {...onItsWay}>{sending === way.label ? "Asking…" : way.label}</Button>;
  };

  return (
    <>
      {said.can.includes(act) ? (
        <Button
          ref={button} disabled={disabled} onClick={() => void ask("", act, args)} {...looks} {...onItsWay}
          {...(submit ? { type: "submit" as const } : {})} {...(name && sending !== "" ? { "aria-label": name } : {})}
        >
          {sending === "" ? busy : children}
        </Button>
      ) : null}
      {refused ? (
        <div className="nx-refused" role="alert" ref={why}>
          <p>{refused.said}</p>
          {refused.ways.length ? <div className="nx-actions">{refused.ways.map(wayOn)}</div> : null}
        </div>
      ) : null}
    </>
  );
}
