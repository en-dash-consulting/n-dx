import { createContext, useContext, type ReactNode } from "react";
import { BEHIND, SKETCHES, sketchFor, type Sketched } from "../data/sketches.js";
import type { SketchKind } from "../domain/schema.js";
import { Icon } from "./kit.js";

/*
 * A SKETCH OF SOMETHING THAT DOES NOT EXIST YET. Gray pencil is there today,
 * color is new, and a dashed edge means it is not agreed yet. Small, every
 * word is a line; large, the words are written out. The wobble is one filter,
 * so nobody takes it for a finished design.
 */
type Shape = { id?: string; label: string; sketch?: SketchKind; sketchSays?: string[] };
export const sketchOf = (r: Shape): Sketched | undefined => (r.sketch ? { sketch: r.sketch, sketchSays: r.sketchSays ?? [] } : SKETCHES[r.id ?? ""] ?? sketchFor(r.label));
export const behind = (r: Shape) => { const s = sketchOf(r); return !!s && BEHIND.includes(s.sketch); };

const Large = createContext(false);
/** What the project calls itself, on the drawings of its pages. */
export const SiteName = createContext("My Shop");
const Called = (p: { x: number; y: number }) => <T {...p} say={useContext(SiteName)} size={10} bold />;
const o = { className: "o" }, n = { className: "n", pathLength: 1 }, solid = { className: "n solid" };
const fresh = (said: string | undefined) => !!said?.startsWith("+"), words = (said: string | undefined) => (said ?? "").replace(/^\+/, "");
/** What a line of the drawing is made of: new when its word is. */
const as = (said: string | undefined) => (fresh(said) ? n : o);

/** A word: written out when the sketch is large, a line about as long when it is small. */
function T({ x, y, say, size = 9, at = "start", on, bold }: { x: number; y: number; say: string | undefined; size?: number; at?: "start" | "middle" | "end"; on?: boolean; bold?: boolean }) {
  const text = words(say), large = useContext(Large), look = `${fresh(say) ? "new" : ""} ${on ? "on" : ""} ${bold ? "bold" : ""}`;
  if (!text) return null;
  if (large) return <text x={x} y={y} fontSize={size} textAnchor={at} className={look}>{text}</text>;
  const w = Math.min(150, text.length * size * 0.5), h = size * 0.6;
  return <rect className={`bar ${look}`} x={at === "middle" ? x - w / 2 : at === "end" ? x - w : x} y={y - h - 0.6} width={w} height={h} rx={h / 2} />;
}
const Pencil = ({ children }: { children: ReactNode }) => <g className="pencil">{children}</g>;
/** The shop's own page, as it is today. */
const Site = ({ children }: { children?: ReactNode }) => <><Pencil><rect {...o} x="6" y="6" width="228" height="138" rx="8" /><path {...o} d="M6 22h228M14 14h.1M21 14h.1M28 14h.1" />{children}</Pencil><Called x={16} y={37} /></>;
const LOAF = "c0-10 7-14 16-14s16 4 16 14c0 6-4 7-16 7s-16-1-16-7z";
const Good = ({ x, y, look = o }: { x: number; y: number; look?: typeof o }) => <><rect {...o} x={x} y={y} width="46" height="40" rx="6" /><path {...look} d={`M${x + 7} ${y + 24}${LOAF}`} /></>;
const cut = (said: string | undefined, most: number) => (words(said).length > most ? `${fresh(said) ? "+" : ""}${words(said).slice(0, most - 1).trimEnd()}…` : said);
/** A few words over as many short lines as they need. */
function Lines({ x, say, bold }: { x: number; say: string | undefined; bold?: boolean }) {
  const lines: string[] = [];
  for (const w of words(say).split(" ")) if (lines.length && `${lines.at(-1)} ${w}`.length <= 17) lines[lines.length - 1] += ` ${w}`; else lines.push(w);
  return <>{lines.slice(0, 5).map((l, i) => <T key={i} x={x} y={84 + (i - (Math.min(lines.length, 5) - 1) / 2) * 13} say={`${fresh(say) ? "+" : ""}${l}`} size={9.500} at="middle" {...(bold ? { bold } : {})} />)}</>;
}
const Find = "M0 0a14 14 0 1028 0 14 14 0 10-28 0M24 10l12 12";

