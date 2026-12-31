import { useNavigate } from "@graview/pages";
import { useEffect, useRef } from "react";
import { watch } from "./builder.js";
import { Button, Icon } from "./kit.js";
import { act, count, list, type Ctx, type Req, type ShopWords } from "./model.js";
import { session, useSession } from "./session.js";

/*
 * TAKING SOMETHING OUT, AND PUTTING IT BACK. Undo used to be one silent press,
 * and the next change slid under the pointer to be undone too. Now something
 * you kept asks first, right where you pressed, and everything undone or
 * stopped is said and waits whole. Putting it back builds nothing again.
 */
export const quote = (r: { label: string }) => `“${r.label}”`;
const lost = (r: Req) => r.adds.map((a) => a.label[0]!.toLowerCase() + a.label.slice(1));

/** Undo or stop these, and say so. */
export function takeOut(context: Ctx, rs: Req[]) {
  const ids = rs.filter((r) => act(context.store, ["building", "paused", "queued"].includes(r.standing) ? "stop-build" : "put-back", { id: r.id })).map((r) => r.id);
  session.set({ asking: "", ...(ids.length ? { took: { ids } } : {}) });
}
export function putBack(context: Ctx, rs: Req[]) {
  const ids = rs.filter((r) => act(context.store, "bring-back", { id: r.id })).map((r) => r.id);
  rs.filter((r) => r.outWas === "building").forEach((r) => watch(r.id));
  if (ids.length) session.set({ took: { ids, back: true } });
}
/** Something kept asks first; a result nobody kept yet is only put back to be decided again. */
export const undo = (context: Ctx, r: Req, then?: () => void) => { if (r.standing === "kept") session.set({ asking: r.id }); else { takeOut(context, [r]); then?.(); } };

/** What it was, in a line for a list. */
export const wasOut = (r: Req) => (r.outWas === "building" ? `You stopped it at step ${r.at} of ${r.steps.length}. It can carry on from there.` : r.outWas === "kept" ? "You kept it, then took it out. It can go back exactly as it was." : "It was built, and you undid it. It can go back exactly as it was.");
export const backLabel = (r: Req) => (r.outWas === "building" ? "Carry on" : "Put it back");

/** The question, where Undo was pressed. The safe answer has the keyboard, and a second press on the same spot changes nothing. */
export function Sure({ context, shop, r, then }: { context: Ctx; shop: ShopWords; r: Req; then?: () => void }) {
  const stay = useRef<HTMLSpanElement>(null), does = lost(r), name = shop.project.label, who = r.by || (shop.mate && !r.from && r.reply !== "added") ? `your copy of ${name}` : r.from ? `everybody's ${name}` : name;
  /** Undo itself, so that leaving it in puts the keyboard back where it was. */
  const from = useRef(document.activeElement as HTMLElement | null);
  const leave = () => { session.set({ asking: "" }); requestAnimationFrame(() => { if (from.current?.isConnected) from.current.focus(); }); };
  useEffect(() => { stay.current?.querySelector("button")?.focus(); }, []);
  return (
    <div className="nx-sure" role="group" aria-label={`Take ${quote(r)} out?`} onKeyDown={(e) => { if (e.key === "Escape") leave(); }}>
      <b>Take {quote(r)} out?</b>
      <p>{does.length ? `This comes out of ${who}: ${list(does)}.` : `This puts ${who} back to how it was without it.`} You can put it back later.</p>
      <div><Button small onClick={() => { takeOut(context, [r]); then?.(); }}>Take it out</Button><span ref={stay}><Button small look="primary" onClick={leave}>Leave it in</Button></span></div>
    </div>
  );
}

/** Said once, in the corner, and it stays until it is answered. */
export function Took({ context, shop }: { context: Ctx; shop: ShopWords }) {
  const { took } = useSession(), go = useNavigate(), box = useRef<HTMLElement>(null), key = took ? `${took.ids.join()}${took.back}` : "";
  const rs = (took?.ids ?? []).map((id) => shop.request(id)).filter((r): r is Req => !!r), out = rs.filter((r) => r.standing === "out"), one = rs[0];
  const gone = !!took && (took.back ? rs.some((r) => r.standing === "out") : !rs.some((r) => r.standing === "out" || r.standing === "arrived"));
  /** What was pressed is gone from the page, so the keyboard goes on from here. */
  useEffect(() => { if (!key) return; const t = setTimeout(() => { if (!document.activeElement?.closest("input, textarea")) box.current?.focus(); }, 90); return () => clearTimeout(t); }, [key]);
  useEffect(() => { if (gone) session.set({ took: null }); }, [gone]);
  useEffect(() => {
    if (!out.length) return;
    const back = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "z" && !(e.target as HTMLElement).closest?.("input, textarea, [contenteditable]")) { e.preventDefault(); putBack(context, out); } };
    window.addEventListener("keydown", back); return () => window.removeEventListener("keydown", back);
  });
  if (!took || !one || gone) return null;
  const name = shop.project.label, many = rs.length > 1, stopped = one.outWas === "building", from = one.standing === "arrived", does = lost(one);
  const said = took.back ? { title: many ? `${count(rs.length, "build")} carried on` : one.standing === "building" || one.standing === "queued" ? `${quote(one)} carried on` : `${quote(one)} is back`, body: many || one.standing !== "kept" ? "It is exactly as you left it." : `${name} is exactly as it was before you took it out.` }
    : many ? { title: `${count(rs.length, "build")} stopped`, body: `${name} is as it was before they started. What they built so far is set aside.` }
    : from ? { title: `${quote(one)} came out`, body: `It is as ${one.from} sent it, and waits for you to decide.` }
    : stopped ? { title: `${quote(one)} was stopped`, body: `${name} is as it was before it started. It got to step ${one.at} of ${one.steps.length}, and that is set aside.` }
    : one.outWas === "kept" ? { title: `${quote(one)} was taken out`, body: `${does.length ? `${name} no longer does this: ${list(does)}.` : `${name} is as it was without it.`} It is set aside, not thrown away.` }
    : { title: `${quote(one)} was undone`, body: `${name} is as it was before it was built. The result is set aside, not thrown away.` };
  return (
    <article ref={box} tabIndex={-1} className={took.back ? "go" : "took"}>
      <span className="mark"><Icon name={took.back ? "check" : "undo"} size={16} /></span>
      <div><b>{said.title}</b><p>{said.body}</p>
        <div className="nx-actions">{took.back ? null : from ? <Button small look="primary" onClick={() => { session.set({ took: null }); go(`/result/${one.id}`); }}>Look at it</Button> : <Button small look="primary" disabled={stopped && !!shop.stopped} onClick={() => putBack(context, out)}>{stopped ? "Carry on" : "Put it back"}</Button>}<Button small look="quiet" onClick={() => session.set({ took: null })}>{took.back || from || stopped || many ? "OK" : "Leave it out"}</Button></div></div>
    </article>
  );
}
