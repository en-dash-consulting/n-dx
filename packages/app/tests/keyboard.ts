import { act } from "react";
import { named } from "./draw.js";

/* A PERSON WITH A KEYBOARD AND NO MOUSE, for jsdom, which moves no focus on Tab and presses no button on Enter. */

const STOPS = "a[href], button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled)";
type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
const isField = (e: Element): e is Field => e.matches("input, textarea, select");

/** What a screen reader calls a control. */
const nameOf = (e: Element) => (isField(e) ? (e.getAttribute("aria-label") ?? e.labels?.[0]?.textContent ?? "") : named(e));

/** The stops after where the keyboard is, in order, going around the page. */
function stops(): HTMLElement[] {
  const all = [...document.querySelectorAll<HTMLElement>(STOPS)], at = document.activeElement!;
  const after = all.filter((e) => at.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING);
  return at === document.body ? all : [...after, ...all.filter((e) => !after.includes(e))];
}

/** Goes to a control of the page by Tab. */
export async function tabTo(name: string): Promise<HTMLElement> {
  const stop = stops().find((e) => e.closest("main") && nameOf(e) === name);
  if (!stop) throw new Error(`Tab never reaches "${name}": ${stops().filter((e) => e.closest("main")).map(nameOf).join(" | ")}`);
  await act(async () => stop.focus());
  return stop;
}

/** Enter, where the keyboard is: it presses a button, follows a link or sends the form of a one-line field. */
export const enter = () => act(async () => {
  const at = document.activeElement as HTMLElement;
  const goesOn = at.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  if (!goesOn) return;
  if (at instanceof HTMLInputElement) at.form?.requestSubmit();
  else if (at.matches("a, button")) at.click();
});
export async function pressKey(name: string): Promise<void> {
  await tabTo(name);
  await enter();
}

/** Puts words in a field, or picks a choice by its value. */
export async function write(name: string, words: string): Promise<void> {
  const field = await tabTo(name) as Field, proto = Object.getPrototypeOf(field) as Field;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, words);
    field.dispatchEvent(new Event(field.matches("select") ? "change" : "input", { bubbles: true }));
  });
}