const DRAWN: Record<SketchKind, (says: string[]) => ReactNode> = {
  form: ([title, button, note, ...fields]) => {
    const top = fields.length > 1 ? 62 : 66, foot = top + fields.length * 23 + (words(note) ? 17 : 2);
    return <><Site>{/account|sign|log ?in|password/i.test(words(title)) ? <><circle {...as(title)} cx="46" cy="75" r="13" /><path {...as(title)} d="M22 119c0-15 10-24 24-24s24 9 24 24z" /></> : <path {...as(title)} d="M20 68h52v38H20zM20 70l26 20 26-20" />}
      {fields.map((f, i) => <rect key={f} {...as(f)} x="86" y={top + i * 23} width="136" height="18" rx="5" />)}<rect {...(fresh(button) ? solid : o)} x="86" y={foot} width="78" height="17" rx="8.500" />{words(note) ? <path {...n} d={`M90 ${top + 25}l6 6M96 ${top + 25}l-6 6`} /> : null}</Site>
      <T x={86} y={top - 7} say={title} size={11} bold />{fields.map((f, i) => <T key={f} x={93} y={top + 12 + i * 23} say={f} size={7.500} />)}<T x={125} y={foot + 11.5} say={button} size={8} at="middle" on={fresh(button)} bold /><T x={101} y={top + 31} say={note} size={8} /></>;
  },
  checkout: ([line, price, extra, amount, button]) => <><Site><rect {...n} x="17" y="66" width="56" height="38" rx="5" />{/gift|code|coupon/i.test(words(extra)) ? <path {...n} d="M17 88h56M34 66v38M34 88c-9-1-12-12-6-14s7 8 6 14c-1-6 0-16 6-14s3 13-6 14z" /> : words(amount) === "?" ? null : <><rect {...solid} x="17" y="74" width="56" height="8" /><path {...n} d="M24 95h16" /></>}
      <path {...o} d="M86 82h136" /><rect {...as(extra)} x="86" y="88" width="136" height="22" rx="6" /><rect {...(fresh(button) ? solid : o)} x="86" y="117" width="136" height="18" rx="9" /></Site>
    {words(amount) === "?" ? <text className="new bold ask" x="45" y="94" fontSize="25" textAnchor="middle">?</text> : null}
    <T x={86} y={58} say="Your order" size={11} bold /><T x={86} y={75} say={line} /><T x={222} y={75} say={price} at="end" /><T x={93} y={102} say={extra} size={8} /><T x={215} y={102} say={words(amount) === "?" ? "" : amount} size={8} at="end" bold /><T x={154} y={129.500} say={button} at="middle" on={fresh(button)} bold /></>,
  themes: () => {
    const half = (dark: boolean) => <g className={dark ? "night" : "day"} {...(dark ? { clipPath: "polygon(58% 0, 100% 0, 100% 100%, 42% 100%)", style: { clipPath: "polygon(58% 0, 100% 0, 100% 100%, 42% 100%)" } } : {})}><rect className="page" x="6" y="6" width="228" height="138" rx="8" /><g className="pencil"><path {...o} d="M6 22h228M14 14h.1M21 14h.1M28 14h.1" />{[20, 72, 124, 176].map((x) => <g key={x}><Good x={x} y={58} /><path {...o} d={`M${x} 109h34M${x} 118h20`} /></g>)}</g><Called x={16} y={40} /></g>;
    return <>{half(false)}{half(true)}<g className="pencil"><rect {...solid} x="192" y="29" width="30" height="15" rx="7.500" /></g><circle className="knob" cx="214" cy="36.500" r="5" /></>;
  },
  footer: ([title, hint, button]) => <><Site>{[20, 72, 124, 176].map((x) => <Good key={x} x={x} y={46} />)}<path {...n} d="M7 97h226v39a8 8 0 01-8 8H15a8 8 0 01-8-8z" /><rect {...n} x="16" y="117" width="126" height="18" rx="5" /><rect {...solid} x="150" y="117" width="54" height="18" rx="9" /></Site><T x={16} y={111} say={title} size={10} bold /><T x={23} y={129} say={hint} size={8} /><T x={177} y={129} say={button} size={8.500} at="middle" on bold /></>,
  email: ([to, title, a, an, b, bn]) => <><Pencil><rect {...n} x="20" y="10" width="200" height="130" rx="9" /><path {...n} d="M20 46h200M30 21h18v13H30zM30 22l9 7 9-7" />{[18, 27, 14, 31, 40, 46, 24].map((h, i) => <rect key={i} {...(i === 5 ? solid : n)} x={34 + i * 25.500} y={132 - h} width="16" height={h} rx="2" />)}</Pencil><T x={58} y={25} say={to} size={7.500} /><T x={58} y={38} say={title} size={10} bold /><T x={34} y={66} say={a} size={15} bold /><T x={56} y={66} say={an} size={8} /><T x={112} y={66} say={b} size={15} bold /><T x={165} y={66} say={bn} size={8} /></>,
  sheet: ([name, ...cols]) => <><Pencil><rect {...n} x="20" y="28" width="200" height="110" rx="5" /><rect {...solid} x="20" y="28" width="200" height="19" rx="5" /><path {...n} d={`${cols.slice(1).map((_, i) => `M${20 + (200 / cols.length) * (i + 1)} 28v110`).join("")}${[65, 83, 101, 119].map((y) => `M20 ${y}h200`).join("")}`} />{[0, 1, 2, 3, 4].map((r) => <path key={r} {...o} d={cols.map((_, i) => `M${28 + (200 / cols.length) * i} ${56.500 + r * 18}h${[14, 24, 30, 18][(i + r * (i === 2 ? 1 : 0)) % 4]}`).join("")} />)}</Pencil><T x={20} y={21} say={name} size={10} bold />{cols.map((c, i) => <T key={c} x={27 + (200 / cols.length) * i} y={41} say={c} size={8.500} on bold />)}</>,
  stamps: ([title, note]) => <><Pencil><rect {...n} x="26" y="18" width="188" height="114" rx="12" />{Array.from({ length: 10 }, (_, i) => { const x = 50 + (i % 5) * 35, y = 59 + Math.floor(i / 5) * 33; return <g key={i}><circle {...(i < 6 ? solid : n)} cx={x} cy={y} r="12.500" />{i === 9 ? <path {...n} d={`M${x} ${y - 7}l2 4.500 5 .5-3.700 3.300 1.100 4.900-4.400-2.600-4.400 2.600 1.100-4.900-3.700-3.300 5-.5z`} /> : null}</g>; })}</Pencil>{Array.from({ length: 6 }, (_, i) => <path key={i} className="tick" d={`M${45 + (i % 5) * 35} ${59 + Math.floor(i / 5) * 33}l3.500 3.500 6.500-7`} />)}<T x={38} y={37} say={title} size={11} bold /><T x={38} y={122} say={note} size={8} /></>,
  untangle: ([a, b]) => <><Pencil><rect {...o} x="16" y="48" width="74" height="54" rx="8" /><rect {...o} x="150" y="48" width="74" height="54" rx="8" /><path {...n} d="M94 62c14-14 36-14 50 0M144 62l-1-9M144 62l-9 0" /><path className="o gone" d="M146 90c-14 14-36 14-50 0" /><path {...n} d="M114 94l12 13M126 94l-12 13" /></Pencil><T x={53} y={78} say={a} size={10} at="middle" bold /><T x={187} y={78} say={b} size={10} at="middle" bold /><T x={120} y={41} say="+uses" size={8} at="middle" /><T x={120} y={124} say="+no longer needs it back" size={8} at="middle" /></>,
  split: ([from, ...to]) => <><Pencil><rect {...o} x="16" y="38" width="76" height="76" rx="8" /><path {...o} d="M28 66h30M28 76h46M28 86h20M28 96h38" />{to.map((x, i) => <g key={x}><rect {...n} x="152" y={14 + i * 43} width="74" height="34" rx="8" /><path {...n} d={`M98 ${76 + (i - 1) * 8}C122 ${76 + (i - 1) * 8} 124 ${31 + i * 43} 146 ${31 + i * 43}`} /></g>)}</Pencil><T x={54} y={56} say={from} size={9} at="middle" bold />{to.map((x, i) => <T key={x} x={189} y={34 + i * 43} say={x} size={9} at="middle" bold />)}</>,
  tests: ([what, ...list]) => <><Pencil><rect {...o} x="14" y="28" width="80" height="94" rx="8" /><g transform="translate(34 62)"><path {...o} d={Find} /></g>{list.map((x, i) => <g key={x}><circle {...solid} cx="118" cy={44 + i * 31} r="9" /></g>)}</Pencil>{list.map((x, i) => <path key={x} className="tick" d={`M113.500 ${44 + i * 31}l3.200 3.200 5.800-6.400`} />)}<T x={54} y={110} say={what} size={9} at="middle" bold />{list.map((x, i) => <T key={x} x={134} y={47 + i * 31} say={x} size={8.500} />)}</>,
  marks: ([mark, ...names]) => <><Site>{[20, 72, 124, 176].map((x, i) => <Good key={x} x={x} y={52} {...(words(mark) !== "♥" && i === 2 ? { look: { className: "o gone" } } : {})} />)}{words(mark) === "♥" ? [20, 72, 124, 176].map((x, i) => <path key={x} {...(i === 1 ? solid : n)} d={`M${x + 38} ${66}l-6-6a3.700 3.700 0 015.200-5.200l.8.8.8-.8a3.700 3.700 0 015.200 5.200z`} />) : <rect {...solid} x="112" y="62" width="70" height="16" rx="4" />}</Site>{names.slice(0, 4).map((x, i) => <T key={x} x={43 + i * 52} y={106} say={x} size={8} at="middle" />)}{names[4] ? <><Pencil><rect {...n} x="50" y="116" width="140" height="18" rx="6" /></Pencil><T x={120} y={128} say={names[4]} size={8} at="middle" bold /></> : null}{words(mark) === "♥" ? null : <T x={147} y={73} say={mark} size={8} at="middle" on bold />}</>,
  choices: ([title, hint, button, ...picks]) => <><Site>{picks.map((x, i) => <g key={x}><rect {...n} x={26 + i * 65} y="58" width="58" height="46" rx="7" /><path {...(i ? n : solid)} d={`M${39 + i * 65} 74v10c0 3 7 5 16 5s16-2 16-5V74c0-3-7-5-16-5s-16 2-16 5zM${55 + i * 65} 69v-6`} /></g>)}<rect {...n} x="26" y="113" width="92" height="19" rx="5" /><rect {...solid} x="128" y="113" width="86" height="19" rx="9.500" /></Site><T x={26} y={52} say={title} size={10} bold />{picks.map((x, i) => <T key={x} x={55 + i * 65} y={100} say={x} size={7} at="middle" />)}<T x={33} y={125.500} say={hint} size={8} /><T x={171} y={125.500} say={button} size={8.500} at="middle" on bold /></>,
  list: ([title, hint, button, ...lines]) => <><Pencil><rect {...n} x="6" y="6" width="228" height="138" rx="8" /><path {...n} d="M6 22h228M14 14h.1M21 14h.1M28 14h.1" /><rect {...n} x="24" y="50" width="138" height="19" rx="6" /><rect {...solid} x="170" y="50" width="46" height="19" rx="9" />{lines.map((x, i) => <rect key={x} {...(i ? n : solid)} x="25" y={81 + i * 19} width="11" height="11" rx="3" />)}</Pencil>
    <T x={24} y={42} say={title} size={11} bold /><T x={32} y={63} say={hint} size={8} /><T x={193} y={63} say={button} size={8.500} at="middle" on bold />{lines.map((x, i) => <T key={x} x={44} y={90 + i * 19} say={x} size={8.500} />)}</>,
  price: ([name, was, now, rest]) => <><Pencil><rect {...o} x="20" y="18" width="98" height="114" rx="10" /><path {...o} transform="translate(33 74) scale(2.2)" d={`M0 0${LOAF}`} /><path {...n} d="M124 75h16M134 69l6 6-6 6" /><rect {...n} x="148" y="44" width="74" height="62" rx="10" /></Pencil>
    <T x={69} y={105} say={name} size={9} at="middle" bold /><T x={69} y={121} say={was} size={9} at="middle" /><path {...o} strokeWidth="1.200" d="M51 118h36" /><T x={185} y={82} say={now} size={18} at="middle" bold /><T x={185} y={122} say={rest} size={8} at="middle" /></>,
  notice: ([text]) => <><Pencil><rect {...o} x="6" y="6" width="228" height="138" rx="8" /><path {...o} d="M6 22h228M14 14h.1M21 14h.1M28 14h.1" />{[20, 72, 124, 176].map((x) => <Good key={x} x={x} y={92} />)}<rect {...solid} x="7" y="23" width="226" height="24" rx="2" /></Pencil><T x={120} y={38} say={cut(text, 46)} size={8.500} at="middle" on bold /><Called x={20} y={70} /></>,
  stars: ([...names]) => <><Site>{[20, 72, 124, 176].map((x) => <Good key={x} x={x} y={46} />)}{[20, 72, 124, 176].flatMap((x, k) => [0, 1, 2, 3].map((i) => <path key={`${x}${i}`} {...(i < 3 || k % 2 === 0 ? solid : n)} d={`M${x + 6 + i * 11.500} ${98}l1.500 3.100 3.400.5-2.500 2.400.6 3.400-3-1.600-3 1.600.6-3.400-2.500-2.400 3.400-.5z`} />))}</Site>{names.slice(0, 4).map((x, i) => <T key={x} x={43 + i * 52} y={94} say={x} size={7.500} at="middle" />)}<T x={20} y={130} say={names[4]} size={9} bold /></>,
  speed: ([after]) => <><Pencil><rect {...o} x="22" y="16" width="62" height="118" rx="11" /><path {...o} d="M46 23h14M31 38h30" /><Good x={30} y={46} /><Good x={30} y={91} /><rect {...o} x="104" y="50" width="118" height="17" rx="8" /><rect {...solid} x="104" y="96" width="44" height="17" rx="8" /></Pencil><T x={104} y={43} say="Today" size={9} /><T x={163} y={62} say="Timed first" size={8.500} at="middle" /><T x={104} y={89} say={after} size={9} bold /></>,
  page: ([title]) => <><Site><path {...o} d="M146 34h24M176 34h20" /><rect {...solid} x="202" y="27" width="24" height="13" rx="6" /><rect {...n} x="146" y="60" width="78" height="60" rx="7" /><path {...n} d="M152 114l20-26 14 16 9-9 22 19M205 74a5 5 0 1010 0 5 5 0 10-10 0" /><path {...n} d="M20 82h104M20 94h112M20 106h84" /></Site><T x={20} y={68} say={cut(title, 20)} size={12} bold /></>,
  swap: ([was, now]) => <><Pencil><rect {...o} {...(was ? {} : { className: "o gone" })} x="12" y="36" width="96" height="90" rx="10" /><path {...n} d="M112 81h15M121 75l6 6-6 6" /><rect {...n} x="132" y="36" width="96" height="90" rx="10" /></Pencil><T x={60} y={27} say="Today" size={9} at="middle" /><T x={180} y={27} say="+After" size={9} at="middle" bold /><Lines x={60} say={was || "Not there"} /><Lines x={180} say={now} bold /></>,
  hours: ([title, ...days]) => <><Pencil><path {...o} d="M120 8L66 34M120 8l54 26" /><circle {...o} cx="120" cy="8" r="3" /><rect {...n} x="36" y="34" width="168" height="106" rx="10" /><path {...n} d="M36 64h168" /></Pencil><T x={120} y={54} say={title} size={12} at="middle" bold />{days.map((d, i) => { const [day, time] = words(d).split(" · "), y = 82 + i * 21; return <g key={d}><T x={50} y={y} say={`+${day}`} /><T x={190} y={y} say={`+${time}`} at="end" bold /></g>; })}</>,
};

