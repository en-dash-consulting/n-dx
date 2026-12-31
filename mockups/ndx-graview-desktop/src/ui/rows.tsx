import { Link } from "@graview/pages";
import { Bar, Chip, Icon } from "./kit.js";
import { type Req } from "./model.js";
import { RexScene } from "./rex/scene.js";
import { session, useSession } from "./session.js";
import { stageWord, workOf } from "./stages.js";

/** One build, the same wherever builds are listed. */
export function BuildRow({ r, full }: { r: Req; full?: boolean }) {
  const { calm } = useSession(), paused = r.standing === "paused", queued = r.standing === "queued";
  return (
    <article className={`nx-build ${full ? "full" : ""} ${paused ? "paused" : ""} ${queued ? "queued" : ""}`}>
      {full ? <RexScene work={workOf(r, r.steps.find((s) => s.state === "working"))} live={!calm} /> : null}
      <div><Link to={`/building/${r.id}`}><b>{r.label}</b></Link><span><Chip>{r.ai.label}</Chip><Chip tone={paused ? "stop" : queued ? "" : "go"}>{paused ? "paused" : queued ? "waiting" : `step ${r.at} of ${r.steps.length} · ${stageWord(r)}`}</Chip></span></div>
      <Bar value={r.progress} tone={paused ? "stop" : "go"} label={`${r.label}, progress`} />
      <div><span className="nx-dim">{r.now}</span>{paused ? <button type="button" className="nx-more" onClick={() => session.set((was) => ({ guide: true, log: was.log.length ? was.log : [{ who: "guide", text: "", about: r.ai.id }] }))}>Get help<Icon name="right" size={13} /></button> : queued ? null : <Link className="nx-more" to={`/building/${r.id}`}>{full ? "Watch it" : "Watch"}<Icon name="right" size={13} /></Link>}</div>
    </article>
  );
}
