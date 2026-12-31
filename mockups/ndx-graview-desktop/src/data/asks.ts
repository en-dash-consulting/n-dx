import { GOODS, HEADING, money, PRICES, type Good, type Prices } from "./shop.js";
import type { SketchKind } from "../domain/schema.js";
import type { Checking, Draft } from "./words.js";

/*
 * THE EVERYDAY THINGS PEOPLE ASK FOR: a price, the days they are closed, a
 * page that is slow, something that broke. What comes back says what will be
 * different, never the same words again. When one fact is missing it asks for
 * that one. A model does this in the real app; a short list of kinds does it
 * here, so it reads the same twice.
 */

/** What a change makes different in the shop itself, so the result can show it. */
export type Made =
  | { of: "price"; changes: [name: string, was: number, now: number][] }
  | { of: "notice"; text: string }
  | { of: "reviews" } | { of: "speed" }
  | { of: "heading"; now: string }
  | { of: "page"; title: string; about: string }
  | { of: "look"; color?: string; bigger?: boolean };
export interface Sense { draft: Draft; check: Checking; made?: Made; /** Only what somebody said, in their words, so only they can say it is right. */ own?: boolean }
/** The one thing to know before anything can be planned. */
export interface Missing { question: string; why: string; hint: string; picks: string[]; /** What is known so far, with a question mark where the answer goes. */ sketch?: SketchKind; sketchSays?: string[] }

/** What was said first, and what was added when it was asked for. */
export const AND = " — ";
export const saidOf = (said: string): [string, string] => { const [first = "", ...rest] = said.split(AND); return [first, rest.join(AND)]; };

