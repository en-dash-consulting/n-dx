import { documentSchemes, type Brand } from "@graview/core";

/*
 * n-dx's own colors: teal for "yours to press", purple in the mark, navy
 * ground. Graview derives both schemes from the accent and measures them; the
 * dark one is then put on n-dx's navy.
 */
const derived = documentSchemes("#00e5b9");
if (!derived.ok) throw new Error(`The brand cannot be derived: ${derived.why}`);

const LOGO = [
  '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">',
  '<rect x="1" y="1" width="22" height="22" rx="6" fill="#6c41f0" stroke="#00e5b9" stroke-width="2"/>',
  '<text x="12" y="16" text-anchor="middle" font-family="ui-sans-serif,system-ui,sans-serif"',
  ' font-size="10.5" font-weight="700" fill="#fff">dx</text></svg>',
].join("");

export const brand: Brand = {
  name: "n-dx",
  logo: LOGO,
  typography: {
    body: '-apple-system, BlinkMacSystemFont, "Segoe UI", ui-sans-serif, system-ui, sans-serif',
    display: '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", ui-sans-serif, system-ui, sans-serif',
    mono: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
  },
  shape: { radius: 10, density: 1 },
  accents: {
    part: 252, ability: 268, rule: 200, request: 28, step: 58, run: 95, save: 325, code: 165, finding: 350,
    check: 135, assistant: 285, project: 238, running: 215, leftover: 42, review: 306, problem: 10, use: 115,
  },
  schemes: {
    light: {
      ...derived.schemes.light,
      ground: "#f6f7fb",
      groundDeep: "#edeff6",
      panelMuted: "#f9fafd",
      bar: "#f1f3f9",
    },
    dark: {
      ...derived.schemes.dark,
      ground: "#0c0e1a",
      groundDeep: "#080a14",
      panel: "#151829",
      panelMuted: "#11131f",
      edge: "#2a2f4a",
      edgeBright: "#5f69aa",
      ink: "#eceef5",
      inkMuted: "#a5aac3",
      inkFaint: "#8a8fae",
      bar: "#0a0c17",
      float: "#181b2e",
      warn: "#ffb48f",
      bad: "#ff8aa5",
      good: "#5fe3bd",
    },
  },
};
