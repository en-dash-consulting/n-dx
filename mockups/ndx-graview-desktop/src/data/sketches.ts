import type { SketchKind } from "../domain/schema.js";

/*
 * WHAT EACH REQUEST WOULD LOOK LIKE. A model does not draw these. It picks one
 * of the layouts in src/ui/sketch.tsx and fills in a few words, which costs
 * almost nothing and always comes out looking the same way. A word that starts
 * with "+" is new; everything else is there today.
 */
export interface Sketched { sketch: SketchKind; sketchSays: string[] }
const of = (sketch: SketchKind, ...sketchSays: string[]): Sketched => ({ sketch, sketchSays });

export const SKETCHES: Record<string, Sketched> = {
  gift: of("checkout", "Lemon cake", "$24.00", "+Gift card SWEET-10", "+-$10.00", "Pay $14.00"),
  dark: of("themes", "My Shop"),
  untangle: of("untangle", "Checkout", "Payments"),
  news: of("footer", "+News from the oven", "+Email address", "+Join"),
  sales: of("email", "+To: the owner", "+Your week at My Shop", "+42", "+orders", "+$1,310", "+taken"),
  fast: of("checkout", "Lemon cake", "$24.00", "+How they pay", "?", "Pay"),
  export: of("sheet", "+orders.csv", "+Order", "+Date", "+Customer", "+Total"),
  loyal: of("stamps", "+Loyalty card", "+The tenth loaf is free"),
  signup: of("form", "Make an account", "Sign up", "+Says what is wrong with it", "+bartholomew.f@long.example"),
  "open-signup": of("form", "+Make an account", "+Create account", "", "+Email address", "+Password"),
  logo: of("swap", "The old logo", "+The new logo"),
  hours: of("hours", "+Open today", "+Thursday · 7 to 3"),
  card: of("checkout", "Lemon cake", "$24.00", "+Card number", "+4242", "Pay $24.00"),
  codes: of("checkout", "Lemon cake", "$24.00", "+Code SPRING", "+-$2.40", "Pay $21.60"),
  reset: of("form", "+Forgot your password?", "+Email me a link", "", "+Email address"),
  past: of("sheet", "+Your orders", "+Order", "+Date", "+Total"),
  receipt: of("email", "+To: the customer", "+Your receipt", "+1", "+lemon cake", "+$24", "+paid"),
  contact: of("form", "+Get in touch", "+Send message", "", "+Email address", "+How can we help?"),
  holiday: of("hours", "+Holiday hours", "+Dec 24 · 7 to noon", "+Dec 25 · Closed", "+Dec 26 · 9 to 3"),
  "fix-grab": of("split", "Shared parts", "+Buttons", "+Forms", "+Helpers"),
  "fix-tests": of("tests", "Search", "+Finds by name", "+Filters by category", "+Says when nothing fits"),
};

/** A layout for words nobody has looked at closely yet, or none when they do not say enough to picture. */
export function sketchFor(said: string): Sketched | undefined {
  const s = said.toLowerCase();
  if (/dark|night|theme/.test(s)) return SKETCHES["dark"];
  if (/spreadsheet|export|csv|excel/.test(s)) return SKETCHES["export"];
  if (/loyal|points|stamp/.test(s)) return SKETCHES["loyal"];
  if (/newsletter|footer|mailing list/.test(s)) return SKETCHES["news"];
  if (/hours|open(ing)? times/.test(s)) return of("hours", "+Opening hours", "+Weekdays · 7 to 3", "+Saturday · 8 to 2", "+Sunday · Closed");
  if (/sign ?up|log ?in|sign ?in|form|account|password|contact/.test(s)) return of("form", `+${said.slice(0, 34)}`, "+Send", "", "+Email address");
  if (/e-?mail|summary|report|reminder/.test(s)) return of("email", "+From: My Shop", `+${said.slice(0, 40)}`, "", "", "", "");
  if (/gift card|discount|coupon|voucher/.test(s)) return of("checkout", "Lemon cake", "$24.00", "+Code", "+Applied", "Pay");
  if (/pay|checkout|cart/.test(s)) return of("checkout", "Lemon cake", "$24.00", "+What changes", "?", "Pay");
  return undefined;
}
/** The words for work nobody outside the code would notice. */
export const BEHIND: readonly SketchKind[] = ["untangle", "split", "tests"];
