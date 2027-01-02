/**
 * Why an act was not done, with a way on: what the pages show instead of an error.
 *
 * @module web/server/app/refusal
 */

import type { ActReply, AppActs, WayOn } from "../../shared/index.js";

export type Refusal = Extract<ActReply, { ok: false }>;

export const SEE_PENDING: WayOn = { label: "See pending work", open: "/pending" };

/** The way on when nothing could be made of what was typed: an idea, with its words kept. */
export function saveAsItIs({ said, before, question, answer }: AppActs["read"]): WayOn {
  const args = { said, ...(before ? { before } : {}), ...(question ? { question } : {}), ...(answer ? { answer } : {}) };
  return { label: "Save it as it is", act: "save", args };
}

/** Thrown by an act before it changes anything. `status` is the HTTP one. */
export class ActRefused extends Error {
  readonly reply: Refusal;

  constructor(
    readonly status: 400 | 404 | 409, said: string, ways: WayOn[] = [SEE_PENDING], more: Pick<Refusal, "needs" | "id" | "canSave"> = {},
  ) {
    super(said);
    this.name = "ActRefused";
    this.reply = { ok: false, ...more, said, ways };
  }
}

/** Somebody settled it another way since the page was read. Theirs stays, and what was typed is still on the page. */
export function changedSince(said: string, way: WayOn): ActRefused {
  return new ActRefused(409, said, [way], { needs: "changed-since" });
}
