/**
 * Isometric map renderer.
 *
 * Emits a single self-contained HTML document: no scripts, styles, fonts or
 * data are fetched at runtime, so the file can be opened from disk, committed,
 * or attached to a review without anything else travelling with it.
 *
 * All geometry arrives precomputed from `iso-model.ts` in grid units. The
 * runtime script projects those to screen space and handles interaction only —
 * it makes no layout decisions of its own.
 *
 * Everything themeable is expressed as a CSS custom property and applied
 * through classes rather than SVG presentation attributes, so the page follows
 * the reader's light/dark preference without any scripting.
 */

import type { IsoModel } from "./iso-model.js";

export interface RenderIsoMapOptions {
  /** Document title. Defaults to "<project> — architecture map". */
  title?: string;
  /**
   * Render for a host page's iframe rather than as a page of its own: the
   * document fills the frame and never scrolls, the header collapses to
   * floating controls, the footer is dropped, and a plain scroll wheel is left
   * to the host page — zoom is Ctrl/⌘ + scroll or pinch until the host turns
   * wheel zoom on (`{ type: "ndx-iso", wheelZoom: true }` via postMessage).
   * The host can also force the colour scheme with `theme: "light" | "dark"`,
   * and select a zone with `focus: "<zone id>"`: the map opens the area scene
   * that holds it, and selects the zone, or the block whose top face it is a
   * tile of. When the user clicks a block (or presses Enter on it) the map
   * tells the host with `{ type: "ndx-iso-select", zone: "<block id>" }`, so
   * the host can filter by that zone; selection and double-click to open are
   * unchanged. A host links a zone page to its place on the map this way, since
   * the URL hash names only an area's scene. The map answers each focus with
   * `{ type: "ndx-iso-focus", focus, found }`; a zone it does not draw clears
   * the selection. `issues: { "<zone id>": "warn" | "crit" }` puts a "!" badge on
   * each block that is, or holds, a listed zone (replacing the last set), and
   * `lit: ["<zone id>", …]` lights those blocks and dims the rest until `lit:
   * null` — the dashboard's recommendation lists drive both. Only the window
   * that frames the map steers it.
   */
  embed?: boolean;
}

/** Escape text for interpolation into HTML markup. */
function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Embed a value as JSON inside a <script> block.
 *
 * `</script` must be broken up or the parser ends the block early, and the
 * line/paragraph separators are valid JSON but invalid JavaScript string
 * literals, so both are escaped.
 */