export function Sketch({ r, large, open }: { r: Shape; large?: boolean; /** Not agreed yet, so the edge is dashed. */ open?: boolean }) {
  const s = sketchOf(r);
  if (!s) return <span className={`nx-sketch none ${large ? "large" : ""}`} {...(large ? {} : { "aria-hidden": true })}><Icon name="ideas" size={large ? 22 : 16} />{large ? <span>Nothing to picture yet. It is drawn once there is enough to go on.</span> : null}</span>;
  const said = s.sketchSays.filter((x) => words(x) && x !== "?").map(words);
  return (
    <Large.Provider value={!!large}>
      <svg className={`nx-sketch ${large ? "large" : ""} ${open ? "open" : ""}`} viewBox="0 0 240 150" {...(large ? { role: "img", "aria-label": `Sketch of ${r.label}: ${said.join(", ")}` } : { "aria-hidden": true })}>{DRAWN[s.sketch](s.sketchSays)}</svg>
    </Large.Provider>
  );
}
/** The hand that drew them: one filter for the whole window. */
export const SketchHand = () => <svg className="nx-hand" width="0" height="0" aria-hidden="true"><filter id="pencil" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency=".035" numOctaves="2" seed="7" /><feDisplacementMap in="SourceGraphic" scale="3" xChannelSelector="R" yChannelSelector="G" /></filter></svg>;
export const SketchKey = () => <p className="nx-key"><span><i />There today</span><span><i className="new" />New</span><span>Sketches are a rough idea, drawn from your words.</span></p>;
