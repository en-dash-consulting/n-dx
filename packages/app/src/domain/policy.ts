import type { Policy } from "@graview/core";

/**
 * WHO DECIDES. The project's server does. It is asked by `send`
 * (src/source/live.ts), and what came of it arrives with its next answer, so
 * nobody may write to the store here: not a page of ours, and not a form or a
 * button Graview draws for a record.
 */
export const policy: Policy = { roles: ["owner"], grants: [] };
