import { ActButton, type Hold } from "./act-button.js";
import { actsFor, setsAside } from "./build.js";
import type { Look } from "./kit.js";
import type { Req } from "./model.js";
import { building, useStanding, type Done } from "./on-its-way.js";

/*
 * STOPPING A BUILD, AND SETTING ASIDE WHAT IT HAD DONE. It is one act: the
 * build stops at once, and what the unfinished step did is set aside after.
 * When that second half can't be done the server refuses, though the build is
 * stopped, and the same act later only tries that half again. A build that
 * failed by itself can leave its work there too, and has only that half.
 */
const NOTE = "Everything that changed in this folder since the build began is set aside with it, also what you changed yourself. "
  + "It is kept, not thrown away.";

/** What a refusal that is on the page says already of a request whose build was stopped or failed. */
export function useToldOf(r: Req): { left: boolean; again: boolean } {
  const { refused } = useStanding(building(r.id)), all = Object.values(refused).flatMap((x) => (x ? [x.refusal] : []));
  const tries = all.filter(({ ways }) => ways.some((w) => "act" in w && w.act === "stop-build" && w.args["id"] === r.id));
  // The refusal has the same words, and goes on from there: "What it had done is still in the folder, because …".
  const words = r.trouble?.trim().replace(/[.!?]+$/, "");
  return {
    /** Its trouble. Of one that was stopped that is only that its work is still in the folder. Why one failed is another matter. */
    left: (r.standing === "out" && tries.some((x) => x.needs === "unsaved-work")) || (!!words && all.some((x) => x.said.includes(words))),
    /** It has the button to set it aside. */
    again: tries.length > 0,
  };
}

interface StopButtonProps {
  r: Req; look?: Look; small?: boolean | undefined;
  /** Whether to say in its name which request it is, for a list of them. */
  named?: boolean | undefined;
  slot?: string; onHold?: ((why: Hold | undefined) => void) | undefined;
  /** Told of a way on too: building over what can't be set aside is one. */
  onDone?: ((done: Done) => void) | undefined;
}
/**
 * Stops a build that is going on. Of one that is stopped or failed it sets aside
 * what is still in the folder, and is there only when that can work.
 */
export function StopButton({ r, named, slot = "stop-build", ...rest }: StopButtonProps) {
  const { sending } = useStanding(building(r.id)), { again } = useToldOf(r), aside = setsAside(r);
  // Only when it was pressed itself: a way on in its refusal says that on its own button.
  const going = sending?.slot === slot && sending.from === "stop-build";
  const said = aside ? "Set it aside" : "Stop it";
  return (
    <ActButton
      act="stop-build" args={{ id: r.id }} busy={aside ? "Setting it aside…" : "Stopping…"} entry={building(r.id)} slot={slot}
      offered={going || (actsFor(r).includes("stop-build") && !(aside && again))}
      note={aside ? NOTE : undefined} {...(named ? { name: `${said}: ${r.label}` } : {})} {...rest}
    >
      {said}
    </ActButton>
  );
}
