import { useState } from "react";
import type { Rec, Used, Week } from "../domain/usage.js";
import { ActButton } from "./act-button.js";
import { Bar, Page, Panel } from "./kit.js";
import { useShop, type Ctx, type Shop } from "./model.js";
import { isAboutAis, Unread } from "./unread.js";
import { againAt, ago, comesAt, noAiLine, planLine, share } from "./words.js";

/*
 * HOW MUCH OF EACH AI'S WEEK IS USED, as the AI itself last said. An AI that
 * said nothing has a sentence and never an empty bar, which would read as
 * nothing used. How fast it goes and what a build costs are not recorded, so
 * neither is here.
 */
const names = (ai: Rec) => (said: string) => said.includes(ai.label);

export function Usage({ context }: { context: Ctx }) {
  const shop = useShop(context), { ais, plan, stopped, builder } = shop;
  const sub = stopped && plan
    ? `Your ${builder!.label} plan is used up. New builds wait until it starts again ${comesAt(plan.resets, shop.now)}.`
    : ais.length ? "How much of each AI's plan is used, as the AI itself last said." : undefined;
  return (
    <Page narrow trail={[{ label: "Usage this week" }]} title="Usage this week" sub={sub}>
      <Unread shop={shop} about={["usage"]} only={(said) => !ais.some((ai) => names(ai)(said))} />
      {ais.map((ai) => <Plan key={ai.id} shop={shop} ai={ai} />)}
      {ais.length ? null : shop.gaps.some(({ about, said }) => about === "computer" && isAboutAis(said))
        ? <Unread shop={shop} about={["computer"]} only={isAboutAis} /> : <p className="nx-empty">{noAiLine(shop)}.</p>}
      <WeekLimit shop={shop} />
      {ais.some((ai) => shop.weekOf(ai)) ? (
        <p className="nx-dim">A plan is shared by everything that uses it, so your own chats and your other projects count too.</p>
      ) : null}
    </Page>
  );
}

/** Whether it can work now, and what n-dx uses it for. */
function standingOf(ai: Rec): string {
  switch (ai["state"]) {
    case "signed out": return "Signed out.";
    case "not here": return "Not on this computer.";
    case "at its limit": return `At its limit. ${againAt(ai["until"])}`.trim();
    default: return ai["role"] ? `Connected. ${String(ai["role"])}.` : "Connected.";
  }
}

function Plan({ shop, ai }: { shop: Shop; ai: Rec }) {
  const week = shop.weekOf(ai), left = ai["windowLeft"] as number | undefined;
  const said = shop.gaps.some((gap) => gap.about === "usage" && names(ai)(gap.said));
  return (
    <Panel title={ai.label} sub={standingOf(ai)}>
      {week ? (
        <>
          <p>{planLine(week, shop.now)}{ago(week.usedAt, shop.now) === "today" ? ", recorded today" : ""}.</p>
          <PlanBar name={ai.label} week={week} split={shop.splitOf(ai)} />
          <p className="nx-dim">The week starts again {comesAt(week.resets, shop.now)}.</p>
        </>
      ) : said ? <Unread shop={shop} about={["usage"]} only={names(ai)} /> : (
        <p className="nx-dim">How much of its plan is used is not known.</p>
      )}
      {left === undefined ? null : <p className="nx-dim">{share(left)} of its current five hours is left.</p>}
    </Panel>
  );
}

const COLORS = ["var(--works)", "var(--rising)", "var(--new)"];
const REST = "color-mix(in oklab, var(--dim) 75%, var(--panel))";

/** The whole plan as one bar, with a piece for each project when that is recorded. Those past the last color are in the rest. */
function PlanBar({ name, week, split }: { name: string; week: Week; split: Used[] }) {
  if (!split.length) return <Bar value={week.used} tone={week.used >= 1 ? "stop" : "go"} label={`This week's ${name} plan used`} />;
  const sum = (of: Used[]) => of.reduce((n, piece) => n + piece.share, 0), named = split.slice(0, COLORS.length);
  const rest = Math.max(week.used, sum(split)) - sum(named);
  const pieces = named.map((piece, i) => ({ ...piece, fill: COLORS[i]! }));
  // Less than a tenth of a percent is only how the figures were rounded.
  if (rest >= 0.001) pieces.push({ id: "rest", label: "Everything else", share: rest, fill: REST });
  return (
    <>
      <div className="nx-share" aria-hidden="true">
        {pieces.map((p) => <i key={p.id} style={{ width: `${p.share * 100}%`, background: p.fill }} />)}
      </div>
      <ul className="nx-legend">
        {pieces.map((p) => <li key={p.id}><i style={{ background: p.fill }} aria-hidden="true" />{p.label} {share(p.share)}</li>)}
      </ul>
    </>
  );
}

/** The most this project may use in a week, where this server can set it. */
function WeekLimit({ shop }: { shop: Shop }) {
  const { project } = shop, most = project?.["atMost"] as number | undefined;
  const set = most === undefined ? "" : String(Math.round(most * 100));
  /** Undefined until something else than the recorded limit is chosen, so the control follows what is recorded. */
  const [chosen, choose] = useState<string>(), picked = chosen ?? set;
  if (!project || !shop.can("limit-week")) return null;
  const choices = [...new Set([...Array.from({ length: 9 }, (_, i) => (i + 1) * 10), ...(set ? [Number(set)] : [])])].sort((a, b) => a - b);
  return (
    <Panel
      title="Weekly limit"
      sub={set ? `${project.label} may use up to ${set}% of a week's plan.` : `${project.label} may use whatever is left of the plan.`}
    >
      <div className="nx-actions nx-limit">
        <label htmlFor="week-limit">The most it may use in a week</label>
        <select
          id="week-limit" className="nx-field" value={picked}
          onChange={(e) => choose(e.target.value === set ? undefined : e.target.value)}
        >
          <option value="">No limit</option>
          {choices.map((n) => <option key={n} value={n}>{n}%</option>)}
        </select>
        <ActButton
          act="limit-week" args={{ most: picked ? Number(picked) / 100 : null }} busy="Setting it…" disabled={picked === set}
          onDone={() => choose(undefined)}
        >
          Set it
        </ActButton>
      </div>
    </Panel>
  );
}
