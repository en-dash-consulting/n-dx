/**
 * The day something happened where the person is. This server runs on their own
 * computer, so its time zone is theirs, and the pages count the same days.
 *
 * @module web/server/app/day-here
 */

/** As `YYYY-MM-DD`. Empty when `at` is no moment. */
export function dayHere(at: Date | string): string {
  // A date alone names its day already. Read as a moment it is midnight in Greenwich, the day before in the US.
  if (typeof at === "string" && /^\d{4}-\d{2}-\d{2}$/.test(at)) return at;
  const moment = new Date(at);
  if (Number.isNaN(moment.getTime())) return "";
  const two = (n: number): string => String(n).padStart(2, "0");
  return `${moment.getFullYear()}-${two(moment.getMonth() + 1)}-${two(moment.getDate())}`;
}
