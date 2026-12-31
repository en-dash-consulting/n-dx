import { useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { theStudio } from "./gl.js";
import { REX } from "./rex.js";
import { Set3D } from "./set.js";
import { play, type Sign as SignName, type What } from "./signs.js";
import type { Work } from "./wall.js";

/*
 * A SCENE ON THE PAGE. It moves only while it can be seen and what it shows is
 * going on, holds a still frame for anybody who asked for less motion, and is
 * decoration to a screen reader: the words beside it say everything it shows.
 */
const set = new Set3D(), up = new Set<Player>();
const less = typeof matchMedia === "undefined" ? undefined : matchMedia("(prefers-reduced-motion: reduce)");
let frame = 0, last = 0, mouse: [number, number] | null = null;
const seconds = () => performance.now() / 1000;

/** What was true long ago has settled: this is an age at which nothing is still on its way. */
const SETTLED = 1e3;
/** The moment a still frame is taken at. */
const STILL = 1.4;

class Player {
  seen = false;
  private live = true;
  private begun = 0;
  private act = "";
  private marks = new Map<string, number>();
  private lean: [number, number] = [0, 0];
  private first = true;
  private pen: CanvasRenderingContext2D;

  constructor(readonly canvas: HTMLCanvasElement, private what: What) {
    this.pen = canvas.getContext("2d")!;
  }

  get moves() {
    return this.seen && this.live && !less?.matches;
  }

  show(what: What, live: boolean) {
    const act = "work" in what ? what.work.act : what.sign;
    if (act !== this.act) this.begun = seconds();
    this.act = act;
    this.what = what;
    this.live = live;
    if (!this.moves) requestAnimationFrame(() => this.draw(seconds()));
    wake();
  }

  draw(now: number) {
    const studio = theStudio(), w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!studio || !w || !h || studio.gl.isContextLost()) return;
    const dpr = Math.min(devicePixelRatio || 1, 2), W = Math.round(w * dpr), H = Math.round(h * dpr), still = !this.moves;
    if (this.canvas.width !== W || this.canvas.height !== H) {
      this.canvas.width = W;
      this.canvas.height = H;
    }
    const { cam, light } = play(this.what, set, {
      still, t: still ? STILL : now, since: still ? SETTLED : now - this.begun, tilt: still ? [0, 0] : this.leaning(),
      age: (key, on) => this.age(key, on, now, still),
    });
    this.first = false;
    studio.draw(set, cam, W, H, light);
    this.pen.clearRect(0, 0, W, H);
    this.pen.drawImage(studio.surface, 0, studio.surface.height - H, W, H, 0, 0, W, H);
  }

  /** Whatever was already true when the page opened has settled; what turns true later is played. */
  private age(key: string, on: boolean, now: number, still: boolean) {
    if (!on) {
      this.marks.delete(key);
      return 0;
    }
    if (!this.marks.has(key)) this.marks.set(key, this.first ? now - SETTLED : now);
    return still ? SETTLED : now - this.marks.get(key)!;
  }

  /** It turns a little toward the mouse, less the farther away that is. */
  private leaning(): [number, number] {
    let to: [number, number] = [0, 0];
    if (mouse) {
      const b = this.canvas.getBoundingClientRect(), x = mouse[0] - b.x - b.width / 2, y = mouse[1] - b.y - b.height / 2;
      const far = Math.hypot(x, y), near = Math.exp(-far / 600) / (far + 80);
      to = [x * near, y * near];
    }
    this.lean = [this.lean[0] + (to[0] - this.lean[0]) * 0.08, this.lean[1] + (to[1] - this.lean[1]) * 0.08];
    return this.lean;
  }
}

function wake() {
  if (!frame && [...up].some((p) => p.moves)) frame = requestAnimationFrame(tick);
}
function tick(ms: number) {
  frame = 0;
  if (ms - last > 15) {
    last = ms;
    for (const p of up) if (p.moves) p.draw(ms / 1000);
  }
  wake();
}
const playerOf = (target: Element) => [...up].find((p) => p.canvas === target);
const watch = typeof IntersectionObserver === "undefined" ? undefined : new IntersectionObserver((list) => {
  for (const e of list) {
    const p = playerOf(e.target);
    if (p) p.seen = e.isIntersecting;
  }
  wake();
}, { rootMargin: "40px" });
const sized = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver((list) => {
  for (const e of list) {
    const p = playerOf(e.target);
    if (p && !p.moves) p.draw(seconds());
  }
});
if (typeof window !== "undefined") {
  addEventListener("pointermove", (e) => { mouse = [e.clientX, e.clientY]; }, { passive: true });
  less?.addEventListener("change", () => {
    for (const p of up) p.draw(seconds());
    wake();
  });
}

const heardLess = (tell: () => void) => {
  less?.addEventListener("change", tell);
  return () => less?.removeEventListener("change", tell);
};
/** Whether a picture here can move at all: not without WebGL2, nor for somebody who asked for less motion. */
export const useCanMove = () => useSyncExternalStore(heardLess, () => !less?.matches && !!theStudio());

function Picture({ what, live, className, instead }: { what: What; live: boolean; className: string; instead: ReactNode }) {
  const canvas = useRef<HTMLCanvasElement>(null), player = useRef<Player>(null), can = !!theStudio();
  const opened = useRef(what);
  useLayoutEffect(() => {
    if (!can) return;
    const p = new Player(canvas.current!, opened.current);
    player.current = p;
    up.add(p);
    watch?.observe(p.canvas);
    sized?.observe(p.canvas);
    return () => {
      up.delete(p);
      watch?.unobserve(p.canvas);
      sized?.unobserve(p.canvas);
    };
  }, [can]);
  useLayoutEffect(() => player.current?.show(what, live));
  if (can) return <canvas ref={canvas} className={className} aria-hidden="true" />;
  return <span className={className} aria-hidden="true">{instead}</span>;
}

/** Rex as the logo draws him, where nothing better can be drawn. */
const Flat = () => (
  <svg viewBox="-1 -1 18 18" shapeRendering="crispEdges">
    {REX.flatMap((row, y) => [...row].map((c, x) => (
      c === "." ? null : <rect key={`${x}-${y}`} x={x} y={y} width="1.02" height="1.02" fill={c === "G" ? "#00e5b9" : "#6c41f0"} />
    )))}
    <rect x="-1" y="15" width="18" height="1" fill="#00e5b9" />
  </svg>
);

export const RexScene = ({ work, live }: { work: Work; live: boolean }) =>
  <Picture what={{ work }} live={live} className="nx-rex" instead={<Flat />} />;
export const Sign = ({ sign, live, instead }: { sign: SignName; live: boolean; instead: ReactNode }) =>
  <Picture what={{ sign }} live={live} className="nx-sign" instead={instead} />;
