import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Set3D, theStudio } from "./gl.js";
import { REX } from "./rex.js";
import { play, type Sign as SignName, type Work } from "./scenes.js";

/*
 * A SCENE ON THE PAGE. It moves only while it can be seen, holds a still frame
 * for anybody who asked for less motion, and is decoration to a screen reader:
 * the words beside it say everything it shows.
 */
type What = { work: Work } | { sign: SignName };
const set = new Set3D(), up = new Set<Player>();
const calm = typeof matchMedia === "undefined" ? undefined : matchMedia("(prefers-reduced-motion: reduce)");
let frame = 0, last = 0, mouse: [number, number] | null = null;

class Player {
  seen = false; live = true; private begun = 0; private act = ""; private marks = new Map<string, number>(); private lean: [number, number] = [0, 0]; private first = true;
  private pen: CanvasRenderingContext2D;
  constructor(readonly canvas: HTMLCanvasElement, public what: What) { this.pen = canvas.getContext("2d")!; }
  get moves() { return this.seen && this.live && !calm?.matches; }
  show(what: What, live: boolean, now = performance.now() / 1000) {
    const act = "work" in what ? what.work.act : what.sign;
    if (act !== this.act) { this.act = act; this.begun = now; }
    this.what = what; this.live = live;
    if (!this.moves) requestAnimationFrame(() => this.draw(performance.now() / 1000));
    wake();
  }
  draw(now: number) {
    const studio = theStudio(), w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!studio || !w || !h || studio.gl.isContextLost()) return;
    const dpr = Math.min(devicePixelRatio || 1, 2), W = Math.round(w * dpr), H = Math.round(h * dpr), still = !this.moves;
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
    let aim: [number, number] = [0, 0];
    if (mouse && !still) { const b = this.canvas.getBoundingClientRect(), x = mouse[0] - b.x - b.width / 2, y = mouse[1] - b.y - b.height / 2, near = Math.exp(-Math.hypot(x, y) / 600); aim = [(x / (Math.hypot(x, y) + 80)) * near, (y / (Math.hypot(x, y) + 80)) * near]; }
    this.lean = [this.lean[0] + (aim[0] - this.lean[0]) * 0.08, this.lean[1] + (aim[1] - this.lean[1]) * 0.08];
    // Whatever was already true when the page opened has settled; what turns true later is played.
    const age = (key: string, on: boolean) => { if (!on) { this.marks.delete(key); return 0; } if (!this.marks.has(key)) this.marks.set(key, this.first ? -1e3 : now); return still ? 1e3 : now - this.marks.get(key)!; };
    const { cam, floor, shade, dim } = play(this.what, set, { t: still ? 1.4 : now, since: still ? 1e3 : now - this.begun, tilt: still ? [0, 0] : this.lean, still, age });
    this.first = false;
    studio.draw(set, cam, W, H, { floor, shade, dim });
    this.pen.clearRect(0, 0, W, H); this.pen.drawImage(studio.surface, 0, studio.surface.height - H, W, H, 0, 0, W, H);
  }
}
function wake() { if (!frame && [...up].some((p) => p.moves)) frame = requestAnimationFrame(tick); }
function tick(ms: number) {
  frame = 0; if (ms - last > 15) { last = ms; for (const p of up) if (p.moves) p.draw(ms / 1000); }
  wake();
}
const watch = typeof IntersectionObserver === "undefined" ? undefined : new IntersectionObserver((list) => { for (const e of list) for (const p of up) if (p.canvas === e.target) p.seen = e.isIntersecting; wake(); }, { rootMargin: "40px" });
const sized = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver((list) => { const now = performance.now() / 1000; for (const e of list) for (const p of up) if (p.canvas === e.target && !p.moves) p.draw(now); });
if (typeof window !== "undefined") { addEventListener("pointermove", (e) => { mouse = [e.clientX, e.clientY]; }, { passive: true }); calm?.addEventListener("change", () => { for (const p of up) p.draw(performance.now() / 1000); wake(); }); }

function Picture({ what, live = true, className, instead }: { what: What; live?: boolean; className: string; instead: ReactNode }) {
  const canvas = useRef<HTMLCanvasElement>(null), player = useRef<Player>(null), can = !!theStudio();
  useLayoutEffect(() => {
    if (!can) return;
    const p = new Player(canvas.current!, what); player.current = p; up.add(p); watch?.observe(p.canvas); sized?.observe(p.canvas);
    return () => { up.delete(p); watch?.unobserve(p.canvas); sized?.unobserve(p.canvas); };
  }, [can]);
  useLayoutEffect(() => { player.current?.show(what, live); });
  return can ? <canvas ref={canvas} className={className} aria-hidden="true" /> : <span className={className} aria-hidden="true">{instead}</span>;
}
/** Rex as the logo draws him, where nothing better can be drawn. */
const Flat = () => <svg viewBox="-1 -1 18 18" shapeRendering="crispEdges">{REX.flatMap((row, y) => [...row].map((c, x) => (c === "." ? null : <rect key={`${x}-${y}`} x={x} y={y} width="1.02" height="1.02" fill={c === "G" ? "#00e5b9" : "#6c41f0"} />)))}<rect x="-1" y="15" width="18" height="1" fill="#00e5b9" /></svg>;

export const RexScene = ({ work, live = true }: { work: Work; live?: boolean }) => <Picture what={{ work }} live={live} className="nx-rex" instead={<Flat />} />;
export const Sign = ({ sign, live, instead }: { sign: SignName; live: boolean; instead: ReactNode }) => <Picture what={{ sign }} live={live} className="nx-sign" instead={instead} />;
