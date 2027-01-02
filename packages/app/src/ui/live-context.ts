import { createContext, useContext } from "react";
import type { Neighbor } from "../source/hub.js";
import type { Link, Live } from "../source/live.js";
import type { Said } from "../source/store.js";

/** What every page has besides the records: what the last answer said, how it stands with the server, and the way to ask it. */
export interface Following {
  said: Said;
  link: Link;
  /** The other projects the hub knows. */
  others: readonly Neighbor[];
  /** The address of this project's dashboard, which the same server answers one step above these pages. */
  dashboard: string;
  look: Live["look"];
  send: Live["send"];
  call: Live["call"];
}
export const LiveContext = createContext<Following | undefined>(undefined);

export function useLive(): Following {
  const live = useContext(LiveContext);
  if (!live) throw new Error("A page was drawn outside the app's window.");
  return live;
}
