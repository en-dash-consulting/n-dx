import { useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { colorOf, type Made } from "../data/asks.js";
import { featureOf, outcomeOf, pricesAfter, type Feature } from "../data/made.js";
import { GOODS, HEADING, money, type Prices } from "../data/shop.js";
import { Icon } from "./kit.js";
import { siteName, type Req, type ShopWords } from "./model.js";
import { behind } from "./sketch.js";

/*
 * THE SHOP ITSELF, SMALL ENOUGH TO TRY. "Try it" has to mean it, so the change
 * that was asked for is really in it: the new price, the notice, the page,
 * beside everything kept before. Where this prototype cannot draw a change it
 * says so over the shop, and never leaves somebody looking for it. It is
 * somebody else's website inside ours, so it keeps its own warm look.
 */
type Page = "home" | "contact" | "cake" | "signup" | "wish" | "own";
const PAGES: Partial<Record<Feature, Page>> = { contact: "contact", signup: "signup", cake: "cake" };

/** Everything in the shop as it is with this change: what was kept, oldest first, and the change itself. */
function shopWith(r: Req, shop: ShopWords) {
  const kept = [...shop.kept].reverse(), all = r.standing === "kept" ? kept : [...kept, r], before = pricesAfter(kept.slice(0, r.standing === "kept" ? kept.indexOf(r) : undefined));
  const has = new Map<Feature, Req>(), made = new Map<Made["of"], { r: Req; m: Made }>(), pages: { r: Req; m: Made & { of: "page" } }[] = [];
  for (const x of all) {
    const f = featureOf(x), { made: m } = outcomeOf(x); if (f) has.set(f, x);
    if (m?.of === "page") pages.push({ r: x, m }); else if (m) made.set(m.of, { r: x, m });
  }
  const now = outcomeOf(r, before), drawn = !!now.made || !!now.feature && now.feature !== "hours" || shop.project.id === "new";
  return { has, made, pages, prices: pricesAfter(all), now, drawn };
}
type With = ReturnType<typeof shopWith>;

export function ShopPreview({ request, shop, onUse }: { request: Req; shop: ShopWords; /** Somebody pressed or typed something in it. Told after the field has changed, never on the way in, or React would put the old value back. */ onUse?: () => void }) {
  const it = shopWith(request, shop), quiet = behind(request), name = shop.project.label;
  const note = quiet ? "Nothing your customers see has changed. The shop should look and work the way it did." : !it.drawn ? `Prototype: “${request.label}” isn't drawn in the shop below. In the real app, this is your own project with the change in it.` : it.now.unseen.length ? `Prototype: your tweak “${it.now.unseen.at(-1)}” isn't drawn below. In the real app you would see it here.` : "";
  return (
    <div className="nx-tried" onClick={onUse} onInput={onUse}>
      {note ? <p className={`nx-note ${quiet ? "" : "proto"}`}>{note}</p> : null}
      {shop.project.id === "new" ? <ListPage name={name} /> : <Shop key={request.id} request={request} it={it} shop={shop} />}
    </div>
  );
}

interface Mail { from: string; text: string }
function Shop({ request, it, shop }: { request: Req; it: With; shop: ShopWords }) {
  const name = shop.project.label, mine = request.standing === "kept" ? "" : request.id, isNew = (r?: Req) => !!r && r.id === mine, own = it.pages.find((p) => p.r.id === request.id);
  const feature = featureOf(request), start: Page = own ? "own" : (feature && PAGES[feature]) || "home";
  const [page, setPage] = useState<Page>(start), [at, setAt] = useState(Math.max(0, own ? it.pages.indexOf(own) : 0)), [dark, setDark] = useState(false), [mail, setMail] = useState<Mail | null>(null), [orders, setOrders] = useState<string[]>([]), [left, setLeft] = useState(0);
  const the = <T extends Made["of"]>(of: T) => it.made.get(of) as { r: Req; m: Made & { of: T } } | undefined;
  const cake = it.has.get("cake"), wish = it.has.get("wish"), sold = it.has.get("sold"), news = it.has.get("news"), look = the("look")?.m, notice = the("notice"), reviews = the("reviews")?.r, reach = cake?.answer ?? "";
  /** It was here before n-dx, unless it is one of the requests, in which case it has to be kept first. */
  const contact = it.has.get("contact"), hasContact = !!contact || !shop.requests.some((r) => featureOf(r) === "contact"), hasHours = it.has.has("hours") || !shop.requests.some((r) => featureOf(r) === "hours");
  const menu: { to: Page; at?: number; label: string; fresh: boolean }[] = [{ to: "home", label: "Products", fresh: false }, ...(cake ? [{ to: "cake" as const, label: "Order a cake", fresh: isNew(cake) }] : []), ...(wish ? [{ to: "wish" as const, label: "Wish list", fresh: isNew(wish) }] : []), ...it.pages.map((p, i) => ({ to: "own" as const, at: i, label: p.m.title, fresh: isNew(p.r) })), ...(hasContact ? [{ to: "contact" as const, label: "Contact", fresh: isNew(contact) }] : []), { to: "signup", label: "Sign up", fresh: false }];
  const address = page === "home" ? "" : page === "own" ? it.pages[at]!.m.title.toLowerCase().replace(/[^a-z0-9]+/g, "-") : page;
  return (
    <>
      <div className={`nx-browser ${mail || orders.length ? "with-mail" : ""}`}>
        <div className="nx-browser-bar"><i /><i /><i /><span>{name}.local/{address}</span></div>
        <div className={`shop ${dark ? "dark" : ""} ${look?.bigger ? "bigger" : ""}`} {...(look?.color ? { style: { "--s-go": dark ? `color-mix(in oklab, ${colorOf(look.color)} 45%, #fff)` : colorOf(look.color), "--s-here": "var(--s-go)" } as CSSProperties } : {})}>
          {notice ? <p className="shop-notice">{notice.m.text.replace(/\.$/, "")}{isNew(notice.r) ? <em>new</em> : null}</p> : null}
          <header>
            {it.has.has("logo") ? <svg className="logo" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="15" fill="var(--s-go)" /><path d="M8 19c0-5 3.500-8 8-8s8 3 8 8c0 2-1.500 3-8 3s-8-1-8-3z M12.500 13.500l1 4 M16 12.500v5 M19.500 13.500l-1 4" fill="none" stroke="var(--s-bg)" strokeWidth="1.700" strokeLinecap="round" strokeLinejoin="round" /></svg> : null}
            <b>{siteName(name)}</b><span className="tag">Bakery</span>
            <nav aria-label="The shop's menu">{menu.map((x) => <button key={x.label} type="button" aria-current={page === x.to && (x.at ?? at) === at ? "page" : undefined} onClick={() => { setPage(x.to); if (x.at !== undefined) setAt(x.at); setMail(null); }}>{x.label}{x.fresh ? <em>new</em> : null}</button>)}</nav>
            {it.has.has("dark") ? <button type="button" className="sun" aria-label={dark ? "Use the light look" : "Use the dark look"} onClick={() => setDark(!dark)}><Icon name="sun" size={17} /></button> : null}
          </header>
          <div className="shop-body">
            {page === "contact" ? <Contact onSent={setMail} noAddress={!!contact?.trouble} /> : page === "cake" ? <Cake onSent={(m) => { if (!/list/i.test(reach)) setMail(m); if (/list|both/i.test(reach)) setOrders((was) => [m.text, ...was]); }} /> : page === "signup" ? <SignUp /> : page === "own" ? <OwnPage title={it.pages[at]!.m.title} site={siteName(name)} />
              : <Products prices={it.prices} fresh={(n) => !!mine && it.now.made?.of === "price" && it.now.made.changes.some(([x]) => x === n)} heading={the("heading")?.m.now ?? HEADING} hours={hasHours} {...(wish ? { wish } : {})} only={page === "wish"} soldOut={sold && !left ? "Seeded rye" : ""} {...(reviews ? { reviews } : {})} />}
          </div>
          {news ? <News /> : null}
        </div>
        {mail ? <aside className="nx-inbox" aria-live="polite"><b><Icon name="needs" size={14} /> Test inbox</b><small>Nothing real was sent.</small><div><span>To</span> owner@{name}.example</div><div><span>From</span> {mail.from}</div><p>{mail.text}</p></aside> : null}
      </div>
      {orders.length ? <aside className="nx-behind" aria-live="polite"><b>Shop admin: cake orders</b><ul>{orders.map((x, i) => <li key={orders.length - i}>{x}</li>)}</ul></aside> : null}
      {isNew(sold) || request.id === sold?.id ? <aside className="nx-behind stock"><b>Shop admin: stock today</b><label htmlFor="rye">Seeded rye left</label><input id="rye" className="nx-field" type="number" min={0} max={99} value={left} onChange={(e) => setLeft(Math.max(0, Number(e.target.value)))} /></aside> : null}
      {it.now.made?.of === "speed" ? <Times name={/phone/.test(it.now.sense?.draft.label ?? "") ? "On a phone" : "To open"} /> : null}
    </>
  );
}
/** How long each page took, before and after. */
const TIMED: [string, number, number][] = [["Products", 6.2, 1.4], ["Checkout", 3.8, 1.2], ["Sign up", 3.5, 0.9]];
const Times = ({ name }: { name: string }) => <section aria-label="Times on a phone" className="nx-behind times"><b>{name}, in seconds</b><table><thead><tr><th scope="col">Page</th><th scope="col">Before</th><th scope="col">Now</th></tr></thead><tbody>{TIMED.map(([p, was, now]) => <tr key={p}><th scope="row">{p}</th><td>{was.toFixed(1)}</td><td><b>{now.toFixed(1)}</b></td></tr>)}</tbody></table></section>;

/** A page somebody asked for, with a first version of the words. */
const OwnPage = ({ title, site }: { title: string; site: string }) => <article className="own"><h2>{title}</h2><p>This is where {site} tells people about {/^[A-Z]{2}/.test(title) ? title : `${title[0]!.toLowerCase()}${title.slice(1)}`}. It is a first version, so change any of it.</p><div>{["Your first picture", "Your second picture"].map((x) => <figure key={x}>{x}</figure>)}</div><p>Have a question? Ask us in the shop, any day we are open.</p></article>;

/** The sign-up box at the bottom of every page. */
function News() {
  const [mail, setMail] = useState(""), [state, setState] = useState<"" | "bad" | "in">("");
  if (state === "in") return <footer className="shop-news" role="status"><b>You're on the list.</b><span>See you Saturday. Every email has a way off it.</span></footer>;
  return <footer className="shop-news"><b>News from the oven</b><form noValidate onSubmit={(e) => { e.preventDefault(); setState(mailbox.test(mail.trim()) ? "in" : "bad"); }}><Field label="Email address" error={state === "bad" ? "That doesn't look like an email address." : ""}><input type="email" value={mail} autoComplete="off" onChange={(e) => { setMail(e.target.value); setState(""); }} /></Field><button>Join</button></form></footer>;
}

/** Something new, on its first day: a page with a list that works. */
function ListPage({ name }: { name: string }) {
  const [items, setItems] = useState<{ text: string; done: boolean }[]>([]), [text, setText] = useState("");
  const add = (e: FormEvent) => { e.preventDefault(); if (!text.trim()) return; setItems([...items, { text: text.trim(), done: false }]); setText(""); };
  return (
    <div className="nx-browser"><div className="nx-browser-bar"><i /><i /><i /><span>{name}.local</span></div>
      <div className="shop plain"><header><b>{siteName(name)}</b></header>
        <div className="shop-body"><form onSubmit={add}><label htmlFor="item">Add to the list</label><div><input id="item" value={text} autoComplete="off" onChange={(e) => setText(e.target.value)} /><button>Add</button></div></form>
          {items.length ? <ul>{items.map((x, i) => <li key={i}><label><input type="checkbox" checked={x.done} onChange={() => setItems(items.map((y, n) => (n === i ? { ...y, done: !y.done } : y)))} /><span>{x.text}</span></label></li>)}</ul> : <p>Nothing here yet. Add the first one.</p>}</div></div></div>
  );
}

function Field({ label, error, children }: { label: string; error?: string | undefined; children: ReactNode }) {
  return <label className={error ? "bad" : ""}><span>{label}</span>{children}{error ? <small role="alert">{error}</small> : null}</label>;
}
const mailbox = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function Contact({ onSent, noAddress }: { onSent: (m: { from: string; text: string }) => void; noAddress: boolean }) {
  const [v, set] = useState({ name: "", mail: "", text: "" });
  const [tried, setTried] = useState(false);
  const [sent, setSent] = useState(false);
  const bad = { name: v.name ? "" : "Please tell us your name.", mail: mailbox.test(v.mail) ? "" : "Please add an email address we can answer.", text: v.text ? "" : "What would you like to ask?" };
  const send = (e: FormEvent) => { e.preventDefault(); setTried(true); if (bad.name || bad.mail || bad.text) return; setSent(true); if (!noAddress) onSent({ from: v.mail, text: v.text }); };
  if (sent) return <div className="thanks"><h2>Thanks, {v.name}.</h2><p>{noAddress ? "The form was sent, but the shop has no address to send it to." : "We'll write back within a day."}</p><button type="button" onClick={() => { setSent(false); setTried(false); set({ name: "", mail: "", text: "" }); }}>Send another</button></div>;
  return (
    <form onSubmit={send} noValidate>
      <h2>Get in touch</h2><p>Questions about an order, or a cake for Saturday? Write to us.</p>
      <div className="two"><Field label="Your name" error={tried ? bad.name : ""}><input value={v.name} onChange={(e) => set({ ...v, name: e.target.value })} /></Field><Field label="Email address" error={tried ? bad.mail : ""}><input value={v.mail} onChange={(e) => set({ ...v, mail: e.target.value })} /></Field></div>
      <Field label="How can we help?" error={tried ? bad.text : ""}><textarea rows={3} value={v.text} onChange={(e) => set({ ...v, text: e.target.value })} /></Field>
      <button>Send message</button>
    </form>
  );
}
function SignUp() {
  const [mail, set] = useState(""); const [tried, setTried] = useState(false);
  const ok = mailbox.test(mail);
  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); setTried(true); }}>
      <h2>Make an account</h2><p>See your past orders and check out faster.</p>
      <Field label="Email address" error={tried && !ok ? "That address is missing something. It should look like name@example.com." : ""}><input value={mail} placeholder="bartholomew.featherstonehaugh@a-very-long-company.example" onChange={(e) => { set(e.target.value); setTried(false); }} /></Field>
      <button>Sign up</button>{tried && ok ? <p className="fine" role="status">Welcome. We sent a link to {mail}.</p> : null}
    </form>
  );
}
const sayDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
const CAKES: [string, string][] = [["Lemon and poppy", "#f2d27a"], ["Dark chocolate", "#7a4a36"], ["Strawberry", "#ef9aa6"]];
function Cake({ onSent }: { onSent: (m: { from: string; text: string }) => void }) {
  const [pick, setPick] = useState(0); const [words, setWords] = useState("Happy birthday"); const [day, setDay] = useState("2026-12-11"); const [tried, setTried] = useState(false); const [done, setDone] = useState(false);
  const early = day < "2026-12-13", sunday = new Date(`${day}T12:00:00Z`).getUTCDay() === 0, soon = early || sunday;
  const send = (e: FormEvent) => { e.preventDefault(); setTried(true); if (soon) return; setDone(true); onSent({ from: "Order page", text: `${CAKES[pick]![0]} cake, “${words}”, pickup ${sayDay(day)}.` }); };
  if (done) return <div className="thanks"><h2>It's in the book.</h2><p>{CAKES[pick]![0]}, ready on {sayDay(day)}.</p><button type="button" onClick={() => { setDone(false); setTried(false); }}>Order another</button></div>;
  return (
    <form onSubmit={send}>
      <h2>Order a birthday cake</h2><p>Baked that morning. We need three days, and we're closed on Sundays.</p>
      <div className="cakes">{CAKES.map(([name, color], i) => <button type="button" key={name} aria-pressed={pick === i} onClick={() => setPick(i)}><Bake kind="cake" color={color} words={pick === i ? words : ""} /><span>{name}</span></button>)}</div>
      <div className="two"><Field label="Words on top"><input value={words} maxLength={18} onChange={(e) => setWords(e.target.value)} /></Field><Field label="Pickup day" error={!tried || !soon ? "" : early ? "Please pick December 14 or later." : "We're closed on Sundays. Please pick another day."}><input type="date" value={day} onChange={(e) => setDay(e.target.value)} /></Field></div>
      <button>Order this cake</button>
    </form>
  );
}
const SAID: [number, string, string][] = [[5, "The best rye in town.", "Maya"], [4, "Gone by noon, so come early.", "Tom"]];
function Products({ prices, fresh, heading, hours, wish, only, soldOut, reviews }: { prices: Prices; fresh: (name: string) => boolean; heading: string; hours: boolean; wish?: Req; only: boolean; soldOut: string; reviews?: Req }) {
  const account = /^yes/i.test(wish?.answer ?? "");
  const [liked, setLiked] = useState<string[]>([]), [inside, setInside] = useState(false), [asked, setAsked] = useState(false), [cart, setCart] = useState<string[]>([]), [reading, setReading] = useState("");
  const shown = GOODS.filter((g) => !only || liked.includes(g.name)), total = cart.reduce((n, x) => n + prices[x]!, 0);
  const like = (name: string) => (account && !inside ? setAsked(true) : setLiked(liked.includes(name) ? liked.filter((x) => x !== name) : [...liked, name]));
  return (
    <><h2>{only ? "Your wish list" : heading}</h2>{only && !shown.length ? <p>Nothing saved yet. Press a heart on Products.</p> : hours && !only ? <p>Open today, 7 am to 3 pm.</p> : null}
      {asked && !inside ? <p className="shop-ask" role="status">Sign in to keep your list on every device. <button type="button" onClick={() => setInside(true)}>Sign in as a test customer</button></p> : null}
      <div className="goods">{shown.map(({ name, kind, color, say }) => <div key={name} className={soldOut === name ? "gone" : ""}>
        {wish ? <button type="button" className="heart" aria-pressed={liked.includes(name)} aria-label={`Save ${name}`} onClick={() => like(name)}>♥</button> : null}
        <Bake kind={kind} color={color} /><b>{name}</b><span>{soldOut === name ? "Sold out today" : money(prices[name]!)}{fresh(name) ? <em>new</em> : null}</span>
        {reviews ? <button type="button" className="stars" aria-expanded={reading === name} aria-label={`Reviews of ${name}`} onClick={() => setReading(reading === name ? "" : name)}>★★★★<i>★</i> <small>2</small></button> : null}
        {soldOut === name ? null : <button type="button" className="buy" aria-label={`Add ${say} to the cart`} onClick={() => setCart([...cart, name])}>Add to cart</button>}</div>)}</div>
      {reading ? <Reviews key={reading} name={reading} bought={/bought/i.test(reviews?.answer ?? "")} /> : null}
      <p className="shop-cart" role="status">{cart.length ? <>In the cart: {cart.length === 1 ? "1 thing" : `${cart.length} things`}, {money(total)}. <button type="button" onClick={() => setCart([])}>Empty it</button></> : "The cart is empty."}</p></>
  );
}
function Reviews({ name, bought }: { name: string; bought: boolean }) {
  const [all, setAll] = useState(SAID), [text, setText] = useState("");
  return (
    <section className="reviews" aria-label={`Reviews of ${name}`}><h3>{name}</h3>
      <ul>{all.map(([n, said, who]) => <li key={said}><span aria-label={`${n} of 5 stars`}>{"★".repeat(n)}</span> {said} <small>{who}</small> <button type="button" onClick={() => setAll(all.filter(([, x]) => x !== said))} title="Only you see this button">Hide</button></li>)}</ul>
      <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) { setAll([...all, [5, text.trim(), "You"]]); setText(""); } }}><Field label={bought ? "You bought this. What did you think?" : "What did you think?"}><input value={text} maxLength={90} autoComplete="off" onChange={(e) => setText(e.target.value)} /></Field><button>Leave a review</button></form></section>
  );
}
function Bake({ kind, color, words }: { kind: "loaf" | "bun" | "cake"; color: string; words?: string }) {
  const deep = `color-mix(in oklab, ${color} 70%, #4a2410)`, pale = `color-mix(in oklab, ${color} 60%, #fff)`;
  return (
    <svg viewBox="0 0 100 70" aria-hidden="true">
      <ellipse cx="50" cy="61" rx="36" ry="5" fill="#000" opacity=".1" />
      {kind === "loaf" ? <><path d="M12 44c0-20 16-28 38-28s38 8 38 28c0 12-8 16-38 16S12 56 12 44z" fill={color} /><path d="M12 47c4 10 14 13 38 13s34-3 38-13c0 11-8 14-38 14s-38-3-38-14z" fill={deep} opacity=".5" />{[30, 46, 62].map((x) => <path key={x} d={`M${x} 24c7 5 9 14 6 24`} stroke={pale} strokeWidth="4.500" strokeLinecap="round" fill="none" />)}</>
        : kind === "bun" ? <><path d="M10 48c6-22 24-32 40-32s34 10 40 32c-8 6-16 4-20-4-6 8-34 8-40 0-4 8-12 10-20 4z" fill={color} />{[[34, 20, 28, 42], [50, 16, 50, 45], [66, 20, 72, 42]].map(([a, b, c, d], i) => <path key={i} d={`M${a} ${b}L${c} ${d}`} stroke={deep} strokeWidth="2.500" opacity=".6" strokeLinecap="round" />)}</>
        : <><path d="M18 30v22c0 6 14 9 32 9s32-3 32-9V30z" fill={deep} /><path d="M18 34c5 8 9 0 14 6s9-2 14 4 9-4 14 1 9-6 14 0 6-6 8-8v-7H18z" fill={pale} /><ellipse cx="50" cy="29" rx="32" ry="9" fill={color} />{words ? <text x="50" y="32" textAnchor="middle" fontSize="7" fontFamily="Georgia, serif" fontStyle="italic" fill="#3b1f10">{words}</text> : <path d="M50 27V12" stroke="#fff" strokeWidth="3" strokeLinecap="round" />}{words ? null : <path d="M50 11c-3-4 0-6 0-8 2 3 3 5 0 8z" fill="#ff9d3b" />}</>}
    </svg>
  );
}
