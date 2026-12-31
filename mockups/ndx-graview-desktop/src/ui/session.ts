import { useSyncExternalStore } from "react";
import type { Way } from "../data/projects.js";

/*
 * WHAT THIS WINDOW REMEMBERS THAT IS NOT ABOUT THE SHOP: whether the Guide is
 * open, how wide the sidebar is, which notices are up. The shop itself is in
 * the store.
 */
export interface Said { who: "you" | "guide"; text: string; about?: string; card?: "builds" | "needs" | "usage" | "draft"; draft?: string; used?: string; /** Where something can be done about it. */ links?: { label: string; to: string }[] }
export const NARROW = "(max-width: 60rem)";
export interface Session {
  guide: boolean; wide: boolean; log: Said[];
  /** A narrow window always starts as a rail; `open` lays the whole sidebar over the page. */
  narrow: boolean; open: boolean;
  rail: boolean; shown: string[]; closed: string[]; picking: boolean;
  notices: string[]; quiet: string[]; leftovers: boolean; elsewhere: boolean;
  /** Hold moving pictures still. */
  calm: boolean;
  menu: boolean; first: "" | "owner";
  /** The folder about to be chosen is one somebody else already set up. */
  shared: boolean;
  /** The way in somebody chose, while n-dx reads the folder, and what they said they wanted. */
  settingUp: "" | Way; saying: string;
  /** Words just asked for, while they are being read. */
  reading: string;
  /** The first result somebody has used, so the next step is to keep it. */
  tried: string; /** They would rather find their own way. */ alone: boolean;
  /** The kept change somebody pressed Undo on, until they say whether they meant it. */
  asking: string;
  /** What was just undone or stopped, or put back again, so it is said and can be taken back. */
  took: { ids: string[]; back?: boolean } | null;
  picked: string[]; scene: number | null; scenes: boolean; scheme: "dark" | "light"; showing: Record<string, boolean>;
}
export const START: Session = {
  guide: false, wide: false, log: [], narrow: typeof matchMedia !== "undefined" && matchMedia(NARROW).matches, open: false, rail: false, shown: ["needs", "building", "projects", "computer"], closed: [], picking: false,
  notices: [], quiet: [], leftovers: false, elsewhere: false, calm: false, menu: false, first: "", shared: false, settingUp: "", saying: "", reading: "", tried: "", alone: false, asking: "", took: null, picked: ["servers", "analyzes", "copies", "holds"], scene: null, scenes: false, scheme: "dark", showing: {},
};
let state: Session = START;
const heard = new Set<() => void>();
export const session = {
  get: () => state,
  set(patch: Partial<Session> | ((was: Session) => Partial<Session>)) {
    state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
    heard.forEach((tell) => tell());
  },
  heard: (tell: () => void) => void heard.add(tell),
  show: (key: string, open?: boolean) => session.set((was) => ({ showing: { ...was.showing, [key]: open ?? !was.showing[key] } })),
  notice: (id: string) => session.set((was) => ({ notices: [id, ...was.notices.filter((x) => x !== id)].slice(0, 3) })),
  dismiss: (id: string) => session.set((was) => ({ notices: was.notices.filter((x) => x !== id) })),
};
export const useSession = () => useSyncExternalStore((tell) => (heard.add(tell), () => heard.delete(tell)), session.get);
