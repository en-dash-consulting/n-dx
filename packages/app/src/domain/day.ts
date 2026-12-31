/**
 * The day something happened where the person is, as `YYYY-MM-DD`. The text of
 * a moment names the day in Greenwich, which is already the next one by the
 * evening in the US. The server counts the same days
 * (packages/web/src/server/app/day-here.ts).
 */
export function dayHere(iso: string): string {
  // A day alone is one already. Read as a moment it is midnight in Greenwich, the day before in the US.
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const at = new Date(iso), two = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
}