function embedJSON(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function renderIsoMap(model: IsoModel, options: RenderIsoMapOptions = {}): string {
  const title = options.title ?? `${model.meta.project} — architecture map`;
  const embed = options.embed === true;
  const meta = model.meta;

  const areaCount = model.level === "areas" ? model.nodes.filter((n) => n.kind !== "external" && n.kind !== "infra").length : 0;
  const stats = [
    areaCount > 0 ? `${areaCount} areas · ${meta.totalZones} zones` : `${meta.shownZones} of ${meta.totalZones} zones`,
    `${meta.totalFiles.toLocaleString("en-US")} files`,
    `${meta.totalLines.toLocaleString("en-US")} lines`,
    meta.origin === "sourcevision" ? "sourcevision analysis" : "direct scan",
  ];
  if (meta.gitBranch) stats.push(esc(meta.gitBranch));

  const legend = model.kinds
    .map(
      (k) =>
        `<button class="lg" type="button" data-kind="${esc(k.id)}" aria-pressed="false">` +
        `<i style="background:${esc(k.color)}" aria-hidden="true"></i>` +
        `<span class="gl" aria-hidden="true">${esc(k.glyph)}</span>${esc(k.label)}</button>`,
    )
    .join("");

  const gaps = meta.gaps.map((g) => `<li>${esc(g)}</li>`).join("");

  const omitted =
    meta.omittedZones.length > 0
      ? `<p class="note">${meta.omittedZones.length} smaller zones are not drawn: ` +
        `${esc(meta.omittedZones.slice(0, 12).join(", "))}` +
        `${meta.omittedZones.length > 12 ? ", …" : ""}. Raise <code>--max-nodes</code> to include them.</p>`
      : "";

  const weightToggle = meta.hasCalls
    ? `<button type="button" id="weight" aria-pressed="false" title="Weight connectors by runtime calls instead of imports">Weight: imports</button>`
    : "";

  return `<!doctype html>
<html lang="en"${embed ? ' class="embed"' : ""}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>
${STYLES}
</style>
</head>
<body>
<a class="skip" href="#dossier">Skip to details panel</a>
<header class="top">
  <div class="ttl">
    <h1>${esc(meta.project)}</h1>
    <nav class="crumbs" id="crumbs" aria-label="Map level" hidden></nav>
    <p>${stats.map((s) => `<span>${s}</span>`).join("")}</p>
  </div>
  <div class="tools">
    ${weightToggle}
    <button type="button" id="zout" aria-label="Zoom out">&minus;</button>
    <button type="button" id="zin" aria-label="Zoom in">+</button>
    <button type="button" id="fit">Reset view</button>
  </div>
</header>

<main class="wrap">
  <section class="stage" id="stage" aria-label="Isometric architecture map">
    <svg id="iso" role="img" aria-label="Isometric map of ${esc(meta.project)} architecture zones"></svg>
    <div class="legend" role="group" aria-label="Filter by kind">${legend}</div>
    ${embed ? `<div class="zoomhint" id="zoomhint" role="status" aria-live="polite"></div>` : ""}
  </section>
  <aside class="dossier" id="dossier" aria-live="polite" tabindex="-1" aria-label="Details">
  </aside>
</main>

${embed ? "" : `<footer class="foot">
  <h2>What this map does and does not show</h2>
  <ul>${gaps}</ul>
  ${omitted}
  <p class="note">Generated ${esc(meta.analyzedAt)}${meta.gitSha ? ` at ${esc(meta.gitSha.slice(0, 8))}` : ""} by sourcevision.</p>
</footer>
`}
<script>
(function(){
"use strict";
var MODEL = ${embedJSON(model)};
var EMBED = ${embed ? "true" : "false"};
var ROOT = MODEL;
// An areas-level map carries one zone scene per area. The URL hash picks the
// scene at load, and scenes switch in the page — never by navigating, which a
// sandboxed srcdoc frame (the dashboard's) cannot do.
function sceneFromHash(){
  var id = "";
  try { id = decodeURIComponent((location.hash || "").slice(1)); } catch (e) { id = ""; }
  return id && ROOT.scenes && ROOT.scenes[id] ? id : "";
}
MODEL = sceneFromHash() ? ROOT.scenes[sceneFromHash()] : ROOT;
window.addEventListener("hashchange", function(){ switchScene(sceneFromHash()); });
window.addEventListener("popstate", function(){ switchScene(sceneFromHash()); });
${RUNTIME}
})();
</script>
</body>
</html>
`;
}

// ── Styles ──────────────────────────────────────────────────────────────────

const STYLES = `
:root{
  --bg:#12122B; --panel:#1A1940; --line:#2C2B60; --ink:#EFEFF7;
  --muted:#9B9BC4; --accent:#7FAE33; --warn:#E0A33E; --crit:#E36262;
  --chip:#232253; --chip-hover:#2C2B66;
  --ground:#171639; --gridline:#222150;
  --wire:#4A4990; --wire-hot:#7FAE33; --seam:#C9789E; --seam-unver:#8C6076; --infra:#B0668A;
  --tag-bg:#1B1A45; --tag-ink:#EFEFF7; --tag-ink-on:#12122B;
  --body-ink:#D3D3E8;
}
@media (prefers-color-scheme: light){
  :root{
    --bg:#F4F5FA; --panel:#FFFFFF; --line:#D8DAE8; --ink:#1B1B33;
    --muted:#5C5F7A; --accent:#4E7A16; --warn:#9A6512; --crit:#B3352F;
    --chip:#EFF0F7; --chip-hover:#E3E5F2;
    --ground:#E7E9F5; --gridline:#D2D5E8;
    --wire:#8E93BC; --wire-hot:#4E7A16; --seam:#A2416C; --seam-unver:#B98BA0; --infra:#8E4467;
    --tag-bg:#FFFFFF; --tag-ink:#1B1B33; --tag-ink-on:#FFFFFF;
    --body-ink:#33344F;
  }
}
:root[data-theme="dark"]{
  --bg:#12122B; --panel:#1A1940; --line:#2C2B60; --ink:#EFEFF7;
  --muted:#9B9BC4; --accent:#7FAE33; --warn:#E0A33E; --crit:#E36262;
  --chip:#232253; --chip-hover:#2C2B66;
  --ground:#171639; --gridline:#222150;
  --wire:#4A4990; --wire-hot:#7FAE33; --seam:#C9789E; --seam-unver:#8C6076; --infra:#B0668A;
  --tag-bg:#1B1A45; --tag-ink:#EFEFF7; --tag-ink-on:#12122B;
  --body-ink:#D3D3E8;
}
:root[data-theme="light"]{
  --bg:#F4F5FA; --panel:#FFFFFF; --line:#D8DAE8; --ink:#1B1B33;
  --muted:#5C5F7A; --accent:#4E7A16; --warn:#9A6512; --crit:#B3352F;
  --chip:#EFF0F7; --chip-hover:#E3E5F2;
  --ground:#E7E9F5; --gridline:#D2D5E8;
  --wire:#8E93BC; --wire-hot:#4E7A16; --seam:#A2416C; --seam-unver:#B98BA0; --infra:#8E4467;
  --tag-bg:#FFFFFF; --tag-ink:#1B1B33; --tag-ink-on:#FFFFFF;
  --body-ink:#33344F;
}
*{box-sizing:border-box}
body{
  margin:0; background:var(--bg); color:var(--ink);
  font:15px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Helvetica,Arial,sans-serif;
}
h1,h2,h3,h4{margin:0;font-weight:650;letter-spacing:-0.01em}
code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.88em}

.skip{
  position:absolute;left:-9999px;top:0;z-index:10;padding:.5rem .8rem;
  background:var(--panel);color:var(--ink);border:1px solid var(--accent);border-radius:0 0 6px 0;
}
.skip:focus{left:0}

.top{
  display:flex;align-items:center;justify-content:space-between;gap:1rem;flex-wrap:wrap;
  padding:.85rem 1.15rem;border-bottom:1px solid var(--line);background:var(--panel);
}
.ttl h1{font-size:1.12rem}
.crumbs{font-size:.86rem;margin-top:.15rem}
.crumbs a,.dossier .body a{color:var(--ink);text-decoration:underline}
.crumbs span{color:var(--muted)}
.dossier .open{margin:.7rem 0 .2rem;background:var(--chip);color:var(--ink);border:1px solid var(--line);border-radius:6px;padding:.45rem .8rem;font:inherit;font-size:.84rem;cursor:pointer}
.dossier .open:hover{background:var(--chip-hover)}
.dossier .acts{display:flex;gap:.4rem;flex-wrap:wrap}
.ttl p{margin:.2rem 0 0;color:var(--muted);font-size:.82rem;display:flex;gap:.5rem;flex-wrap:wrap}
.ttl p span:not(:last-child)::after{content:" ·";color:var(--line)}
.tools{display:flex;gap:.4rem}
.tools button,.lg{
  background:var(--chip);color:var(--ink);border:1px solid var(--line);border-radius:6px;
  padding:.4rem .7rem;font:inherit;font-size:.82rem;cursor:pointer;
}
.tools button:hover,.lg:hover{background:var(--chip-hover)}
.tools button[aria-pressed="true"]{border-color:var(--accent)}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}

.wrap{display:grid;grid-template-columns:minmax(0,1fr) 360px;min-height:calc(100vh - 60px)}
@media (max-width:1020px){.wrap{grid-template-columns:1fr}}

.stage{position:relative;overflow:hidden;cursor:grab;touch-action:none}
.stage.dragging{cursor:grabbing}
.stage svg{display:block;width:100%;height:100%;min-height:60vh}
.node,.edge{cursor:pointer}
.node polygon,.edge polyline{transition:opacity .12s ease}

/* Themed scene chrome — set here rather than as SVG attributes so the map
   follows the reader's colour-scheme preference with no scripting. */
.ground{fill:var(--ground);stroke:var(--gridline);stroke-width:1}
.grid{stroke:var(--gridline);stroke-width:1}
.wire{stroke:var(--wire);fill:none;stroke-linejoin:round;stroke-linecap:round}
.wire.hot{stroke:var(--wire-hot)}
/* Declared, not inferred: a different hue so nobody reads a human assertion
   as something the analysis proved. */
.wire.seam{stroke:var(--seam)}
/* A declaration the call graph does not support draws thinner and fainter, and
   carries a sparser dash — never colour alone. */
.wire.seam.unver{stroke:var(--seam-unver);stroke-width:1.2}
.wire.infra{stroke:var(--infra)}
.tagbox{fill:var(--tag-bg)}
.tagtext{fill:var(--tag-ink)}

.legend{
  position:absolute;left:.9rem;bottom:.9rem;display:flex;flex-wrap:wrap;gap:.35rem;
  max-width:calc(100% - 1.8rem);
}
.lg{display:inline-flex;align-items:center;gap:.4rem;background:var(--panel)}
.lg i{width:11px;height:11px;border-radius:2px;display:block}
.lg .gl{font-size:.78rem;color:var(--muted);width:.9em;text-align:center}
.lg[aria-pressed="true"]{border-color:var(--accent);font-weight:650}
.lg .ct{font-size:.72rem;color:var(--muted);font-variant-numeric:tabular-nums;padding:0 .35rem;border-radius:999px;background:var(--chip)}

.dossier{
  border-left:1px solid var(--line);background:var(--panel);
  padding:1.1rem 1.15rem;overflow-y:auto;max-height:calc(100vh - 60px);
}
@media (max-width:1020px){.dossier{border-left:0;border-top:1px solid var(--line);max-height:none}}
.dossier h3{font-size:1.05rem;margin:.15rem 0 .1rem}
.dossier h4{
  font-size:.72rem;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);
  margin:1.1rem 0 .35rem;
}
.dossier .sub{color:var(--muted);font-size:.84rem}
.dossier .body{margin:.6rem 0 0;font-size:.9rem;color:var(--body-ink)}
.dossier ul{margin:.3rem 0 0;padding-left:1.05rem;font-size:.86rem;color:var(--body-ink)}
.dossier li{margin:.22rem 0}
.dossier ul.files{list-style:none;padding-left:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.78rem}
.dossier ul.files li{overflow-wrap:anywhere;color:var(--muted)}
.dossier ul.files a{color:var(--muted)}
.kind{display:inline-flex;align-items:center;gap:.4rem;font-size:.75rem;color:var(--muted)}
.kind i{width:10px;height:10px;border-radius:2px;display:block}

.mx{display:flex;flex-wrap:wrap;gap:.4rem;margin-top:.7rem}
.mx span{
  background:var(--chip);border:1px solid var(--line);border-radius:5px;
  padding:.2rem .45rem;font-size:.75rem;color:var(--muted);
}
.mx b{color:var(--ink);font-weight:600}
.risk-at-risk{color:var(--warn)}
.risk-critical,.risk-catastrophic{color:var(--crit)}
.sev-warning{color:var(--warn)}
.sev-critical{color:var(--crit)}
/* The host's marks: a "!" on blocks with issues, and the blocks a hovered recommendation names. */
.issue-badge circle{fill:var(--warn);stroke:var(--bg);stroke-width:1.5}
.issue-badge.crit circle{fill:var(--crit)}
.issue-badge text{fill:#fff}
.node.lit{opacity:1;filter:drop-shadow(0 0 6px var(--warn))}
.node.unlit{opacity:.18}
.link,.wirelink{
  background:none;border:0;padding:0;color:var(--accent);font:inherit;font-size:.86rem;
  cursor:pointer;text-align:left;text-decoration:underline;text-underline-offset:2px;
}
.wirelink{font-size:.78rem;color:var(--muted)}

.foot{border-top:1px solid var(--line);padding:1.1rem 1.15rem 2rem;background:var(--panel)}
.foot h2{font-size:.78rem;text-transform:uppercase;letter-spacing:.07em;color:var(--muted)}
.foot ul{margin:.5rem 0 0;padding-left:1.05rem;max-width:75ch;font-size:.86rem;color:var(--body-ink)}
.foot li{margin:.3rem 0}
.note{color:var(--muted);font-size:.8rem;max-width:75ch;margin:.8rem 0 0}

/* ── Embedded in a host page's frame ─────────────────────────────────────
   The document is exactly the frame: nothing scrolls but the details panel.
   The header's title and stats belong to the host, so only the level crumbs
   and the camera tools remain, floating over the map. */
.embed,.embed body{height:100%;overflow:hidden}
.embed body{position:relative;font-size:14px}
.embed .top{
  position:absolute;top:0;left:0;right:0;z-index:2;
  padding:.6rem .7rem;border:0;background:none;pointer-events:none;align-items:flex-start;
}
.embed .top > *{pointer-events:auto}
.embed .ttl h1,.embed .ttl p{display:none}
.embed .crumbs{
  margin:0;padding:.3rem .6rem;border:1px solid var(--line);border-radius:8px;
  background:var(--panel);box-shadow:0 1px 2px rgba(0,0,0,.06);
}
.embed .crumbs[hidden]{display:none}
.embed .tools{margin-left:auto}
.embed .tools button{background:var(--panel);box-shadow:0 1px 2px rgba(0,0,0,.06)}
.embed .wrap{height:100%;min-height:0;grid-template-columns:minmax(0,1fr) 300px}
.embed .top{right:300px}
.embed .stage svg{min-height:0}
.embed .dossier{height:100%;max-height:none;overscroll-behavior:contain;font-size:.95em}
.embed .legend{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;left:.7rem;bottom:.7rem;max-width:calc(100% - 1.4rem)}
.embed .legend::-webkit-scrollbar{display:none}
.embed .lg{flex:none}
.zoomhint{
  position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:3;
  padding:.5rem .9rem;border-radius:999px;background:rgba(18,18,43,.82);color:#fff;
  font-size:.86rem;font-weight:600;pointer-events:none;opacity:0;transition:opacity .15s ease;
}
.zoomhint.on{opacity:1}
/* Nothing selected: no panel, the map takes the whole frame. */
.embed.idle .wrap{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr)}
.embed.idle .dossier{display:none}
.embed.idle .top{right:0}
/* Narrow frame: map over a short, scrolling details strip. */
@media (max-width:760px){
  .embed .wrap{grid-template-columns:1fr;grid-template-rows:minmax(0,1fr) minmax(0,34%)}
  .embed .top{right:0}
  .embed .dossier{height:auto;border-left:0;border-top:1px solid var(--line);padding:.8rem .9rem}
}

@media (prefers-reduced-motion: reduce){
  *{transition:none !important;animation:none !important;scroll-behavior:auto !important}
}
`;

// ── Runtime ─────────────────────────────────────────────────────────────────

/**
 * Browser runtime. Written without template literals so it can sit inside the
 * TypeScript template literal above without escaping games, and without modern
 * syntax so the emitted file opens in whatever browser the reader has.
 */
const RUNTIME = `
var NS = "http://www.w3.org/2000/svg";
var CELL = 19, CX = 0.866, CY = 0.5, CZ = 0.62;
var NODES = MODEL.nodes, EDGES = MODEL.edges, B = MODEL.bounds;
var COLOR = {}, LABEL = {}, GLYPH = {};
MODEL.kinds.forEach(function(k){ COLOR[k.id] = k.color; LABEL[k.id] = k.label; GLYPH[k.id] = k.glyph; });
// Zone id to "warn" | "crit" (badges) and zone ids lit by the host; see paintMarks.
var ISSUES = {}, LIT = null;
var BY = {}; NODES.forEach(function(n){ BY[n.id] = n; });
function renderCrumbs(){
  var crumbs = document.getElementById("crumbs");
  if (!crumbs) return;
  if (!MODEL.scene) { crumbs.hidden = true; crumbs.innerHTML = ""; return; }
  crumbs.hidden = false;
  crumbs.innerHTML = '<a href="#" data-scene="">All areas</a> <span>&rsaquo;</span> <b>' + esc(MODEL.scene.name) + '</b>';
  var back = crumbs.querySelector("[data-scene]");
  if (back) back.addEventListener("click", function(ev){ ev.preventDefault(); openScene(""); });
}
renderCrumbs();

/**
 * A declared seam the call graph was checked against and did not support.
 * False for a seam nobody could check — "not checked" is not "unsupported",
 * and drawing them the same way would invent a finding.
 */
function unverifiedSeam(e){
  return !!(e.seam && e.seam.verification && e.seam.verification.status === "unverified");
}
var UNVERIFIED = EDGES.filter(unverifiedSeam).length;
var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function P(u, v, z){ return [(u - v) * CX * CELL, ((u + v) * CY - (z || 0) * CZ) * CELL]; }
function pts(a){ return a.map(function(p){ return p[0].toFixed(1) + "," + p[1].toFixed(1); }).join(" "); }
function el(t, attrs){
  var e = document.createElementNS(NS, t);
  for (var k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) e.setAttribute(k, attrs[k]);
  return e;
}
function shade(hex, amt){
  var n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  function f(c){
    c = Math.round(amt < 0 ? c * (1 + amt) : c + (255 - c) * amt);
    return Math.max(0, Math.min(255, c));
  }
  return "#" + ((1 << 24) + (f(r) << 16) + (f(g) << 8) + f(b)).toString(16).slice(1);
}
function esc(s){
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function num(n){ return Number(n).toLocaleString("en-US"); }
function edgeWeight(e){ return byCalls ? e.calls : e.weight; }

/* ---------- scene ---------- */
var svg = document.getElementById("iso");
var defs = el("defs");
["wire", "wirehot"].forEach(function(name){
  var m = el("marker", {
    id: name, viewBox: "0 0 10 10", refX: "8", refY: "5",
    markerWidth: "5", markerHeight: "5", orient: "auto-start-reverse"
  });
  var path = el("path", { d: "M0,1 L9,5 L0,9 z" });
  path.setAttribute("class", name === "wire" ? "arrow" : "arrow hot");
  path.style.fill = name === "wire" ? "var(--wire)" : "var(--wire-hot)";
  m.appendChild(path);
  defs.appendChild(m);
});
svg.appendChild(defs);


/* ---------- in-place expansion ---------- */
// Any block with drawn children can be expanded where it stands: areas (their
// zones), zones (their sub-zones), and so on down. The block becomes a flat
// frame carrying its own precomputed scene, composed recursively so a frame is
// as big as everything expanded inside it; its column and row grow to fit and
// the rest of the grid keeps its place. Area nodes are renamed "area:<id>" so
// they cannot collide with a zone of the same id. Connectors between nodes at
// different depths come from leaf-level edges lifted to the deepest visible
// node at each end, drawn as arcs where no ground route already shows them.
var EXPANDED = {};
var FRAME_PAD = 1.5, FRAME_H = 0.3;
function isAreaMap(){ return MODEL.level === "areas" && !!ROOT.scenes; }
function copy(o){ var r = {}; for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) r[k] = o[k]; return r; }
function sceneFor(n){
  if (n.kind === "external" || n.kind === "infra") return null;
  if (n.areaId) return ROOT.scenes ? ROOT.scenes[n.areaId] : null;
  return ROOT.zoneScenes ? ROOT.zoneScenes[n.id] || null : null;
}
function expandable(n){ return !!sceneFor(n); }

function composeLevel(model, isRoot){
  var rename = {};
  var base = model.nodes.map(function(n){
    var c = copy(n);
    if (isRoot && isAreaMap() && ROOT.scenes[n.id]) { c.areaId = n.id; c.id = "area:" + n.id; rename[n.id] = c.id; }
    return c;
  });
  var subs = {};
  base.forEach(function(n){
    var sc = EXPANDED[n.id] ? sceneFor(n) : null;
    if (sc) subs[n.id] = composeLevel(sc, false);
  });
  function footprint(n){
    var sub = subs[n.id];
    return sub ? { w: sub.bounds.uMax + 2 * FRAME_PAD, d: sub.bounds.vMax + 2 * FRAME_PAD } : { w: n.w, d: n.d };
  }
  function axis(key, startKey, lenKey){
    var m = {};
    base.forEach(function(n){
      var e = m[n[key]] || (m[n[key]] = { start: n[startKey], oldLen: 0, newLen: 0 });
      e.start = Math.min(e.start, n[startKey]);
      e.oldLen = Math.max(e.oldLen, n[lenKey]);
      e.newLen = Math.max(e.newLen, footprint(n)[lenKey]);
    });
    var list = Object.keys(m).map(function(c){ return m[c]; }).sort(function(a, b){ return a.start - b.start; });
    var shift = 0;
    list.forEach(function(x){ x.newStart = x.start + shift; shift += x.newLen - x.oldLen; });
    return list;
  }
  var cols = axis("col", "u", "w"), rows = axis("row", "v", "d");
  function mapAxis(x, list){
    var prev = null;
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      if (x < c.start) break;
      if (x <= c.start + c.oldLen) return c.newStart + (c.oldLen ? (x - c.start) * c.newLen / c.oldLen : 0);
      prev = c;
    }
    return prev ? prev.newStart + prev.newLen + (x - (prev.start + prev.oldLen)) : x;
  }

  var nodes = [], placed = {}, inner = [], innerEdges = [];
  base.forEach(function(n){
    var f = footprint(n), p = copy(n);
    p.u = mapAxis(n.u, cols); p.v = mapAxis(n.v, rows); p.w = f.w; p.d = f.d;
    placed[n.id] = { old: n, now: p };
    var sub = subs[n.id];
    if (sub) {
      p.frame = true; p.h = FRAME_H; p.tiles = null;
      var ou = p.u + FRAME_PAD, ov = p.v + FRAME_PAD;
      sub.nodes.forEach(function(z){
        var c = copy(z); c.u = z.u + ou; c.v = z.v + ov;
        c.ancestors = [n.id].concat(z.ancestors || []);
        inner.push(c);
      });
      sub.edges.forEach(function(e){
        var c = copy(e);
        c.points = (e.points || []).map(function(q){ return [q[0] + ou, q[1] + ov]; });
        innerEdges.push(c);
      });
    }
    nodes.push(p);
  });

  function snap(q, geo){
    var o = geo.old, n = geo.now;
    return [n.u + (q[0] - o.u) * (o.w ? n.w / o.w : 1), n.v + (q[1] - o.v) * (o.d ? n.d / o.d : 1)];
  }
  var edges = [];
  model.edges.forEach(function(e){
    var c = copy(e);
    c.from = rename[e.from] || e.from; c.to = rename[e.to] || e.to;
    // A connector touching an expanded node is replaced by leaf-level arcs.
    if (!e.seam && !e.infra && (subs[c.from] || subs[c.to])) return;
    var src = e.points, out = src.map(function(q){ return [mapAxis(q[0], cols), mapAxis(q[1], rows)]; });
    var last = src.length - 1, gf = placed[c.from], gt = placed[c.to];
    // Endpoints follow their block's face; the adjacent segment stays orthogonal.
    if (gf && last > 0) {
      out[0] = snap(src[0], gf);
      if (src[0][1] === src[1][1]) out[1][1] = out[0][1]; else if (src[0][0] === src[1][0]) out[1][0] = out[0][0];
    }
    if (gt && last > 0) {
      out[last] = snap(src[last], gt);
      if (src[last][1] === src[last - 1][1]) out[last - 1][1] = out[last][1];
      else if (src[last][0] === src[last - 1][0]) out[last - 1][0] = out[last][0];
    }
    c.points = out;
    edges.push(c);
  });

  nodes = nodes.concat(inner);
  edges = edges.concat(innerEdges);
  var uM = 1, vM = 1;
  nodes.forEach(function(n){ uM = Math.max(uM, n.u + n.w); vM = Math.max(vM, n.v + n.d); });
  return { nodes: nodes, edges: edges, bounds: { uMin: 0, uMax: uM, vMin: 0, vMax: vM } };
}

function compose(){
  var S = composeLevel(MODEL, true);
  var shown = {}, routed = {};
  S.nodes.forEach(function(n){ if (!n.frame) shown[n.id] = true; });
  S.edges.forEach(function(e){ routed[e.from + "\u0001" + e.to] = true; });
  var parents = ROOT.parents || {};
  function lift(id){
    var cur = id, guard = 0;
    while (cur && !shown[cur] && guard++ < 24) cur = parents[cur];
    return cur && shown[cur] ? cur : null;
  }
  var arcs = {};
  (ROOT.leafEdges || []).forEach(function(x){
    var from = lift(x.from), to = lift(x.to);
    if (!from || !to || from === to || routed[from + "\u0001" + to]) return;
    var k = from + "\u0001" + to;
    var a = arcs[k] || (arcs[k] = { from: from, to: to, weight: 0, calls: 0, back: false, arc: true, points: [] });
    a.weight += x.weight;
  });
  for (var ak in arcs) if (Object.prototype.hasOwnProperty.call(arcs, ak)) S.edges.push(arcs[ak]);
  return S;
}

/** True when node n sits (at any depth) on the frame with id frameId. */
function within(n, frameId){ return !!(n && n.ancestors && n.ancestors.indexOf(frameId) !== -1); }

function toggleExpand(id){
  EXPANDED[id] = !EXPANDED[id];
  if (!EXPANDED[id]) {
    // Collapsing a node forgets what was expanded inside it.
    for (var k in EXPANDED) if (EXPANDED[k] && BY[k] && within(BY[k], id)) EXPANDED[k] = false;
  }
  build();
  curEdge = null;
  curNode = BY[id] ? id : null;
  refresh(false);
}

var camera = el("g", { id: "camera" });
svg.appendChild(camera);
var gGround = el("g"), gEdge = el("g"), gBlock = el("g"), gArc = el("g"), gTag = el("g");
camera.appendChild(gGround); camera.appendChild(gEdge);
camera.appendChild(gBlock); camera.appendChild(gArc); camera.appendChild(gTag);

var uMin, uMax, vMin, vMax, minX, maxX, minY, maxY;
var edgeEls = [], blockEls = {};
function clearGroup(g){ while (g.firstChild) g.removeChild(g.firstChild); }

/** Draw the composed scene: ground, connectors, blocks, and the viewBox. */
function build(){
[gGround, gEdge, gBlock, gArc, gTag].forEach(clearGroup);
var S = compose();
NODES = S.nodes; EDGES = S.edges; B = S.bounds;
BY = {}; NODES.forEach(function(n){ BY[n.id] = n; });
uMin = B.uMin - 3; uMax = B.uMax + 3; vMin = B.vMin - 3; vMax = B.vMax + 5;
var ground = el("polygon", {
  points: pts([P(uMin, vMin, 0), P(uMax, vMin, 0), P(uMax, vMax, 0), P(uMin, vMax, 0)])
});
ground.setAttribute("class", "ground");
gGround.appendChild(ground);
for (var gu = uMin; gu <= uMax; gu += 4) {
  var lineU = el("line", {
    x1: P(gu, vMin, 0)[0], y1: P(gu, vMin, 0)[1],
    x2: P(gu, vMax, 0)[0], y2: P(gu, vMax, 0)[1]
  });
  lineU.setAttribute("class", "grid");
  gGround.appendChild(lineU);
}
for (var gv = vMin; gv <= vMax; gv += 3) {
  var lineV = el("line", {
    x1: P(uMin, gv, 0)[0], y1: P(uMin, gv, 0)[1],
    x2: P(uMax, gv, 0)[0], y2: P(uMax, gv, 0)[1]
  });
  lineV.setAttribute("class", "grid");
  gGround.appendChild(lineV);
}

/* ---------- edges ---------- */
// Each edge gets a fat transparent hit line under the visible one: a 2-4px
// stroke is close to unclickable, and the connectors carry real information.
// They are deliberately NOT in the tab order — a large map has hundreds, which
// would bury the blocks. Keyboard users reach every edge from the panel of
// either zone it touches.
edgeEls = [];
EDGES.forEach(function(e, index){
  var projected = e.points.map(function(q){ return P(q[0], q[1], 0); });
  var from = BY[e.from], to = BY[e.to];
  var unver = unverifiedSeam(e);
  var kindWord = e.seam
    ? (unver ? "Unverified runtime seam: " : "Runtime seam: ")
    : (e.infra ? "Uses infrastructure: " : "Dependency: ");
  var relation = e.seam ? " calls back into " : (e.infra ? " talks to " : " imports ");
  var g = el("g", {
    "class": "edge", tabindex: "-1", role: "button",
    "aria-label": kindWord + (from ? from.name : e.from) + relation +
      (to ? to.name : e.to) +
      (e.seam
        ? (unver ? ", declared but no supporting calls in the call graph" : "")
        : (e.infra ? "" : ", " + e.weight + " references"))
  });
  var hit, line;
  if (e.arc && from && to) {
    // Lifted arc between block tops, drawn above the blocks: these zone-level
    // connectors have no ground route, and would hide behind blocks otherwise.
    var a = P(from.u + from.w / 2, from.v + from.d / 2, from.h), b = P(to.u + to.w / 2, to.v + to.d / 2, to.h);
    var dist = Math.sqrt((a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1]));
    var d = "M" + a[0].toFixed(1) + "," + a[1].toFixed(1) + " Q" + ((a[0] + b[0]) / 2).toFixed(1) + "," +
      (Math.min(a[1], b[1]) - 30 - dist * 0.25).toFixed(1) + " " + b[0].toFixed(1) + "," + b[1].toFixed(1);
    hit = el("path", { d: d, fill: "none", stroke: "transparent", "stroke-width": "14", "stroke-linecap": "round" });
    line = el("path", { d: d, fill: "none", "marker-end": "url(#wire)" });
  } else {
    hit = el("polyline", {
      points: pts(projected), fill: "none", stroke: "transparent",
      "stroke-width": "14", "stroke-linejoin": "round", "stroke-linecap": "round"
    });
    line = el("polyline", { points: pts(projected), "marker-end": "url(#wire)" });
  }
  line.setAttribute("class", "wire" + (e.seam ? " seam" : "") + (unver ? " unver" : "") +
    (e.infra ? " infra" : ""));
  // Dash pattern, not just hue: an unsupported claim has to read as different
  // for anyone who cannot separate the two pinks.
  if (e.seam) line.setAttribute("stroke-dasharray", unver ? "1 8" : "2 5");
  else if (e.infra) line.setAttribute("stroke-dasharray", "10 4");
  else if (e.back) line.setAttribute("stroke-dasharray", "7 6");
  g.appendChild(hit); g.appendChild(line);
  (e.arc ? gArc : gEdge).appendChild(g);
  edgeEls.push({ e: e, g: g, node: line });

  g.addEventListener("click", function(ev){
    if (dragMoved) return;
    ev.stopPropagation();
    lastPick = Date.now();
    selectEdge(index);
  });
});

/* ---------- blocks ---------- */
// Painter's algorithm: ascending (u+v) draws far boxes before near ones.
// Frames first: they are flat and their zones stand on them.
var order = NODES.slice().sort(function(x, y){
  return (x.frame ? 0 : 1) - (y.frame ? 0 : 1) || (x.u + x.v) - (y.u + y.v);
});
blockEls = {};
order.forEach(function(n){
  var base = COLOR[n.kind] || "#6F7BA6";
  var g = el("g", {
    "class": "node", tabindex: "0", role: "button",
    "aria-label": n.name + ", " + (LABEL[n.kind] || n.kind) + ", " + n.sub
  });
  var u = n.u, v = n.v, w = n.w, d = n.d, h = n.h;
  var faceL = el("polygon", {
    points: pts([P(u, v + d, h), P(u + w, v + d, h), P(u + w, v + d, 0), P(u, v + d, 0)]),
    fill: shade(base, -0.42)
  });
  var faceR = el("polygon", {
    points: pts([P(u + w, v, h), P(u + w, v + d, h), P(u + w, v + d, 0), P(u + w, v, 0)]),
    fill: shade(base, -0.24)
  });
  var top = el("polygon", {
    points: pts([P(u, v, h), P(u + w, v, h), P(u + w, v + d, h), P(u, v + d, h)]),
    fill: base, stroke: shade(base, 0.28), "stroke-width": "1"
  });
  g.appendChild(faceL); g.appendChild(faceR); g.appendChild(top);
  if (n.frame) {
    // An expanded area: a low platform with a dashed rim under its zones.
    top.setAttribute("fill", shade(base, -0.62));
    top.setAttribute("fill-opacity", "0.55");
    top.setAttribute("stroke", shade(base, 0.15));
    top.setAttribute("stroke-dasharray", "5 4");
    g.setAttribute("class", "node frame");
  }
  // Sub-zones: tiles on the top face, alternating tints so neighbours read
  // apart, each with a title for hover. Not focusable — the dossier lists them.
  var tileEls = [];
  (n.tiles || []).forEach(function(t, i){
    var tu = u + t.u, tv = v + t.v;
    var tile = el("polygon", {
      points: pts([P(tu, tv, h), P(tu + t.w, tv, h), P(tu + t.w, tv + t.d, h), P(tu, tv + t.d, h)]),
      fill: shade(base, i % 2 ? 0.14 : 0.04), stroke: shade(base, -0.3), "stroke-width": "0.8"
    });
    tile.setAttribute("class", "tile");
    tileEls.push({ el: tile, kind: nestedKind(n, t.id), fill: tile.getAttribute("fill") });
    var tt = el("title");
    tt.textContent = t.name + " \u00b7 " + num(t.files) + " files";
    tile.appendChild(tt);
    g.appendChild(tile);
  });
  gBlock.appendChild(g);

  // A frame's label sits at its far corner, clear of the zones on it.
  var cTop = n.frame ? P(u + 1.4, v + 0.6, h) : P(u + w / 2, v + d / 2, h);
  var tagY = cTop[1] - 28, tagX = cTop[0];
  var label = n.name.toUpperCase();
  var glyph = GLYPH[n.kind] || "";
  var tw = Math.max(74, label.length * 8.4 + 34), th = 22;
  var tg = el("g", { "class": "node", tabindex: "-1", "aria-hidden": "true" });
  tg.appendChild(el("line", {
    x1: tagX, y1: tagY + th / 2, x2: cTop[0], y2: cTop[1],
    stroke: shade(base, 0.1), "stroke-width": "1.3", "stroke-dasharray": "3 3"
  }));
  var rect = el("rect", {
    x: tagX - tw / 2, y: tagY - th / 2, width: tw, height: th, rx: "3",
    stroke: base, "stroke-width": "1.5"
  });
  rect.setAttribute("class", "tagbox");
  tg.appendChild(rect);
  // Kind is carried by a glyph as well as the swatch colour, so the map still
  // reads for anyone who cannot separate the hues.
  var mark = el("text", {
    x: tagX - tw / 2 + 11, y: tagY, "text-anchor": "middle", "dominant-baseline": "central",
    "font-family": "ui-sans-serif,system-ui,sans-serif", "font-size": "10"
  });
  mark.setAttribute("class", "tagtext");
  mark.style.fill = base;
  mark.textContent = glyph;
  tg.appendChild(mark);
  var t = el("text", {
    x: tagX + 9, y: tagY, "text-anchor": "middle", "dominant-baseline": "central",
    "font-family": "ui-sans-serif,system-ui,sans-serif",
    "font-size": "11", "font-weight": "600", "letter-spacing": "0.04em"
  });
  t.setAttribute("class", "tagtext");
  t.textContent = label;
  tg.appendChild(t);
  // The host's issue mark, at the tag's top-right corner; paintMarks shows it.
  var badge = el("g", { "class": "issue-badge", display: "none" });
  var bx = tagX + tw / 2, by = tagY - th / 2;
  badge.appendChild(el("circle", { cx: bx, cy: by, r: "8" }));
  var bang = el("text", {
    x: bx, y: by, "text-anchor": "middle", "dominant-baseline": "central",
    "font-family": "ui-sans-serif,system-ui,sans-serif", "font-size": "11", "font-weight": "700"
  });
  bang.textContent = "!";
  badge.appendChild(bang);
  tg.appendChild(badge);
  gTag.appendChild(tg);

  blockEls[n.id] = { g: g, tag: tg, rect: rect, text: t, top: top, base: base, tiles: tileEls, badge: badge };

  // Only "click" — listening on pointerup as well fires pick twice per press.
  function pick(ev){
    if (dragMoved) return;
    ev.stopPropagation();
    lastPick = Date.now();
    selectNode(n.id);
    tellHostSelected(n.id);
  }
  g.addEventListener("click", pick);
  tg.addEventListener("click", pick);
  if (expandable(n)) {
    g.addEventListener("dblclick", function(ev){ ev.stopPropagation(); toggleExpand(n.id); });
    tg.addEventListener("dblclick", function(ev){ ev.stopPropagation(); toggleExpand(n.id); });
  }
  g.addEventListener("keydown", function(ev){
    if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); selectNode(n.id); tellHostSelected(n.id); }
  });
});

/* ---------- viewBox ---------- */
var xs = [], ys = [];
[[uMin, vMin], [uMax, vMin], [uMax, vMax], [uMin, vMax]].forEach(function(q){
  var p = P(q[0], q[1], 0); xs.push(p[0]); ys.push(p[1]);
});
NODES.forEach(function(n){
  var p = P(n.u + n.w / 2, n.v + n.d / 2, n.h); ys.push(p[1] - 46);
});
minX = Math.min.apply(null, xs) - 20; maxX = Math.max.apply(null, xs) + 20;
minY = Math.min.apply(null, ys) - 14; maxY = Math.max.apply(null, ys) + 20;
svg.setAttribute("viewBox", minX + " " + minY + " " + (maxX - minX) + " " + (maxY - minY));
svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
}
build();

/* ---------- detail panel ---------- */
var dossier = document.getElementById("dossier");
function introHtml(){ return (
  '<h3>' + esc(MODEL.meta.project) + '</h3>' +
  '<div class="sub">' + (MODEL.level === "areas"
    ? num(NODES.filter(function(n){ return n.tiles; }).length) + ' areas &middot; ' + num(MODEL.meta.totalZones) + ' zones &middot; '
    : num(MODEL.meta.shownZones) + ' zones &middot; ') +
  (MODEL.meta.origin === "sourcevision" ? 'from sourcevision analysis' : 'from a direct scan') + '</div>' +
  (MODEL.level === "areas"
    ? '<div class="body">Each block is an <b>area</b>: a group of zones that belong together. The tiles on ' +
      'top are its zones, sized by file count. Lines are imports between areas. Expand an area to see its ' +
      'zones and the imports between them, in place.</div>'
    : '') +
  (MODEL.scene
    ? '<div class="body">The zones of <b>' + esc(MODEL.scene.name) + '</b>. Imports to other areas are not drawn here; ' +
      '<a href="#" data-scene="">all areas</a> shows them.</div>'
    : '') +
  (MODEL.level === "areas" ? '' :
  '<div class="body">Each block is a zone of the codebase. Footprint scales with file count and ' +
  'height with line count, so the tall wide blocks are where the code actually is. Colour and glyph ' +
  'show what the zone mostly does. Solid lines are import dependencies pointing from the importer ' +
  'to what it imports; dashed lines run backwards through the layering and mark a dependency cycle.</div>') +
  '<h4>Try this</h4><ul>' +
  (MODEL.level === "areas"
    ? '<li>Double-click an area (or click it, then <b>Expand here</b>) to open its zones in place; ' +
      'zones with tiles on top open the same way, as deep as the analysis goes. ' +
      '<b>Open on its own</b> shows one area by itself.</li>'
    : '<li>Click a block to see its files and cross-zone edges.</li>') +
  '<li>Click a connector, or a reference count in a panel, to inspect one dependency.</li>' +
  (MODEL.meta.seamCount || MODEL.meta.infraCount
    ? '<li>Pink connectors are <b>declared</b>, not inferred: runtime seams and infrastructure ' +
      'that no import can show. They are assertions from <code>.n-dx.json</code> or IaC.</li>'
    : '') +
  (UNVERIFIED
    ? '<li>' + UNVERIFIED + ' declared ' + (UNVERIFIED === 1 ? 'seam is' : 'seams are') +
      ' <b>unverified</b> &mdash; drawn faint with a sparse dash. The call graph shows no call to ' +
      'the callbacks they name, so the declaration is likely stale. Click one to see which.</li>'
    : '') +
  '<li>Use the legend to isolate one kind of zone.</li>' +
  '<li>Drag to pan, scroll to zoom, <b>Reset view</b> to recentre. <b>Esc</b> clears.</li>' +
  '</ul>'); }

/** Index of the edge joining two zones, or -1. */
function edgeIndex(fromId, toId){
  for (var i = 0; i < EDGES.length; i++) {
    if (EDGES[i].from === fromId && EDGES[i].to === toId) return i;
  }
  return -1;
}

function linkList(items, selfId, incoming){
  if (!items.length) return '<p class="sub">None.</p>';
  return '<ul>' + items.map(function(l){
    var idx = incoming ? edgeIndex(l.id, selfId) : edgeIndex(selfId, l.id);
    var count = '<span class="sub">&times;' + num(l.weight) + '</span>';
    if (idx >= 0) {
      count = '<button type="button" class="wirelink" data-edge="' + idx +
        '" title="Inspect this dependency">&times;' + num(l.weight) + '</button>';
    }
    return '<li><button type="button" class="link" data-goto="' + esc(l.id) + '">' +
      esc(l.name) + '</button> ' + count + '</li>';
  }).join("") + '</ul>';
}

function renderNode(n){
  var color = COLOR[n.kind] || "#6F7BA6";
  var h = '<div class="kind"><i style="background:' + esc(color) + '"></i>' +
    esc(GLYPH[n.kind] || "") + ' ' + esc(n.stage) + ' &middot; ' + esc(LABEL[n.kind] || n.kind) + '</div>';
  h += '<h3>' + esc(n.name) + '</h3>';
  h += '<div class="sub">' + esc(n.sub) + '</div>';
  if (expandable(n)) {
    h += '<div class="acts"><button type="button" class="open" data-expand="' + esc(n.id) + '">' +
      (EXPANDED[n.id] ? 'Collapse' : 'Expand here') + '</button>' +
      (n.areaId ? ' <button type="button" class="open" data-open="' + esc(n.areaId) + '">Open on its own &rarr;</button>' : '') +
      '</div>';
  }
  var parentId = n.ancestors && n.ancestors[0];
  if (parentId && BY[parentId]) {
    h += '<div class="sub">Inside <button type="button" class="link" data-goto="' + esc(parentId) + '">' +
      esc(BY[parentId].name) + '</button></div>';
  }

  if (n.kind !== "external") {
    h += '<div class="mx">' +
      '<span>cohesion <b>' + n.metrics.cohesion.toFixed(2) + '</b></span>' +
      '<span>coupling <b>' + n.metrics.coupling.toFixed(2) + '</b></span>' +
      (n.metrics.riskLevel !== "unscored"
        ? '<span class="risk-' + esc(n.metrics.riskLevel) + '">risk <b>' + esc(n.metrics.riskLevel) + '</b></span>'
        : '') +
      (n.metrics.routes ? '<span>routes <b>' + num(n.metrics.routes) + '</b></span>' : '') +
      '</div>';
  }
  if (n.body) h += '<div class="body">' + esc(n.body) + '</div>';
  if (n.mix.length) {
    h += '<h4>Contents</h4><div class="mx">' + n.mix.map(function(a){
      return '<span>' + esc(LABEL[a[0]] || a[0]) + ' <b>' + num(a[1]) + '</b></span>';
    }).join("") + '</div>';
  }
  if (n.tiles && n.tiles.length) {
    h += '<h4>Sub-zones</h4><div class="mx">' + n.tiles.map(function(t){
      return '<span>' + esc(t.name) + ' <b>' + num(t.files) + '</b></span>';
    }).join("") + '</div>';
  }
  if (n.insights.length) {
    h += '<h4>Insights</h4><ul>' + n.insights.map(function(i){
      return '<li>' + esc(i) + '</li>';
    }).join("") + '</ul>';
  }
  if (n.findings.length) {
    h += '<h4>Findings</h4><ul>' + n.findings.map(function(f){
      return '<li class="sev-' + esc(f.severity) + '">' + esc(f.text) + '</li>';
    }).join("") + '</ul>';
  }
  if (n.keyFiles.length) {
    h += '<h4>Key files</h4><ul class="files">' + n.keyFiles.map(function(f){
      return '<li>' + (f.url
        ? '<a href="' + esc(f.url) + '" target="_blank" rel="noopener noreferrer">' + esc(f.path) + '</a>'
        : esc(f.path)) + '</li>';
    }).join("") + '</ul>';
  }
  h += '<h4>Imported by</h4>' + linkList(n.inbound, n.id, true);
  h += '<h4>Imports</h4>' + linkList(n.outbound, n.id, false);
  // Expanded areas: the zone-level connectors to and from other areas.
  var arcOut = [], arcIn = [];
  EDGES.forEach(function(e){
    if (!e.arc) return;
    if (e.from === n.id && BY[e.to]) arcOut.push({ id: e.to, name: BY[e.to].name, weight: e.weight });
    if (e.to === n.id && BY[e.from]) arcIn.push({ id: e.from, name: BY[e.from].name, weight: e.weight });
  });
  if (arcIn.length) h += '<h4>Imported from other areas</h4>' + linkList(arcIn, n.id, true);
  if (arcOut.length) h += '<h4>Imports in other areas</h4>' + linkList(arcOut, n.id, false);
  return h;
}

function renderEdge(e){
  var from = BY[e.from], to = BY[e.to];
  var fromName = from ? from.name : e.from, toName = to ? to.name : e.to;
  var h, sub, body;

  if (e.seam) {
    // A declared seam is an assertion by a person, and the panel says so —
    // it is not something the analysis proved.
    var v = e.seam.verification;
    h = '<div class="kind">Runtime seam &middot; declared' +
      (v ? ' &middot; ' + (v.status === "verified" ? 'corroborated' : 'unverified') : '') + '</div>';
    sub = e.seam.callbacks.length
      ? e.seam.callbacks.length + ' injected ' + (e.seam.callbacks.length === 1 ? 'callback' : 'callbacks')
      : 'declared in .n-dx.json';
    body = esc(fromName) + ' injects into ' + esc(toName) + ', so at runtime control flows ' +
      'this way even though the import points the other way. Static analysis cannot see this &mdash; ' +
      'it is declared under <code>sourcevision.isoMap.injectionSeams</code> and is only as accurate ' +
      'as that declaration.' +
      (v && v.status === "unverified"
        ? ' <b>The call graph shows nothing in ' + esc(toName) + ' calling any of the declared ' +
          'callbacks</b>, so this declaration is either stale or names the wrong end. A seam left ' +
          'behind by a refactor keeps asserting a relationship that no longer exists.'
        : '') +
      (v && v.status === "verified"
        ? ' The call graph corroborates it: the callbacks below are called on the receiving side.'
        : '') +
      (!v && e.seam.callbacks.length
        ? ' Nothing here checks that claim &mdash; this view has no call graph, so the callbacks ' +
          'are taken on trust.'
        : '');
  } else if (e.infra) {
    h = '<div class="kind">Infrastructure &middot; declared</div>';
    sub = to ? esc(to.sub) : 'runtime resource';
    body = esc(fromName) + ' uses ' + esc(toName) + '. This relationship has no import signature; ' +
      'it comes from a declaration or from infrastructure-as-code.';
  } else {
    h = '<div class="kind">Dependency</div>';
    sub = num(e.weight) + ' cross-zone import ' + (e.weight === 1 ? 'reference' : 'references') +
      (MODEL.meta.hasCalls ? ' &middot; ' + num(e.calls) + ' runtime calls' : '');
    body = esc(fromName) + ' imports from ' + esc(toName) + '. ' +
      (e.back
        ? 'This edge runs backwards through the layering, so these two zones sit in a dependency cycle &mdash; the arrow is drawn through the return lane below the scene.'
        : 'The arrow points from the importer to what it imports.') +
      (e.weight === 0 && e.calls > 0
        ? ' No import resolves this edge &mdash; it exists only in the call graph, which is the signature of an injected or event-driven seam.'
        : '');
  }

  h += '<h3>' + esc(fromName) + ' &rarr; ' + esc(toName) + '</h3>';
  h += '<div class="sub">' + sub + '</div>';
  h += '<div class="body">' + body + '</div>';
  if (e.seam && e.seam.callbacks.length) {
    // Per callback, what the call graph found — the file and the expression it
    // matched, so a reader can judge the evidence instead of trusting a badge.
    var found = {};
    if (e.seam.verification) {
      e.seam.verification.corroborated.forEach(function(c){ found[c.callback] = c; });
    }
    h += '<h4>Injected</h4><ul>' + e.seam.callbacks.map(function(c){
      var hit = found[c];
      var evidence = '';
      if (hit) {
        evidence = ' <span class="sub">called as <code>' + esc(hit.expression) + '</code> in ' +
          esc(hit.file) + '</span>';
      } else if (e.seam.verification) {
        evidence = ' <span class="sub">&mdash; not called anywhere in ' + esc(toName) + '</span>';
      }
      return '<li><code>' + esc(c) + '</code>' + evidence + '</li>';
    }).join("") + '</ul>';
  }
  if (e.seam && e.seam.note) h += '<h4>Why</h4><div class="body">' + esc(e.seam.note) + '</div>';
  h += '<h4>Both ends</h4><ul>' +
    '<li><button type="button" class="link" data-goto="' + esc(e.from) + '">' + esc(fromName) + '</button>' +
    (from ? ' <span class="sub">' + esc(from.sub) + '</span>' : '') + '</li>' +
    '<li><button type="button" class="link" data-goto="' + esc(e.to) + '">' + esc(toName) + '</button>' +
    (to ? ' <span class="sub">' + esc(to.sub) + '</span>' : '') + '</li>' +
    '</ul>';
  return h;
}

/** Show one area's scene ("" for the areas map) in place, recording it in history when allowed. */
function openScene(id){
  switchScene(id);
  try { history.pushState(null, "", id ? "#" + encodeURIComponent(id) : location.pathname + location.search); } catch (e) { /* sandboxed frame */ }
}
function switchScene(id){
  var next = id && ROOT.scenes && ROOT.scenes[id] ? ROOT.scenes[id] : ROOT;
  if (next === MODEL) return;
  MODEL = next;
  EXPANDED = {};
  curNode = null; curEdge = null;
  renderCrumbs();
  build();
  k = 1; tx = 0; ty = 0; apply();
  refresh(false);
}
function bindPanel(){
  var scenes = dossier.querySelectorAll("[data-scene]");
  for (var sc = 0; sc < scenes.length; sc++) {
    scenes[sc].addEventListener("click", function(ev){ ev.preventDefault(); openScene(ev.currentTarget.getAttribute("data-scene") || ""); });
  }
  var expands = dossier.querySelectorAll("[data-expand]");
  for (var x = 0; x < expands.length; x++) {
    expands[x].addEventListener("click", function(ev){ toggleExpand(ev.currentTarget.getAttribute("data-expand")); });
  }
  var opens = dossier.querySelectorAll("[data-open]");
  for (var o = 0; o < opens.length; o++) {
    opens[o].addEventListener("click", function(ev){ openScene(ev.currentTarget.getAttribute("data-open")); });
  }
  var gotos = dossier.querySelectorAll("[data-goto]");
  for (var i = 0; i < gotos.length; i++) {
    gotos[i].addEventListener("click", function(ev){
      selectNode(ev.currentTarget.getAttribute("data-goto"));
    });
  }
  var wires = dossier.querySelectorAll("[data-edge]");
  for (var j = 0; j < wires.length; j++) {
    wires[j].addEventListener("click", function(ev){
      selectEdge(parseInt(ev.currentTarget.getAttribute("data-edge"), 10));
    });
  }
}

/* ---------- selection & filtering ---------- */
var curNode = null, curEdge = null, byCalls = false;
var activeKinds = {};

function filtering(){
  for (var k in activeKinds) if (activeKinds[k]) return true;
  return false;
}
function kindVisible(kind){
  return !filtering() || !!activeKinds[kind];
}

// Kinds nested under a block at any depth: an area's zones, a zone's
// sub-zones, and theirs. The legend filters on these too, so an area whose
// own kind is "support" still lights up for the entry points inside it.
var NESTED_KINDS = {};
function nestedKinds(n){
  if (!n) return {};
  var key = n.areaId ? "a:" + n.areaId : "z:" + n.id;
  if (NESTED_KINDS[key]) return NESTED_KINDS[key];
  var out = {};
  NESTED_KINDS[key] = out; // set before recursing, so a cycle ends here
  var sc = sceneFor(n);
  if (sc) sc.nodes.forEach(function(c){
    out[c.kind] = (out[c.kind] || 0) + 1;
    var sub = nestedKinds(c);
    for (var k in sub) out[k] = (out[k] || 0) + sub[k];
  });
  return out;
}
// The kind of one of a block's tiles, which are its nested scene's nodes.
function nestedKind(n, id){
  var sc = sceneFor(n);
  if (!sc) return null;
  for (var i = 0; i < sc.nodes.length; i++) if (sc.nodes[i].id === id) return sc.nodes[i].kind;
  return null;
}
// How many zones nested under a block match the active kinds.
function nestedMatches(n){
  if (!filtering()) return 0;
  var nk = nestedKinds(n), count = 0;
  for (var k in nk) if (activeKinds[k]) count += nk[k];
  return count;
}
function nodeShown(n){
  return !!n && (kindVisible(n.kind) || nestedMatches(n) > 0);
}

function highlighted(){
  var set = {};
  if (curNode) {
    set[curNode] = true;
    EDGES.forEach(function(e){
      if (e.from === curNode) set[e.to] = true;
      if (e.to === curNode) set[e.from] = true;
    });
    // A selected expanded node keeps everything on it lit, and whatever that
    // connects to.
    var sel = BY[curNode];
    if (sel && sel.frame) {
      NODES.forEach(function(n){ if (within(n, sel.id)) set[n.id] = true; });
      EDGES.forEach(function(e){
        if (within(BY[e.from], sel.id)) set[e.to] = true;
        if (within(BY[e.to], sel.id)) set[e.from] = true;
      });
    }
  } else if (curEdge !== null) {
    var e = EDGES[curEdge];
    set[e.from] = true; set[e.to] = true;
  }
  return set;
}

/** Rank of a mark: a critical one outranks a warning, which outranks none. */
function markRank(v){ return v === "crit" ? 2 : v ? 1 : 0; }
/**
 * The strongest mark a drawn block carries from a zone-keyed set: its own, a
 * tile's on its top face, or a zone anywhere beneath it (through
 * ROOT.parents, which runs sub-zone, zone, ... up to "area:<id>").
 */
function markOf(n, set){
  if (!set) return null;
  var best = ownKey(set, n.id) ? set[n.id] : null;
  var tiles = n.tiles || [];
  for (var i = 0; i < tiles.length; i++) {
    if (ownKey(set, tiles[i].id) && markRank(set[tiles[i].id]) > markRank(best)) best = set[tiles[i].id];
  }
  var parents = ROOT.parents || {};
  for (var id in set) {
    if (!ownKey(set, id) || markRank(set[id]) <= markRank(best)) continue;
    var cur = id, guard = 0;
    while (ownKey(parents, cur) && guard++ < 24) {
      cur = parents[cur];
      if (cur === n.id) { best = set[id]; break; }
    }
  }
  return best;
}
/** Show the host's marks: issue badges, and while a recommendation is hovered, its blocks lit. */
function paintMarks(){
  var anyLit = false;
  if (LIT) for (var k in LIT) if (ownKey(LIT, k)) { anyLit = true; break; }
  NODES.forEach(function(n){
    var b = blockEls[n.id];
    if (!b || !b.badge) return;
    var issue = markOf(n, ISSUES);
    b.badge.setAttribute("display", issue ? "inline" : "none");
    b.badge.setAttribute("class", "issue-badge" + (issue === "crit" ? " crit" : ""));
    var on = anyLit && !!markOf(n, LIT);
    b.g.classList.toggle("lit", on);
    b.g.classList.toggle("unlit", anyLit && !on);
    b.tag.classList.toggle("unlit", anyLit && !on);
  });
}

function refresh(scrollPanel){
  var focused = (curNode !== null || curEdge !== null);
  var near = highlighted();

  NODES.forEach(function(n){
    var b = blockEls[n.id];
    var own = kindVisible(n.kind);
    var hits = own ? 0 : nestedMatches(n);
    var shown = own || hits > 0;
    var on = (n.id === curNode);
    // Tiles: under a filter, the matching ones take their kind's colour and
    // the rest recede, so the match is visible on the block's face.
    var lit = filtering();
    b.tiles.forEach(function(t){
      var match = lit && !!activeKinds[t.kind];
      t.el.setAttribute("fill", match ? (COLOR[t.kind] || t.fill) : t.fill);
      t.el.setAttribute("fill-opacity", lit && !match ? "0.35" : "1");
    });
    var linked = focused ? !!near[n.id] : true;
    b.g.setAttribute("opacity", String(!shown ? 0.08 : (on ? 1 : (linked ? 0.85 : 0.28))));
    b.tag.setAttribute("opacity", String(!shown ? 0.05 : (on ? 1 : (linked ? 0.8 : 0.22))));
    // Inline style wins over the themed class while selected, and clearing it
    // hands the colour back to CSS so the theme still applies.
    b.rect.style.fill = on ? b.base : "";
    b.text.style.fill = on ? "var(--tag-ink-on)" : "";
    b.top.setAttribute("stroke", on ? "var(--ink)" : shade(b.base, 0.28));
    b.top.setAttribute("stroke-width", on ? "2.4" : "1");
    b.g.setAttribute("tabindex", shown ? "0" : "-1");
    b.g.setAttribute("aria-pressed", on ? "true" : "false");
    // A block lit only by what is inside it says so on its tag.
    b.rect.style.strokeDasharray = hits > 0 ? "4 2" : "";
    b.tag.setAttribute("data-nested", hits > 0 ? String(hits) : "");
    var label = b.g.getAttribute("aria-label").replace(/, [0-9]+ matching inside$/, "");
    b.g.setAttribute("aria-label", hits > 0 ? label + ", " + hits + " matching inside" : label);
  });
  paintMarks();

  edgeEls.forEach(function(x, i){
    var selFrame = curNode !== null && BY[curNode] && BY[curNode].frame ? curNode : null;
    var hot = (i === curEdge) || (curNode !== null && (x.e.from === curNode || x.e.to === curNode)) ||
      (selFrame !== null && (within(BY[x.e.from], selFrame) || within(BY[x.e.to], selFrame)));
    var ends = nodeShown(BY[x.e.from]) && nodeShown(BY[x.e.to]);
    var weight = edgeWeight(x.e);
    var declared = (x.e.seam ? " seam" : "") + (unverifiedSeam(x.e) ? " unver" : "") +
      (x.e.infra ? " infra" : "");
    x.node.setAttribute("class", "wire" + declared + (hot ? " hot" : ""));
    x.node.setAttribute("marker-end", hot ? "url(#wirehot)" : "url(#wire)");
    x.node.setAttribute("stroke-width", String(Math.min(4.5, 1.6 + Math.log(weight + 1))));
    x.node.setAttribute("opacity", !ends ? "0.05" : (focused ? (hot ? "1" : "0.18") : (weight === 0 ? "0.35" : "0.85")));
  });

  if (curNode !== null && BY[curNode]) dossier.innerHTML = renderNode(BY[curNode]);
  else if (curEdge !== null) dossier.innerHTML = renderEdge(EDGES[curEdge]);
  else dossier.innerHTML = introHtml();
  bindPanel();
  dossier.scrollTop = 0;
  // Embedded, the panel only opens for a selection: the introduction is the
  // host page's job, and the map gets the frame's full width meanwhile.
  if (EMBED) document.documentElement.classList.toggle("idle", curNode === null && curEdge === null);

  // On a narrow layout the panel sits below the map, so a selection would
  // otherwise update off-screen and read as "clicking does nothing". Not when
  // embedded: there the panel is always in the frame, and scrollIntoView
  // would scroll the host page instead.
  if (scrollPanel && !EMBED && window.innerWidth <= 1020 && dossier.scrollIntoView) {
    try {
      dossier.scrollIntoView(reduceMotion ? true : { behavior: "smooth", block: "nearest" });
    } catch (err) { /* older browsers */ }
  }
}

function selectNode(id){
  if (!Object.prototype.hasOwnProperty.call(BY, id)) return;
  curNode = id; curEdge = null;
  refresh(true);
}
/**
 * Embedded, tell the host which block the user picked ("ndx-iso-select"), so a
 * host can act on it — the dashboard filters its recommended fixes to that
 * zone. Only a pick by the user is reported, never a host's own focus, so the
 * host never hears its own message back. The reply names an id: nothing private.
 */
function tellHostSelected(id){
  if (!EMBED || window.parent === window) return;
  try { window.parent.postMessage({ type: "ndx-iso-select", zone: id }, "*"); } catch (e) { /* a detached host */ }
}
function selectEdge(index){
  if (!EDGES[index]) return;
  curEdge = index; curNode = null;
  refresh(true);
}
/** The node in a scene that is the zone itself (exact) or carries it as a tile on its top face. */
function holderIn(scene, id, exact){
  var list = (scene && scene.nodes) || [];
  for (var i = 0; i < list.length; i++) {
    var n = list[i];
    if (n.id === id) return n.id;
    if (exact) continue;
    var tiles = n.tiles || [];
    for (var t = 0; t < tiles.length; t++) if (tiles[t].id === id) return n.id;
  }
  return null;
}
function ownKey(o, k){ return !!o && Object.prototype.hasOwnProperty.call(o, k); }
/**
 * Select a zone from outside (the host's focus message). An area and a zone
 * may share an id (the area named for its largest zone), and a zone page
 * means the zone. The zone's own ancestry comes first: ROOT.parents runs
 * sub-zone, zone, ... up to "area:<id>" when areas are drawn, so the map opens
 * that area's scene and expands each ancestor in place, outermost first, until
 * the zone itself is drawn, at any depth. A zone the hierarchy does not reach
 * falls back to the scene that draws it or carries it as a tile, then to the
 * top level. An id the map does not draw leaves the scene where it is.
 * Returns whether it found the zone.
 */
function focusZone(id){
  if (!id) return false;
  if (MODEL !== ROOT && ownKey(BY, id)) { selectNode(id); return true; }
  var parents = ROOT.parents || {};
  var scenes = ROOT.scenes || {};
  var chain = [], cur = id, guard = 0;
  while (ownKey(parents, cur) && guard++ < 24) { cur = parents[cur]; chain.push(cur); }
  if (chain.length > 0) {
    var top = chain[chain.length - 1];
    var area = top.indexOf("area:") === 0 && ownKey(scenes, top.slice(5)) ? top.slice(5) : "";
    switchScene(area);
    for (var c = chain.length - 1; c >= 0 && !ownKey(BY, id); c--) {
      var z = chain[c];
      if (z.indexOf("area:") !== 0 && ownKey(BY, z) && !EXPANDED[z] && expandable(BY[z])) toggleExpand(z);
    }
    if (ownKey(BY, id)) { selectNode(id); return true; }
  }
  for (var pass = 0; pass < 2; pass++) {
    for (var sid in scenes) {
      if (!ownKey(scenes, sid)) continue;
      var holder = holderIn(scenes[sid], id, pass === 0);
      if (!holder) continue;
      switchScene(sid);
      // A tile is a sub-zone drawn on its parent's top: open the parent so the zone itself can be selected.
      if (!ownKey(BY, id) && ownKey(BY, holder) && expandable(BY[holder])) toggleExpand(holder);
      selectNode(ownKey(BY, id) ? id : holder);
      return true;
    }
  }
  var atRoot = holderIn(ROOT, id, false);
  if (!atRoot) return false;
  switchScene("");
  selectNode(ownKey(BY, "area:" + atRoot) ? "area:" + atRoot : atRoot);
  return true;
}
function clearSelection(){
  if (curNode === null && curEdge === null) return;
  curNode = null; curEdge = null;
  refresh(false);
}

var legendButtons = document.querySelectorAll(".lg");
// Each legend entry counts the zones of its kind at every depth, so a kind
// that only occurs inside areas still shows it is there to filter on.
var KIND_TOTALS = {};
ROOT.nodes.forEach(function(n){
  // ROOT, not MODEL: a deep link can open the page on one area's scene.
  var isArea = ROOT.level === "areas" && !!ROOT.scenes && !!ROOT.scenes[n.id];
  if (!isArea) KIND_TOTALS[n.kind] = (KIND_TOTALS[n.kind] || 0) + 1;
  var nk = nestedKinds(isArea ? { id: n.id, areaId: n.id, kind: n.kind } : n);
  for (var k in nk) KIND_TOTALS[k] = (KIND_TOTALS[k] || 0) + nk[k];
});
for (var lc = 0; lc < legendButtons.length; lc++) {
  var total = KIND_TOTALS[legendButtons[lc].getAttribute("data-kind")] || 0;
  if (!total) continue;
  var ct = document.createElement("span");
  ct.className = "ct";
  ct.textContent = String(total);
  legendButtons[lc].appendChild(ct);
}
for (var li = 0; li < legendButtons.length; li++) {
  legendButtons[li].addEventListener("click", function(ev){
    var btn = ev.currentTarget, kind = btn.getAttribute("data-kind");
    activeKinds[kind] = !activeKinds[kind];
    btn.setAttribute("aria-pressed", activeKinds[kind] ? "true" : "false");
    refresh(false);
  });
}

var weightBtn = document.getElementById("weight");
if (weightBtn) {
  weightBtn.addEventListener("click", function(){
    byCalls = !byCalls;
    weightBtn.setAttribute("aria-pressed", byCalls ? "true" : "false");
    weightBtn.textContent = byCalls ? "Weight: calls" : "Weight: imports";
    refresh(false);
  });
}

/* ---------- pan & zoom ---------- */
var k = 1, tx = 0, ty = 0, dragging = false, dragMoved = false;
var sx = 0, sy = 0, stx = 0, sty = 0, lastPick = 0;
var stage = document.getElementById("stage");

function apply(){ camera.setAttribute("transform", "translate(" + tx + " " + ty + ") scale(" + k + ")"); }
function toVB(ev){
  if (!svg.createSVGPoint) return { x: ev.clientX, y: ev.clientY };
  var pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY;
  var m = svg.getScreenCTM(); if (!m) return { x: 0, y: 0 };
  var p = pt.matrixTransform(m.inverse()); return { x: p.x, y: p.y };
}

// Embedded, a plain wheel belongs to the host page: the document cannot
// scroll, so an event left alone chains out to the page around the frame.
// Ctrl/⌘ + wheel (and a trackpad pinch, which arrives as ctrlKey) still zoom.
var wheelZoom = !EMBED;
var hintTimer = 0;
function zoomHint(){
  var hint = document.getElementById("zoomhint");
  if (!hint) return;
  hint.textContent = (/Mac|iPhone|iPad/.test(navigator.platform) ? "\u2318" : "Ctrl") + " + scroll to zoom";
  hint.classList.add("on");
  clearTimeout(hintTimer);
  hintTimer = setTimeout(function(){ hint.classList.remove("on"); }, 1100);
}
if (EMBED) {
  window.addEventListener("message", function(ev){
    // Only the page that frames the map steers it: a page that frames that page in turn
    // could reach this window too, and its messages come from elsewhere.
    if (ev.source && ev.source !== window.parent) return;
    var d = ev.data;
    if (!d || d.type !== "ndx-iso") return;
    if (typeof d.wheelZoom === "boolean") wheelZoom = d.wheelZoom;
    if (d.theme === "light" || d.theme === "dark") document.documentElement.setAttribute("data-theme", d.theme);
    var marks = false;
    if (d.issues && typeof d.issues === "object") {
      ISSUES = {};
      for (var ik in d.issues) {
        if (ownKey(d.issues, ik) && (d.issues[ik] === "warn" || d.issues[ik] === "crit")) ISSUES[ik] = d.issues[ik];
      }
      marks = true;
    }
    if (ownKey(d, "lit")) {
      LIT = null;
      if (Array.isArray(d.lit)) {
        LIT = {};
        d.lit.forEach(function(id){ if (typeof id === "string") LIT[id] = "warn"; });
      }
      marks = true;
    }
    if (marks) paintMarks();
    if (typeof d.focus === "string") {
      // A zone the map does not draw clears the last selection, so the map never shows another zone under this one's name,
      // and the host is told, so it can say why nothing is selected. The reply names an id and a yes or no: nothing private.
      var found = focusZone(d.focus);
      if (!found) clearSelection();
      if (window.parent !== window) {
        try { window.parent.postMessage({ type: "ndx-iso-focus", focus: d.focus, found: found }, "*"); } catch (e) { /* a detached host */ }
      }
    }
  });
}

// Zoom rate per unit of wheel delta. A trackpad pinch arrives as ctrlKey
// wheel events with small fractional deltas, so it gets a much higher rate
// than a mouse wheel's ~100-per-notch steps (⌘/Ctrl + scroll).
var PINCH_RATE = 0.012, WHEEL_RATE = 0.0024;
stage.addEventListener("wheel", function(ev){
  if (!wheelZoom && !ev.ctrlKey && !ev.metaKey) { zoomHint(); return; }
  ev.preventDefault();
  var dy = ev.deltaY * (ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? 400 : 1);
  var pinch = ev.ctrlKey && !ev.metaKey && Math.abs(dy) < 50;
  var f = Math.max(0.5, Math.min(2, Math.exp(-dy * (pinch ? PINCH_RATE : WHEEL_RATE))));
  var p = toVB(ev), wx = (p.x - tx) / k, wy = (p.y - ty) / k;
  var nk = Math.max(0.4, Math.min(5, k * f));
  tx = p.x - wx * nk; ty = p.y - wy * nk; k = nk; apply();
}, { passive: false });

// No setPointerCapture: capturing on the container retargets the follow-up
// click away from the SVG children, which kills block selection.
stage.addEventListener("pointerdown", function(ev){
  if (ev.button !== undefined && ev.button !== 0) return;
  dragging = true; dragMoved = false;
  var p = toVB(ev); sx = p.x; sy = p.y; stx = tx; sty = ty;
});
window.addEventListener("pointermove", function(ev){
  if (!dragging) return;
  var p = toVB(ev), dx = p.x - sx, dy = p.y - sy;
  if (!dragMoved) {
    if (Math.abs(dx) * k < 6 && Math.abs(dy) * k < 6) return;
    dragMoved = true; stage.classList.add("dragging");
  }
  tx = stx + dx; ty = sty + dy; apply();
});
window.addEventListener("pointerup", function(){
  dragging = false; stage.classList.remove("dragging");
});
window.addEventListener("pointercancel", function(){
  dragging = false; dragMoved = false; stage.classList.remove("dragging");
});
stage.addEventListener("click", function(){
  if (dragMoved) return;
  if (Date.now() - lastPick < 350) return; // a block or edge already handled this
  clearSelection();
});

function zoomBy(f){
  var cx = minX + (maxX - minX) / 2, cy = minY + (maxY - minY) / 2;
  var wx = (cx - tx) / k, wy = (cy - ty) / k;
  var nk = Math.max(0.4, Math.min(5, k * f));
  tx = cx - wx * nk; ty = cy - wy * nk; k = nk; apply();
}
document.getElementById("zin").addEventListener("click", function(){ zoomBy(1.28); });
document.getElementById("zout").addEventListener("click", function(){ zoomBy(1 / 1.28); });
document.getElementById("fit").addEventListener("click", function(){
  k = 1; tx = 0; ty = 0; apply();
});
document.addEventListener("keydown", function(ev){
  if (ev.key === "Escape") clearSelection();
});

apply();
refresh(false);
`;
