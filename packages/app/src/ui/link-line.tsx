import type { Link } from "../source/live.js";
import { Button } from "./kit.js";
import { useLive } from "./live-context.js";

const SAID: Partial<Record<Link, string>> = {
  lost: "Your project isn't answering. Still trying, and what is here may be a little behind.",
  outdated: "This page is from a different version of n-dx than your project. Update n-dx, then open this page again.",
};

/** One line when the page can't keep in step, and nothing otherwise. It is always there, so a screen reader hears it change. */
export function LineOf({ link, look, empty = false }: { link: Link; look: () => Promise<void>; empty?: boolean }) {
  const said = link === "lost" && empty ? "Your project isn't answering yet. Still trying." : SAID[link];
  return (
    <div className="nx-line" role="status">
      {said ? <span>{said}</span> : null}
      {link === "lost" ? <Button small onClick={() => void look()}>Try now</Button> : null}
    </div>
  );
}

export function LinkLine() {
  const { link, look } = useLive();
  return <LineOf link={link} look={look} />;
}
