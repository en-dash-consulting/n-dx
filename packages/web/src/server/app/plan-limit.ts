/**
 * What an AI recorded about its plan, in one shape for every AI, and the end
 * of a limit as an AI's own message says it. Pure.
 *
 * @module web/server/app/plan-limit
 */

/** One reading of a plan, as the AI recorded it. Times are ISO 8601. */
export interface PlanFigure {
  /** The share of the plan's week that is used, 0 to 1. */
  used: number;
  /** When it was recorded. */
  usedAt: string;
  /** The week it is about. */
  began: string;
  resets: string;
  /** The five-hour window: the share left, until it starts again. */
  window?: { left: number; resets: string };
  /** There is no room left until then. */
  fullUntil?: string;
}

/** What an AI says when its plan has no room left. Hench's diagnosis has no class for it. */
const PLAN_LIMIT = /\bhit your\b.{0,30}\blimit\b|\busage limit reached\b/i;
const HOUR = 3_600_000;
const WEEK = 7 * 24 * HOUR;

/** A limit an AI ran into, in milliseconds since 1970. */
export interface PlanLimit {
  /** When it ends, only when the message says so for certain. */
  ends?: number;
  /** When to stop saying so without an end: after the week it names, or else the shortest window. */
  latest: number;
}

/** `at` is when the message was recorded. Undefined when it is about something else. */
export function planLimitOf(message: string, at: number): PlanLimit | undefined {
  if (!PLAN_LIMIT.test(message)) return undefined;
  const latest = at + (/\bweek(?:ly)?\b/i.test(message) ? WEEK : 5 * HOUR);
  const ends = endSaid(message, at);
  // A moment outside the window was not read right.
  const longest = /\b(?:(?:5|five)[- ]hour|session)\b/i.test(message) ? 5 * HOUR : WEEK;
  return ends !== undefined && ends <= at + longest ? { ends, latest } : { latest };
}

/** "resets 3:40am (America/New_York)", or with a day, "resets Jan 5, 3pm (…)", or a year too when it is another. */
const END = new RegExp([
  /\bresets?\s+(?:at\s+)?/,
  /(?:([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:,\s+(\d{4}))?(?:,|\s+at|,\s+at)?\s+)?/,
  /(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?\s*/,
  /\(([A-Za-z]+(?:[/_+-][A-Za-z0-9]+)*)\)/,
].map((part) => part.source).join(""), "i");
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** The first such moment after `at`. Undefined when none is said, or a clock change makes it two moments or none. */
function endSaid(message: string, at: number): number | undefined {
  const match = END.exec(message);
  if (!match) return undefined;
  const [, monthName, day, year, hourSaid, minute, half, zone] = match;
  const month = monthName ? MONTHS.indexOf(monthName.toLowerCase()) : undefined;
  const hour = Number(hourSaid);
  if (month === -1 || hour < 1 || hour > 12 || Number(minute ?? 0) > 59) return undefined;
  const wall = wallClock(zone!);
  if (!wall) return undefined;

  const today = new Date(wall(at));
  const time = ((hour % 12) + (half!.toLowerCase() === "p" ? 12 : 0)) * HOUR + Number(minute ?? 0) * 60_000;
  const days = month === undefined
    ? [0, 1].map((n) => Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + n))
    : (year ? [Number(year)] : [0, 1].map((n) => today.getUTCFullYear() + n)).map((y) => Date.UTC(y, month, Number(day)));
  for (const date of days) {
    const said = date + time;
    // Where the wall clock says so: the offset is a whole number of quarter hours, at most 14 hours.
    const [before, after] = [said - 24 * HOUR, said + 24 * HOUR];
    const moments = new Set([before, after].map((near) => said - (wall(near) - near)).filter((t) => wall(t) === said));
    if (moments.size !== 1) return undefined;
    const [moment] = moments;
    if (moment! > at) return moment;
  }
  return undefined;
}

/** What the wall clock shows in a time zone, as if it were UTC. Undefined for a zone nobody knows. */
function wallClock(timeZone: string): ((at: number) => number) | undefined {
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
    });
  } catch {
    // The message named something that is no time zone, so it says no moment.
    return undefined;
  }
  return (at) => {
    const part = Object.fromEntries(format.formatToParts(at).map(({ type, value }) => [type, Number(value)]));
    return Date.UTC(part.year!, part.month! - 1, part.day, part.hour, part.minute, part.second) + (at % 1000);
  };
}

/** "Monday at 9:00 am", or with the date once the day of the week could be another week's. In this computer's own time. */
export function momentSaid(moment: number, recordedAt: number): string {
  const soon = moment - recordedAt < 6 * 24 * HOUR;
  const day = new Intl.DateTimeFormat("en-US", soon ? { weekday: "long" } : { month: "long", day: "numeric" });
  const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
  return `${day.format(moment)} at ${time.format(moment).replace(/\s/g, " ").toLowerCase()}`;
}
