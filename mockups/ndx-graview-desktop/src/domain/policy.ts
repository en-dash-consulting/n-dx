import type { Policy } from "@graview/core";

/**
 * WHO DECIDES. The AI doing a build may say what it is doing, report its
 * reviews and finish its own step, and nothing else: only a person asks, keeps, undoes or cleans up.
 * The store holds everybody to it, so no page and no assistant is a way round.
 */
const BUILDING = ["note-progress", "start-stage", "finish-review", "raise-problem", "settle-problem", "finish-step"] as const;
export const policy: Policy = {
  roles: ["owner", "builder"],
  grants: [
    { roles: ["owner"], mutations: "*", except: [...BUILDING] },
    { roles: ["builder"], mutations: [...BUILDING] },
  ],
};
