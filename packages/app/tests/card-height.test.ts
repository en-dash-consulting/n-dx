import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * jsdom lays nothing out, so this adds up the tallest card the style sheets
 * allow, in rem of 16 px. It holds at every width, because each row is a
 * number of lines and not of words. Opening the pages in a real browser on
 * every change is a request of its own.
 */
const css = ["parts", "home", "frame"].map((name) => readFileSync(join(import.meta.dirname, `../src/ui/css/${name}.css`), "utf-8"))
  .join("\n").replace(/\/\*[\s\S]*?\*\//g, "");

/** What the last rule for exactly this selector gives a property. */
function given(selector: string, property: string): string {
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1]!.trim() === selector);
  const declared = rules.flatMap((m) => [...m[2]!.matchAll(/([\w-]+)\s*:\s*([^;]+)/g)]);
  const values = declared.filter((m) => m[1] === property).map((m) => m[2]!.trim());
  if (!values.length) throw new Error(`${selector} has no ${property}`);
  return values.at(-1)!;
}
const px = (value: string) => parseFloat(value) * 16;
const sizeAndLine = (font: string) => {
  const [, size, line] = /([\d.]+)rem\/([\d.]+)/.exec(font)!;
  return px(size!) * Number(line);
};

const CLAMP = "-webkit-line-clamp";
const frame = 2 * px(given(".nx-card", "padding").split(" ")[0]!) + 2;
const name = Number(given(".nx-card :is(h3, p)", CLAMP)) * sizeAndLine(given(".nx-page h3", "font"));
/** Text under the name takes its line height from the window's own font. */
const line = px(given(".nx-card > p", "font-size")) * Number(/\/([\d.]+)/.exec(given(".nx", "font"))![1]);

describe("a card on Home", () => {
  it("is never taller than about 160 px, with two lines of its name, two of its finish line and a button", () => {
    const text = Number(given(".nx-card :is(h3, p)", CLAMP)) * line, button = px(given(".nx .nx-btn.small", "min-height"));
    const tallest = frame + name + text + button + 2 * px(given(".nx-card", "gap"));
    expect(tallest).toBeGreaterThan(150);
    expect(tallest).toBeLessThanOrEqual(160);
  });

  it("is never taller than about 160 px while it is being built", () => {
    const text = 2 * Number(given(".nx-build > p", CLAMP)) * line, chip = px(given(".nx-chip", "min-height"));
    const tallest = frame + name + chip + parseFloat(given(".nx-bar", "height")) + text + 4 * px(given(".nx-build", "gap"));
    expect(tallest).toBeLessThanOrEqual(160);
  });

  it("cuts what is too long, and lies under its own buttons", () => {
    expect(given(".nx-card :is(h3, p)", "overflow")).toBe("hidden");
    expect(given(".nx-card h3 a::after", "inset")).toBe("0");
    expect(Number(given(".nx-card :is(button, .nx-refused)", "z-index"))).toBeGreaterThan(0);
  });
});
