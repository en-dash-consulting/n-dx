import { useEffect, useRef } from "react";
import { Button, Go } from "./kit.js";
import type { Shop } from "./model.js";
import type { Need } from "./needs.js";
import { session, useSession } from "./session.js";
import { Took } from "./undo.js";

/** More than this at once would cover the page. The rest are under Needs you. */
const MOST = 3;

/**
 * Says what began to need the person while the page is open. What already
 * waited when it opened is on Home and in the sidebar, and so is what was
 * only waiting to be read.
 */
function useNews(shop: Shop, waiting: Need[], path: string) {
  const known = useRef<Set<string>>(undefined);
  const unread = shop.missing("plan") || shop.missing("runs"), ids = waiting.map((n) => n.id).join("\n");
  useEffect(() => {
    const now = new Set(waiting.map((n) => n.id)), before = known.current;
    const news = before ? [...now].filter((id) => !before.has(id)) : [];
    // While something can't be read nothing is known, so what shows up after that is no news.
    known.current = unread ? undefined : now;
    /** Once the page a notice is about was opened, or what it was about is over, it has done its job. */
    const over = (id: string) => waiting.every((n) => n.id !== id || n.to === path);
    session.set(({ notices }) => {
      const next = [...news, ...notices.filter((id) => !news.includes(id))].filter((id) => !over(id)).slice(0, MOST);
      return next.join("\n") === notices.join("\n") ? {} : { notices: next };
    });
    // `waiting` is new on every draw. What it holds is in `ids`, and where each one goes follows from that.
  }, [ids, unread, path]);
}

const dismiss = (id: string) => session.set((was) => ({ notices: was.notices.filter((x) => x !== id) }));

export function Notices({ shop, waiting, path }: { shop: Shop; waiting: Need[]; path: string }) {
  useNews(shop, waiting, path);
  const { notices, took } = useSession(), up = notices.flatMap((id) => waiting.find((n) => n.id === id) ?? []);
  /** A result that was just put back waits for the person again, and the message about that is there already. */
  const back = took.filter((x) => x.back).map((x) => `try-${x.id}`);
  return (
    <div className="nx-notices" role="log" aria-label="Notices">
      {up.filter((n) => n.to !== path && !back.includes(n.id)).map((n) => (
        <article key={n.id} className={n.tone}>
          <b>{n.title}</b>
          {n.body ? <p>{n.body}</p> : null}
          <div className="nx-actions">
            <Go small look="primary" to={n.to}>{n.action}</Go>
            <Button small look="quiet" title="It stays under Needs you" onClick={() => dismiss(n.id)}>Not now</Button>
          </div>
        </article>
      ))}
      <Took shop={shop} />
    </div>
  );
}
