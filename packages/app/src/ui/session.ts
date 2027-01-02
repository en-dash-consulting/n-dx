import { useSyncExternalStore } from "react";

/*
 * WHAT THIS WINDOW REMEMBERS THAT IS NOT ABOUT THE PROJECT: how wide the
 * sidebar is, which of its sections show, light or dark. The project itself
 * is in the store.
 */
export type SchemeName = "dark" | "light";
export const NARROW = "(max-width: 60rem)";
export interface Said { who: "you" | "guide"; text: string; ways?: { label: string; to: string }[] }
export interface Session {
  /** A narrow window always starts as a rail; `open` lays the whole sidebar over the page. */
  narrow: boolean;
  open: boolean;
  rail: boolean;
  shown: string[];
  closed: string[];
  picking: boolean;
  scheme: SchemeName;
  /** Whether the Guide is open, and what was said in it. */
  guide: boolean;
  log: Said[];
  /** What is typed in the Guide and not sent yet. Closing the Guide keeps it. */
  typed: string;
  /** What to say in the corner, by the id of the need it is about. The newest first. */
  notices: string[];
  /** What was undone or stopped, or put `back`, each said in the corner until that is answered. The newest last. */
  took: { id: string; back?: boolean; /** Another number each time something is said. */ n: number }[];
  /** They would rather find their own way to a first change. */
  alone: boolean;
  /** They asked for the pictures of a build to hold still. */
  calm: boolean;
  /** Which disclosures are open, by their id. */
  showing: Record<string, boolean>;
}

export const START: Session = {
  narrow: false, open: false, rail: false, shown: ["needs", "building", "projects", "computer"], closed: [], picking: false,
  scheme: "dark", guide: false, log: [], typed: "", notices: [], took: [], alone: false, calm: false, showing: {},
};

let state: Session = START;
const heard = new Set<() => void>();
export const session = {
  get: () => state,
  set(patch: Partial<Session> | ((was: Session) => Partial<Session>)) {
    state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
    heard.forEach((tell) => tell());
  },
  /** Told after every change, until the answer is called. */
  heard(tell: () => void) {
    heard.add(tell);
    return () => void heard.delete(tell);
  },
  show: (key: string) => session.set((was) => ({ showing: { ...was.showing, [key]: !was.showing[key] } })),
};

let said = 0;
/** One message in the corner for each request, which says what was done to it last. The others stay. */
export const sayTook = (id: string, back = false) => session.set(({ took }) => (
  { took: [...took.filter((x) => x.id !== id), { id, n: said += 1, ...(back ? { back } : {}) }] }
));
/** Says that this was undone or stopped. It comes once the records show it. */
export const tookOut = (id: string) => sayTook(id);

/** Whether the sidebar is only a rail now. A narrow window goes by `open` alone. */
export const isRail = (s: Session) => (s.narrow ? !s.open : s.rail);
export const useSession = () => useSyncExternalStore(session.heard, session.get, session.get);
