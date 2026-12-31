import { useSearchParams } from "@graview/pages";
import { useLayoutEffect, useRef } from "react";
import { CodeMap } from "./code-map.js";
import { Findings } from "./findings.js";
import { Icon } from "./icon.js";
import { Page, Panel } from "./kit.js";
import { useShop, type Ctx, type Shop } from "./model.js";
import { session, useSession } from "./session.js";
import { Unread } from "./unread.js";
import { count, figure } from "./words.js";

/*
 * PROJECT HEALTH: what is worth fixing, where in the code it is, and what the
 * project has in place for a release. When the code was read is not recorded,
 * so the page doesn't say. The group that was picked is in the address.
 */
const NAME = "Project health";

/** The ones that are listed and still open. Good news only when nothing was left out and the code could be read. */
function titleOf(shop: Shop): string {
  const open = shop.findings.filter((f) => f.state === "open").length;
  if (open) return `${count(open, "thing")} worth fixing`;
  return shop.code.length && !shop.more("finding") ? "Nothing needs fixing right now" : NAME;
}
function subOf(shop: Shop): string {
  const serious = shop.findings.filter((f) => f.state === "open" && f.weight === "serious").length, left = shop.more("finding");
  return [
    serious ? `${figure(serious)} ${serious === 1 ? "is" : "are"} serious.` : "",
    left ? `${count(left, "more thing")} worth fixing ${left === 1 ? "isn't" : "aren't"} listed here.` : "",
  ].filter(Boolean).join(" ");
}

export function Health({ context }: { context: Ctx }) {
  const shop = useShop(context), [query, setQuery] = useSearchParams(), picked = shop.code.find((g) => g.id === query.get("code"));
  const heading = useRef<HTMLHeadingElement>(null), pressed = useRef(false);
  // What was picked is said beside the map, so the keyboard goes there. A link to a group opens at the top as any page does.
  useLayoutEffect(() => {
    if (pressed.current) heading.current?.focus();
    pressed.current = false;
  }, [picked?.id]);
  const pick = (id?: string) => {
    const off = id !== undefined && id === picked?.id;
    pressed.current = !off;
    setQuery(id === undefined || off ? {} : { code: id }, { replace: true });
  };
  const unshown = shop.more("code");
  return (
    <Page trail={[{ label: NAME }]} title={titleOf(shop)} sub={subOf(shop) || undefined}>
      {shop.codeUnread ? <Unread shop={shop} about={["code"]} /> : null}
      {shop.code.length ? (
        <div className="nx-atlas">
          <Findings shop={shop} heading={heading} onPick={pick} {...(picked ? { picked } : {})} />
          <Panel
            title="How the code is organized"
            sub={`Each stack is a group of files, and a taller one has more of them. Select one to see what it relies on.${
              unshown ? ` ${count(unshown, "more group")} ${unshown === 1 ? "isn't" : "aren't"} shown.` : ""}`}
          >
            <CodeMap groups={shop.code} onPick={pick} {...(picked ? { picked } : {})} />
          </Panel>
        </div>
      ) : shop.findings.length ? (
        // In a box of its own, so the list doesn't stay in sight over what comes after it.
        <div><Findings shop={shop} heading={heading} onPick={pick} /></div>
      ) : shop.codeUnread ? null : <p className="nx-empty">No code has been found in this project yet.</p>}
      <Release shop={shop} />
    </Page>
  );
}

/** What is still missing, with what is in place folded away. It never says that the project is ready. */
function Release({ shop }: { shop: Shop }) {
  const open = !!useSession().showing["release"], { checks } = shop, title = "Ready to release?";
  if (!checks.length) {
    // Beside groups of code this gap is about the checklist. Without them the page has said it already.
    if (shop.codeUnread || !shop.missing("code")) return null;
    return <Panel title={title}><Unread shop={shop} about={["code"]} /></Panel>;
  }
  const got = checks.filter((c) => c["inPlace"]), missing = checks.filter((c) => !c["inPlace"]);
  return (
    <Panel
      title={title}
      sub={`${figure(got.length)} of ${count(checks.length, "thing")} to have before a release ${got.length === 1 ? "is" : "are"} in place.`
        + " Whether they are good enough is yours to judge."}
    >
      {missing.length ? (
        <ul className="nx-release" aria-label="Not in place">
          {missing.map((c) => <li key={c.id}><Icon name="plus" size={14} /><span>{c.label}</span></li>)}
        </ul>
      ) : null}
      {got.length ? (
        <button type="button" className="nx-more" aria-expanded={open} onClick={() => session.show("release")}>
          {open ? "Hide" : "Show"} what is in place<Icon name={open ? "fold" : "down"} size={13} />
        </button>
      ) : null}
      {got.length && open ? (
        <ul className="nx-release in" aria-label="In place">
          {got.map((c) => <li key={c.id}><Icon name="check" size={14} /><span>{c.label}</span></li>)}
        </ul>
      ) : null}
    </Panel>
  );
}