/** Said back to the person who said it. */
const back = (s: string) => s.replace(/\b(?:me|us)\b/gi, "you").replace(/\b(?:my|our)\b/gi, "your").replace(/\b(?:i|we)\b(?! press)/gi, "you");
/** The same words in the middle of a sentence. */
const inside = (s: string) => (/^(?:I\b|[A-Z]{2}|“)/.test(s) ? s : `${s[0]!.toLowerCase()}${s.slice(1)}`);
const cap = (s: string) => (s[0]?.toUpperCase() ?? "") + s.slice(1);
export const sentence = (said: string) => { const t = said.trim(); return t && `${cap(t)}${/[.!?]$/.test(t) ? "" : "."}`; };
const bare = (s: string) => s.trim().replace(/[.!?]+$/, "");
/** The asking around a request, which is not part of it. */
const PLEASE = /^(?:(?:hi|hey|hello|please|so|ok(?:ay)?)[, ]+)*(?:(?:can|could|would|will) (?:you|we)(?: please)? |(?:i|we)(?:'d| would) like (?:you )?to |(?:i|we) (?:want|need) (?:you )?to |(?:can|could) you make it so (?:that )?|please )/i;
const core = (said: string) => bare(said).replace(PLEASE, "").replace(/,? (?:please|thanks|thank you)$/i, "");
/** A name for it, cut between words. */
export const named = (said: string, most = 52) => { const t = cap(core(said).replace(/^be able to /i, "")); if (t.length <= most) return t; return `${t.slice(0, most).replace(/\s+\S*$/, "").replace(/[,;:]$/, "")}…`; };

/** What would be true once it is done, worked out from an order to do it. Undefined when the words don't say. */
export function outcome(said: string): string | undefined {
  const s = core(said), at = (re: RegExp) => re.exec(s)?.slice(1).map((x) => x ?? "");
  let m: string[] | undefined;
  if ((m = at(/^(?:be able to |let me |let us )(.{4,})$/i))) return sentence(`you can ${back(m[0]!)}`);
  if ((m = at(/^(when(?:ever)?|if|after|before) (.{4,}?), (?:please )?(text|email|send|tell|show|remind|print|call|add|hide|save|take|give|ask|let) (.{3,})$/i))) return sentence(`${m[0]!.toLowerCase()} ${back(m[1]!)}, it ${m[2]!.toLowerCase()}s ${back(m[3]!)}`);
  if ((m = at(/^sell (.{3,})$/i))) return sentence(`customers can buy ${m[0]}`);
  if ((m = at(/^(?:export|download|print|save) (.{3,}?)(?: for (.{3,}))?$/i))) return sentence(`${m[1] ? back(m[1]) : "you"} can ${s.split(" ")[0]!.toLowerCase()} ${back(m[0]!)}`);
  if ((m = at(/^(?:mark|label|highlight) (.{4,})$/i))) return sentence(`the page ${s.split(" ")[0]!.toLowerCase()}s ${m[0]}`);
  if ((m = at(/^(?:let|allow|help|(?:i|we) (?:want|need|would like|'d like)|can|could) (?:the |my |our )?(customers?|people|visitors?|shoppers?|users?|everyone|anyone|someone|the owner|me|us)(?: to)? (?:be able to )?(.{4,})$/i))) return sentence(`${{ me: "you", us: "you" }[m[0]!.toLowerCase()] ?? m[0]} can ${m[1]!.replace(/\bmy\b/g, "your")}`);
  if ((m = at(/^(?:show|display|list) (.{4,})$/i))) return sentence(`the page shows ${back(m[0]!)}`);
  if ((m = at(/^(?:add|create|include|give (?:it|us|the (?:site|shop))|(?:i|we) (?:want|need)) ((?:an? |some |the |more |our |my )?.{3,}?) (to|on|in|at|under|next to) (the .+|every .+|each .+)$/i))) return sentence(`${m[0]!.replace(/^(?:my|our) /i, "your ")} ${/^(?:some|more)\b|[^s]s$/i.test(m[0]!) ? "are" : "is"} ${m[1] === "to" ? "on" : m[1]} ${m[2]}`);
  if ((m = at(/^(?:add|create|include) (.{3,})$/i))) return sentence(`the site has ${back(m[0]!)}`);
  if ((m = at(/^(?:remove|hide|delete|get rid of|take (?:off|out|away|down)) (.{3,})$/i))) return sentence(`${m[0]} ${/[^s]s$/i.test(m[0]!.split(" from ")[0]!) ? "are" : "is"} gone`);
  if ((m = at(/^(?:move|put) (.{3,}?) (to|on|in|at|above|below|under|next to) (.{3,})$/i))) return sentence(`${m[0]} ${/[^s]s$/i.test(m[0]!) ? "are" : "is"} ${m[1] === "to" ? "at" : m[1]} ${m[2]}`);
  if ((m = at(/^make (.{3,}?) ((?:much |a bit |a little )?(?:bigger|smaller|larger|wider|shorter|longer|brighter|darker|lighter|bolder|simpler|clearer|clickable|sticky|required|optional|private|public))$/i))) return sentence(`${m[0]} ${/[^s]s$/i.test(m[0]!) ? "are" : "is"} ${m[1]}`);
  if ((m = at(/^(?:send|email|text|remind|tell|notify) (.{4,})$/i))) return sentence(`${/^(?:send)/i.test(s) ? "it sends" : /^(?:email)/i.test(s) ? "it emails" : /^text/i.test(s) ? "it texts" : /^remind/i.test(s) ? "it reminds" : "it tells"} ${back(m[0]!)}`);
  return undefined;
}

/* ------------------------------------------------------------- a price */

const down = /cheaper|\bless\b|lower|reduce|drop|\bcut\b|\bdown\b|\boff\b/;
const asksPrice = (s: string) => !/gift|discount|coupon|\bcodes?\b|deliver|shipping|loyal|sort|filter/.test(s) && (/\bpric(?:es?|ing)\b|\bcosts?\b|\bcharge\b|cheaper|expensive|\$ ?\d|\bcents\b|\bdollars?\b/.test(s) || goodsIn(s).length > 0 && /\b(?:up|down|to|at) \$?\d/.test(s)) && !/bigger|smaller|larger|\bfont|\bcolou?r|\bbold\b/.test(s) && /\b(?:put|raise|lower|change|increase|decrease|reduce|drop|cut|set|make|update|up|charge|should|cost|is|be)\b|\$/.test(s);
const goodsIn = (s: string): Good[] => GOODS.filter((g) => g.is.test(s));
const amountIn = (s: string) => { const all = [...s.matchAll(/\$ ?(\d+(?:\.\d{1,2})?)|(?:\b(?:to|at|be|cost|costs|is)\s+)(\d+(?:\.\d{1,2})?)\b(?! ?(?:%|percent|cents))|(\d+(?:\.\d{1,2})?) dollars?|(?:^|[ ,])(\d+(?:\.\d{1,2})?)$/g)].at(-1), n = all?.slice(1).find(Boolean); return n === undefined ? undefined : Number(n); };
function pricesIn(said: string, prices: Prices): [string, number, number][] | undefined {
  const s = said.toLowerCase(); if (!asksPrice(s)) return undefined;
  const goods = goodsIn(s), those = goods.length ? goods : /\bprices\b|everything|\ball\b/.test(s) ? GOODS : [], sign = down.test(s) ? -1 : 1;
  const pct = /(\d+(?:\.\d+)?) ?(?:%|percent)/.exec(s), cents = /(\d+) ?(?:cents|c)\b/.exec(s), by = /by \$?(\d+(?:\.\d{1,2})?)\b|\$(\d+(?:\.\d{1,2})?) (?:more|less|cheaper|off)/.exec(s), to = amountIn(s);
  const next = (was: number) => pct ? was * (1 + (sign * Number(pct[1])) / 100) : cents ? was + (sign * Number(cents[1])) / 100 : by ? was + sign * Number(by[1] ?? by[2]) : goods.length ? to : undefined;
  const all = those.flatMap((g): [string, number, number][] => { const was = prices[g.name] ?? g.price, now = next(was); return now === undefined || now <= 0 || Math.abs(now - was) < 0.005 ? [] : [[g.name, was, Math.round(now * 100) / 100]]; });
  return all.length ? all : undefined;
}
function price(changes: [string, number, number][]): Sense {
  const [[name, was, now] = ["", 0, 0]] = changes, many = changes.length > 1, each = changes.map(([n, , x]) => `${n} is ${money(x)}`);
  return {
    made: { of: "price", changes },
    draft: {
      label: many ? "New prices" : `New price for the ${GOODS.find((g) => g.name === name)?.say ?? name.toLowerCase()}`, adds: "", part: "shop",
      plain: many ? `I'll change ${changes.length} prices, everywhere they show: ${changes.map(([n, a, b]) => `${n.toLowerCase()} from ${money(a)} to ${money(b)}`).join(", ")}. Orders already placed keep the price they had.` : `I'll change the ${name.toLowerCase()} from ${money(was)} to ${money(now)}, everywhere it shows. Orders already placed keep the price they had.`,
      done: [...each.map((x) => `${x} on every page.`), "The cart and new orders add up with it.", "Orders already placed don't change."],
      plan: [many ? "The new prices, everywhere they show" : "The new price, everywhere it shows"], sketch: "price", sketchSays: [name, money(was), `+${money(now)}`, ...(many ? [`+and ${changes.length - 1} more`] : [])],
    },
    check: { steps: changes.slice(0, 2).map(([n, , x]) => [`Find the ${n.toLowerCase()} on Products.`, `It should say ${money(x)}.`]), changed: [...changes.slice(0, 3).map(([n, a, b]): [string, string] => [`${n} is ${money(b)}`, `and was ${money(a)}.`]), ["Orders already placed", "keep the price they had."]] },
  };
}

/* ------------------------------------------------ a line at the top */

const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)", DAY = "\\d{1,2}(?:st|nd|rd|th)?";
const LAST = new RegExp(`${MONTH}\\.? ${DAY}(?:(?:\\s*(?:to|-|–|until|through|and|,)\\s*)+(?:${MONTH}\\.? )?${DAY})*`, "gi"), DAYS = new RegExp(`${MONTH}\\.? ${DAY}(?:(?:\\s*(?:to|-|–|until|through|and|,)\\s*)+(?:${MONTH}\\.? )?${DAY})*`, "i");
const daysIn = (said: string) => DAYS.exec(said)?.[0].replace(/\b[a-z]/g, (c, i: number, all: string) => (/\b(?:to|and|until|through|th|st|nd|rd)/.test(all.slice(i, i + 5)) ? c : c.toUpperCase()));
const lastOf = (days: string) => { const month = [...days.matchAll(new RegExp(MONTH, "gi"))].at(-1)?.[0] ?? "", day = /(\d{1,2})(?:st|nd|rd|th)?$/.exec(days)?.[1]; return `${month} ${day}`; };
const closing = (s: string) => /\bclos(?:ed|ing|e)\b|\bshut\b|\bhours\b|\baway\b|\bopen\b/.test(s) && /holidays?|christmas|xmas|new year|thanksgiving|easter|vacation|\bclosed\b|\bshut\b|\baway\b/.test(s) && !/sign|account|menu|cart|orders?\b|ticket/.test(s);
function notice(text: string, days?: string): Sense {
  const last = days ? until(text) ?? lastOf(days) : undefined;
  return {
    made: { of: "notice", text },
    draft: {
      label: days ? "Holiday notice" : "A line at the top", adds: days ? "Says when the shop is closed" : "Shows a line at the top of every page", part: "shop",
      plain: `I'll put a line at the top of every page that says “${bare(text)}”. ${last ? `It takes itself down after ${last}.` : "It stays until you take it down."}`,
      done: [`Every page says “${bare(text)}”.`, last ? `The line is gone the day after ${last}.` : "You can take the line down from the shop admin.", "It can be read on a phone."],
      plan: ["The line at the top of every page", last ? "Taking it down after the last day" : "Taking it down when you say"], sketch: "notice", sketchSays: [`+${bare(text).slice(0, 57)}`],
    },
    check: { steps: [["Look at the top of the page.", `It should say “${bare(text)}”.`], ["Open another page in the menu.", "The line should be there too."]], changed: [["A line at the top", "of every page."], last ? ["It takes itself down", `after ${last}.`] : ["You can take it down", "from the shop admin."]] },
  };
}

/* --------------------------------------------------- the other kinds */

const COLORS: Record<string, string> = { green: "#2f6b4a", red: "#a3232f", blue: "#2456a6", purple: "#6b3fa0", pink: "#b03a78", orange: "#a4500f", teal: "#0f6a70", brown: "#6f4426", black: "#1f1a17", navy: "#1f3560" };
export const colorOf = (name: string) => COLORS[name]!;
const speed = (s: string) => /\bslow(?:ly|er)?\b|\bfaster\b|\bspeed\b|\bquicker\b|\blag(?:gy|s)?\b|takes? (?:ages|forever|too long|so long|a long time)|\bload(?:s|ing)? time/.test(s) && !/\bdelivery\b|\bpay(?:ing)?\b|checkout/.test(s);
const BROKE = /(?:^|\b)(?:the |my |our )?([a-z][a-z' -]{2,38}?) (?:(?:does ?n[o']?t|do ?n[o']?t|is ?n[o']?t|are ?n[o']?t|wo ?n[o']?t|can ?n?[o']?t) ?(?:be )?(?:work(?:ing)?|load(?:ing)?|open(?:ing)?|send(?:ing)?|sav(?:e|ing)|show(?:ing)?(?: up)?|press(?:ed)?)|(?:is|are|keeps?|has|have|gives?|shows?) (?:broken|crash(?:ing|es)?|stuck|an? (?:error|bug)))\b/i;
const NEWPAGE = /\b(?:add|make|create|build|want|need|have|like|put up)\b.{0,14}?\b(?:an?|another|new)\s+(?:new\s+)?(?:((?:[\w'&-]+\s+){1,4}?))?(?:page|section)\b(?:\s+(?:about|for|on|with|of|showing|called|named|that (?:shows|says|explains))\s+(.{3,60}))?/i;
const QUOTED = /[“"']([^”"']{2,60})[”"']/g;

/** Every day named, as far as the last one. */
const until = (said: string) => { const all = said.match(LAST)?.at(-1); return all && lastOf(all); };

/** One of the everyday kinds, or anything else that says what should be different. */
export function sense(said: string, prices: Prices = PRICES): Sense | undefined {
  const [first, more] = saidOf(said), s = said.toLowerCase(), own = first.toLowerCase();
  const changes = pricesIn(said.replace(AND, " "), prices);
  if (changes) return price(changes);
  if (asksPrice(own)) return undefined;
  if (closing(own)) {
    const days = daysIn(said); if (!days) return undefined;
    const told = more && !/^(?:we'?(?:re|ll be)? )?closed\b/i.test(more) && more.toLowerCase() !== days.toLowerCase() && /\d\s*(?:am|pm|to|noon)|noon|open/i.test(more.replace(DAYS, "")) ? sentence(more) : `We're closed ${days}.`;
    return notice(told, days);
  }
  const says = /\b(?:say|says|saying|banner|notice|message|announce(?:ment)?)\b(?:,? (?:that|saying|which says|to say|at the top|on (?:the )?(?:home|front|every) ?page|there|people|customers|:))*:?\s+(?:that )?(.{6,90})$/i.exec(core(first));
  if (says && !/contact|form|error|sign|reply|send|email/i.test(own)) return notice(sentence(says[1]!.replace(/^[“"']|[”"']$/g, "").replace(/\bmy\b/g, "our")));
  if (/\breviews?\b|\bratings?\b|testimonials?/.test(s) && !/code review/.test(s)) return {
    made: { of: "reviews" },
    draft: {
      label: "Reviews from customers", adds: "Lets customers review what they bought", part: "shop",
      plain: "I'll put stars and reviews under every product, with a short form to leave one. You can hide any review from the shop admin.",
      question: "Who can leave a review?", options: [["Only people who bought it", "Fewer reviews, and you can trust them", undefined, "Only somebody who bought a product can review it."], ["Anybody", "More reviews, and some may be spam", undefined, "Anybody can leave a review, with no account."]],
      done: ["Every product shows its stars and what people said.", "You can hide a review, and it is gone right away."],
      plan: ["Stars and reviews on every product", "The form to leave one", "Hiding one from the shop admin"], sketch: "stars", sketchSays: ["Sourdough", "Croissant", "Rye", "Lemon cake", "+“The best rye in town”"],
    },
    check: { steps: [["Press the stars under a product.", "Its reviews should open."], ["Leave one of your own.", "It should show up under the others."]], changed: [["Stars under every product", "and what people said about it."], ["A short form", "to leave a review."], ["Reviews can be hidden", "from the shop admin."]] },
  };
  if (speed(s)) {
    const phone = /phone|mobile|iphone|android/.test(s), on = phone ? " on a phone" : "";
    return {
      made: { of: "speed" },
      draft: {
        label: phone ? "Quicker on a phone" : "Quicker to open", adds: `Opens in 2 seconds or less${on}`, part: "shop",
        plain: `I'll time how long each page takes to open${on}, find what holds it up, and fix that. Nothing should look different.`,
        done: [`Every page opens in 2 seconds or less${on}.`, "Nothing looks different.", "You can see the times before and after."],
        plan: ["Time every page, and find what is slow", "Fix it, then time them again"], sketch: "speed", sketchSays: [`+2 seconds or less${on}`],
      },
      check: { steps: [["Compare the times under the page.", "Each one should be 2 seconds or less."], ["Look around the shop.", "It should look the way it did."]], changed: [["Pictures are sent at the size they are shown", "and were ten times larger."], ["Two scripts nobody used", "are gone."]] },
    };
  }
  const color = /\b(?:make|change|turn|paint|use|want|have|colou?r)\b/.test(s) && !/\bpicture|photo|tea\b/.test(s) ? Object.keys(COLORS).find((c) => new RegExp(`\\b${c}\\b`).test(s)) : undefined;
  if (color) return {
    made: { of: "look", color },
    draft: {
      label: `${cap(color)} buttons and links`, adds: "", part: "shop", plain: `I'll make the buttons, the links and the chosen page in the menu ${color}, on every page. I'll pick a shade that is easy to read.`,
      done: [`Buttons and links are ${color} on every page.`, "The words on them are easy to read.", "Pictures and prices don't change."], plan: [`The ${color}, on every page`], sketch: "swap", sketchSays: ["Brown buttons", `+${cap(color)} buttons`],
    },
    check: { steps: [["Look at the menu and the buttons.", `They should be ${color}.`], ["Open Contact.", "The Send button should match."]], changed: [[`${cap(color)} buttons and links`, "on every page."], ["One place for the color", "so it is easy to change again."]] },
  };
  if (/\b(?:bigger|larger|too small|hard to read|increase)\b/.test(s) && /\b(?:text|letters|writing|words|font|type|print)\b|hard to read/.test(s)) return {
    made: { of: "look", bigger: true },
    draft: {
      label: "Bigger text", adds: "", part: "shop", plain: "I'll make the text one size bigger on every page, and check that nothing runs off the side on a phone.",
      done: ["Text is one size bigger on every page.", "Nothing runs off the side on a phone."], plan: ["Bigger text, on every page"], sketch: "swap", sketchSays: ["Small text", "+Bigger text"],
    },
    check: { steps: [["Read the page from where you usually sit.", "It should be easier to read."], ["Open another page in the menu.", "The text should be the same size there."]], changed: [["Text is one size bigger", "on every page."], ["Buttons grew with it", "so they still fit their words."]] },
  };
  const [from, to] = [...first.matchAll(QUOTED)].map((m) => m[1]!), heading = /\b(?:heading|headline|title)\b/.test(own) || from?.toLowerCase() === HEADING.toLowerCase(), words = to ?? (heading ? /\bto\s+(.{3,60})$/i.exec(bare(first))?.[1] ?? /\b(?:say|read)\s+(.{3,60})$/i.exec(bare(first))?.[1] ?? (from?.toLowerCase() === HEADING.toLowerCase() ? undefined : from) : undefined);
  if (heading && words && /change|replace|rename|make|update|heading|title|headline/.test(own)) {
    const now = cap(words.replace(/^[“"']|[”"']$/g, ""));
    return {
      made: { of: "heading", now },
      draft: { label: "New words for the heading", adds: "", part: "shop", plain: `I'll change the heading on Products from “${HEADING}” to “${now}”.`, done: [`The heading says “${now}”.`, "It fits on one line on a phone."], plan: ["The new words, where the heading is"], sketch: "swap", sketchSays: [HEADING, `+${now}`] },
      check: { steps: [["Open Products and read the heading.", `It should say “${now}”.`]], changed: [["The heading on Products", `says “${now}”.`], ["Nothing else", "on the page changed."]] },
    };
  }
  const page = NEWPAGE.exec(core(first)), called = page ? bare((page[2] ?? page[1] ?? "").replace(/^(?:our|my|the|all|what)\s+(?:the\s+)?/i, "")).trim() : "";
  if (page && called.length > 2 && !/contact|sign|log ?in|account|checkout|order|home|landing|front|product|birthday/i.test(`${page[1] ?? ""} ${page[2] ?? ""}`)) {
    const title = cap(called);
    return {
      made: { of: "page", title, about: called },
      draft: {
        label: `${title.slice(0, 40)} page`, adds: `Has a page about ${called.slice(0, 60)}`, part: "shop", plain: `I'll add a page called “${title}” with a heading, a first version of the words and room for pictures, and a link to it in the menu. The words are yours to change.`,
        done: [`“${title}” is in the menu on every page.`, "The page has a heading, a first version of the words and room for pictures.", "It fits on a phone."], plan: ["The page, with a first version of the words", "The link in the menu"], sketch: "page", sketchSays: [`+${title.slice(0, 40)}`],
      },
      check: { steps: [[`Open ${title} in the menu.`, "The new page should open."], ["Read the words.", "They are a first version. Ask for a tweak to change any of them."]], changed: [[`A page called “${title}”`, "with a heading, words and room for pictures."], ["A link in the menu", "on every page."]] },
    };
  }
  const broke = BROKE.exec(core(first).replace(/^(?:fix )/i, ""));
  if (broke || /\bbroken\b|\bcrash|\bbug\b/.test(own)) {
    if (!more) return undefined;
    const what = broke?.[1]?.replace(/^(?:when .*?,? |because )/i, "") ?? "it", happens = bare(more);
    return {
      draft: {
        label: `Fix the ${what}`.replace("the it", "what broke"), adds: "", part: /pay|checkout|card|cart/.test(own) ? "pay" : /sign|log|account|password/.test(own) ? "acct" : "shop",
        plain: "I'll make it go wrong here first, so I know I've found the real cause. Then I'll fix it, and add a test so it can't come back without being noticed.",
        done: [`The ${what} ${/[^s]s$/.test(what) ? "work" : "works"}. Before, ${inside(back(happens))}.`.replace("The it works.", "It works."), "The new test fails without the fix and passes with it."], plan: ["See it go wrong here", "Fix it, and add a test"], sketch: "swap", sketchSays: [happens.slice(0, 58), "+It works"],
      },
      check: { steps: [[`Try the ${what} the way it went wrong.`.replace("the it", "it"), "It should work now."]], changed: [["The cause", "is fixed, not only what showed."], ["A new test", "goes wrong if this ever comes back."]] },
    };
  }
  const told = more ? outcome(more) ?? sentence(more) : outcome(first);
  if (!told) return undefined;
  const after = bare(told);
  return {
    own: true,
    draft: {
      label: named(more || first), adds: named(more || first, 100), part: /pay|checkout|card|cart|receipt/.test(s) ? "pay" : /sign|account|password|log ?in/.test(s) ? "acct" : /admin|report|export|owner/.test(s) ? "admin" : "shop",
      plain: `${/^(?:when|if|after|before)/i.test(after) ? "This is what will happen:" : "When this is done,"} ${inside(after)}. I'll make the smallest change that does it, and leave everything else as it is.`,
      done: [told, "Everything else works the way it did."], plan: ["Make the change", "Fit it to the rest of the project"], sketch: "swap", sketchSays: ["As it is now", `+${after.slice(0, 58)}`],
    },
    check: { steps: [], changed: [[after, ""], ["Everything else", "works the way it did."]] },
  };
}

/** The one thing to ask before planning, for words that ask for something without saying enough. */
export function missing(said: string, prices: Prices = PRICES): Missing {
  const s = said.toLowerCase(), [good] = goodsIn(s);
  if (asksPrice(s)) return good ? { question: `What should the ${good.say} cost?`, why: `It is ${money(prices[good.name] ?? good.price)} now.`, hint: "For example: $9", picks: [0.5, 1].map((x) => money((prices[good.name] ?? good.price) + x)), sketch: "price", sketchSays: [good.name, money(prices[good.name] ?? good.price), "+?"] } : { question: "Which price, and what should it be?", why: "I can change one, or all of them together.", hint: "For example: sourdough to $9", picks: ["All prices up 5%", "Sourdough to $8.00"] };
  if (closing(s)) return { question: /hours/.test(s) ? "What are your hours on those days?" : "Which days are you closed?", why: "The page has to say the exact days, and take the notice down afterwards.", hint: "For example: December 24 to 26", picks: /hours/.test(s) ? ["Closed December 24 to 26", "Open 7 to noon December 24, closed December 25 and 26"] : ["December 24 to 26", "December 24 to January 1"], sketch: "notice", sketchSays: [/hours/.test(s) ? "+Our holiday hours: ?" : "+We're closed ?"] };
  if (BROKE.test(core(said)) || /\bbroken\b|\bcrash|\bbug\b/.test(s)) return { question: "What happens when you try it?", why: "Then I can make it happen here, and know when it is fixed.", hint: "For example: I press Send and nothing happens", picks: ["Nothing happens", "It shows an error", "It does the wrong thing"], sketch: "swap", sketchSays: ["?", "+It works"] };
  if (/\bcolou?rs?\b/.test(s)) return { question: "Which color?", why: "It goes on the buttons, the links and the menu.", hint: "For example: dark green", picks: ["Green", "Blue", "Red"], sketch: "swap", sketchSays: ["Brown buttons", "+?"] };
  return { question: "What would be different when it's done?", why: "I don't know enough to plan this yet, and I'd rather ask than guess.", hint: "For example: customers can only return things for 30 days", picks: [] };
}

/** Words that want an answer, not a change. */
export const asksUs = (said: string) => /^(?:can|could|do|does|will) (?:my |the |our )?(?:customers?|people|visitors?|anyone|anybody|everyone|others?|you|i|we) (?:already |now )?(?:see|break|undo|lose|publish)\b.*\?$/i.test(said.trim()) || /^(?:how (?:do|does|can|much|many|long|is|are)|what(?:'s| is| are| does| do| happens)|why (?:is|are|does|did|do|can)|where (?:is|are|do|can)|who (?:is|are|can|has)|(?:is|are|does|did|will|am|has|have) (?:my|the|it|this|that|i|we|there|anyone|anybody|anything|customers|people)\b)/i.test(said.trim()) || (/^(?:how|what|why|when|where|who|which)\b(?! (?:if|about)\b)/i.test(said.trim()) && /\?$/.test(said.trim()));

/** The list something is checked against, one line each. */
export const criteria = (done: string) => done.split(/(?<=[.!?][”"]?)\s+(?=[A-Z“])/).filter(Boolean);
