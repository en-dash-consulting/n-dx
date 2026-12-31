import { outcomeOf, reviewSaid, uncheckedFix } from "./build.js";
import { Icon } from "./icon.js";
import { Chip, useFew } from "./kit.js";
import type { Problem, Review, Step } from "./model.js";
import { sentence } from "./words.js";

/*
 * WHO READ A STEP'S CHANGE, WHAT THEY RAISED AND WHAT BECAME OF IT. As many
 * reviewers as the build recorded: a step nobody reviewed has none of this,
 * and nothing in its place.
 */
/** What is shown before the rest is asked for. One real step has 32 problems. */
const PROBLEMS = 3;

/** `going` is whether the build is known to be on this step now. */
export function Reviews({ s, going }: { s: Step; going: boolean }) {
  const second = s.reviews.filter((v) => v.reads === "everything"), quick = s.reviews.filter((v) => v.reads !== "everything");
  const raised = s.reviews.flatMap((v) => v.problems.map((p) => ({ p, by: v.label })));
  return (
    <>
      {quick.length ? <Readers title="Quick review" of={quick} going={going} /> : null}
      {raised.length ? <Problems id={s.id} raised={raised} going={going} /> : null}
      {uncheckedFix(s) ? <p className="nx-dim">Kept, but nobody checked the fix.</p> : null}
      {second.length ? <Readers title="Second opinion" of={second} going={going} /> : null}
    </>
  );
}

const Readers = ({ title, of, going }: { title: string; of: Review[]; going: boolean }) => (
  <section className="nx-readers">
    <h3>{title}</h3>
    <ul>
      {of.map((v) => (
        <li key={v.id} className={v.state} data-review={v.id}>
          <i aria-hidden="true" /><span><b>{v.label}</b><small>{reviewSaid(v, going)}</small></span>
        </li>
      ))}
    </ul>
  </section>
);

function Problems({ id, raised, going }: { id: string; raised: { p: Problem; by: string }[]; going: boolean }) {
  const { few, more } = useFew(`problems-${id}`, raised, PROBLEMS);
  return (
    <section className="nx-problems">
      <h3>What they raised</h3>
      <ul>{few.map(({ p, by }) => <li key={p.id} data-problem={p.id}><Raised p={p} by={by} going={going} /></li>)}</ul>
      {more}
    </section>
  );
}

/** One problem and its outcome. Why it ended that way is one press away, and there is nothing to press when nobody said. */
function Raised({ p, by, going }: { p: Problem; by: string; going: boolean }) {
  const { said, tone } = outcomeOf(p, going);
  const line = (
    <>
      <span><b>{p.label}</b><small>{[by, p.where].filter(Boolean).join(" · ")}</small></span>
      <Chip tone={tone}>{said}</Chip>
    </>
  );
  if (!p.why) return <div className="line">{line}</div>;
  return (
    <details>
      <summary className="line">{line}<span className="nx-more">Why<Icon name="down" size={13} /></span></summary>
      <p>{sentence(p.why)}</p>
    </details>
  );
}
