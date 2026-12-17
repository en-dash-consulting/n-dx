// Shared by the page and the server tests. Flags "Done when" lines that cannot be checked.
const VAGUE = /\b(good|nice|fast|quick|easy|easily|intuitive|better|properly|works? well|user[- ]friendly|robust|seamless|clean|simple|improved?|smooth|efficient)\b/i;

export function vagueHint(text) {
  const t = String(text ?? "").trim();
  if (!t) return null;
  const words = t.split(/\s+/).length;
  if (words < 4) return "Add a little more: who does what, and what do they see?";
  const m = t.match(VAGUE);
  if (m) return `"${m[0]}" is hard to check. What would someone see or measure instead?`;
  return null;
}
