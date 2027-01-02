import { AppMark } from "@graview/primitives";
import { useEffect, useRef, type FormEvent } from "react";
import { brand } from "../domain/brand.js";
import { Icon } from "./icon.js";
import { Button, Go } from "./kit.js";
import type { Shop } from "./model.js";
import { reply, suggested, type Way } from "./replies.js";
import { session, useSession } from "./session.js";

/*
 * THE GUIDE: one place that explains, beside whatever the person was looking
 * at. Its answers come from the records alone (replies.ts), so it works while
 * no AI does.
 */
const OPENER = "guide-opener";

export function GuideButton() {
  const { guide } = useSession();
  return (
    <button
      type="button" id={OPENER} className={`guide ${guide ? "on" : ""}`} aria-expanded={guide}
      onClick={() => session.set({ guide: !guide })}
    >
      <Icon name="guide" /> Guide
    </button>
  );
}

export const closeGuide = () => {
  session.set({ guide: false });
  document.getElementById(OPENER)?.focus();
};

/** In a narrow window the Guide covers the page, so it steps aside for the page it sends somebody to. */
const Ways = ({ ways }: { ways: Way[] }) => (
  <div className="ways" onClick={() => { if (session.get().narrow) session.set({ guide: false }); }}>
    {ways.map((way, i) => <Go small key={i} to={way.to}>{way.label}</Go>)}
  </div>
);

export function GuidePanel({ shop }: { shop: Shop }) {
  const { log, narrow, typed: text } = useSession(), setText = (typed: string) => session.set({ typed });
  const said = useRef<HTMLDivElement>(null), field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.focus(), []);
  useEffect(() => { if (said.current) said.current.scrollTop = said.current.scrollHeight; }, [log.length]);
  const ask = (question: string) => {
    if (!question.trim()) return;
    const answer = { who: "guide" as const, ...reply(question, shop) };
    session.set((was) => ({ log: [...was.log, { who: "you", text: question.trim() }, answer] }));
    setText("");
    // The question that was pressed goes away with the others.
    field.current?.focus();
  };
  const send = (e: FormEvent) => {
    e.preventDefault();
    ask(text);
  };
  // Covering the page, it is the page.
  const Tag = narrow ? "main" : "aside", Name = narrow ? "h1" : "h2";
  return (
    <Tag className="nx-guide" aria-label="Guide">
      <header>
        <Icon name="guide" /><Name>Guide</Name>
        <button type="button" className="icon" aria-label="Close the Guide" onClick={closeGuide}><Icon name="close" /></button>
      </header>
      <div className="log" ref={said} role="log" aria-label="What was said" tabIndex={0}>
        {log.length ? null : (
          <div className="hello">
            <AppMark brand={brand} />
            <p className="ask">How can I help{shop.project ? ` with ${shop.project.label}` : ""}?</p>
            <p className="nx-dim">I answer from this project's own records, and I say so when I don't know.</p>
            {suggested(shop).map((question) => <button type="button" key={question} onClick={() => ask(question)}>{question}</button>)}
          </div>
        )}
        {log.map((one, i) => (
          <div key={i} className={`said ${one.who}`}>
            <span className="sr">{one.who === "you" ? "You asked:" : "The Guide:"}</span>
            {one.text.split("\n\n").map((line, n) => <p key={n}>{line}</p>)}
            {one.ways?.length ? <Ways ways={one.ways} /> : null}
          </div>
        ))}
      </div>
      <form onSubmit={send}>
        <label className="sr" htmlFor="guide-ask">Ask the Guide</label>
        <input
          id="guide-ask" ref={field} value={text} placeholder="Ask a question" autoComplete="off"
          onChange={(e) => setText(e.target.value)}
        />
        <Button look="primary" type="submit">Send</Button>
      </form>
    </Tag>
  );
}
