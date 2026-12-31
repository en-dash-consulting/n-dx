/**
 * Why an act was not done, with a way on: what the pages show instead of an error.
 *
 * @module web/server/app/refusal
 */

import type { ActReply, WayOn } from "../../shared/index.js";

export type Refusal = Extract<ActReply, { ok: false }>;

export const SEE_PENDING: WayOn = { label: "See pending work", open: "/pending" };

/** Thrown by an act before it changes anything. `status` is the HTTP one. */
export class ActRefused extends Error {
  readonly reply: Refusal;

  constructor(readonly status: 400 | 404 | 409, said: string, ways: WayOn[] = [SEE_PENDING]) {
    super(said);
    this.name = "ActRefused";
    this.reply = { ok: false, said, ways };
  }
}
