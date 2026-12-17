import { vagueHint } from "/vague.js";

const LABEL = { critical: "Must have", high: "Should have", medium: "Could have", low: "Later" };
const ORDER = ["critical", "high", "medium", "low"];
const STEPS = [["add", "Add"], ["prioritize", "Prioritize"], ["clarify", "Clarify"], ["build", "Build"], ["review", "Review"]];
const STARTERS = ["A person can … and sees …", "If … goes wrong, they see a clear message", "Nothing else they use today stops working"];

// --- token & api -----------------------------------------------------------
const fromHash = (location.hash.match(/t=([0-9a-f]+)/) || [])[1];
if (fromHash) sessionStorage.setItem("simple-token", fromHash);
const TOKEN = sessionStorage.getItem("simple-token") || "";
if (fromHash) history.replaceState(null, "", "#/");

async function api(path, body) {
  const res = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "X-Simple-Token": TOKEN, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}

// --- tiny dom helper ---------------------------------------------------------
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else if (v === true) el.setAttribute(k, "");
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

// --- state -----------------------------------------------------------------
let S = null;
let loadError = null;
let toast = null;
let toastTimer = null;
let wiz = freshWizard();
let clar = { i: 0, drafts: {} };
let confirming = false;
let skipTests = false;
let preflight = null;
let pollTimer = null;
let roundChain = Promise.resolve();
const stageOf = (id) => S.items.find((i) => i.id === id);
function freshWizard() { return { step: 0, idea: "", who: "", why: "", criteria: [""], title: "", summary: "", priority: "medium", saved: false, busy: false }; }

const route = () => (location.hash.startsWith("#/") ? location.hash.slice(2) : "") || "home";
const go = (r) => { location.hash = `#/${r === "home" ? "" : r}`; };

async function refresh() {
  try { S = await api("/api/state"); loadError = null; } catch (e) { loadError = e.message; }
  schedulePoll();
  render();
}
function schedulePoll() {
  clearTimeout(pollTimer);
  if (S?.build.running) pollTimer = setTimeout(refresh, 2000);
}
function say(message, withUndo = true) {
  toast = { message, undo: withUndo };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast = null; render(); }, 6000);
}
async function act(fn, message, withUndo = true) {
  try { await fn(); if (message) say(message, withUndo); } catch (e) { say(e.message, false); }
  await refresh();
}

// --- derived ---------------------------------------------------------------
const open = () => S.items.filter((i) => i.stage !== "done" && i.stage !== "later");
const roundItems = () => S.items.filter((i) => S.round.includes(i.id));
const toReview = () => S.items.filter((i) => i.stage === "done" && !i.reviewed);
const needDetails = () => roundItems().filter((i) => i.criteria.length === 0);

// --- chrome ----------------------------------------------------------------
function header(current) {
  const counts = { prioritize: S.round.length, clarify: needDetails().length, build: roundItems().filter((i) => i.criteria.length).length, review: toReview().length };
  return h("header", {},
    h("div", { class: "bar" },
      h("a", { class: "brand", href: "#/" }, "Simple", h("small", {}, S.project)),
      h("nav", { class: "steps", "aria-label": "Steps" },
        STEPS.map(([id, label], n) =>
          h("a", { href: `#/${id}`, "aria-current": current === id ? "step" : null },
            h("span", { class: "n" }, n + 1), label, counts[id] ? h("span", { class: "count" }, counts[id]) : null)))),
    nowBar());
}
function nowBar() {
  const b = S.build;
  if (b.running) {
    const it = b.current && stageOf(b.current);
    return h("div", { class: "now", role: "status", "aria-live": "polite" },
      h("div", { class: "bar" },
        h("span", { class: "grow" }, h("b", {}, "Building: "), it ? it.title : "starting…", b.step ? ` · step ${b.step}` : "", b.queue.length ? ` · ${b.queue.length} more waiting` : ""),
        h("a", { class: "btn link", href: "#/build" }, "Watch"),
        h("button", { class: "btn", onclick: () => act(() => api("/api/build/stop", {}), "Stopping after the current step…", false) }, "Stop")));
  }
  const n = toReview().length;
  if (n && route() !== "review") return h("div", { class: "now" }, h("div", { class: "bar" }, h("span", { class: "grow" }, `${n} finished ${n === 1 ? "item is" : "items are"} waiting for your review.`), h("a", { class: "btn link", href: "#/review" }, "Review now")));
  return null;
}
function dock(...kids) { return h("div", { class: "dock" }, h("div", { class: "bar" }, ...kids)); }
function seg(value, onPick) {
  return h("div", { class: "seg", role: "group", "aria-label": "Priority" },
    ORDER.map((p) => h("button", { type: "button", "aria-pressed": String(value === p), onclick: () => onPick(p) }, LABEL[p])));
}

// --- home ------------------------------------------------------------------
function nextStep() {
  if (S.build.running) return ["A build is running", "Watch it, or stop it if something looks wrong.", "Watch the build", "build"];
  if (toReview().length) return [`${toReview().length} finished to review`, "Check what was built and accept it, or ask for changes.", "Review", "review"];
  if (open().length === 0) return ["Add your first idea", "Describe something you want built. A few plain questions will turn it into a clear plan.", "Add an idea", "add"];
  if (!S.round.length) return ["Choose what to build next", "Rank your ideas and pick the ones for this round.", "Prioritize", "prioritize"];
  if (needDetails().length) return [`${needDetails().length} chosen ${needDetails().length === 1 ? "idea needs" : "ideas need"} a "Done when"`, "Say how you will know each one is finished, so the build can be checked.", "Clarify", "clarify"];
  return [`${S.round.length} ready to build`, "Everything chosen has a clear definition of done.", "Build", "build"];
}
function home() {
  const [title, text, label, to] = nextStep();
  const n = (s) => S.items.filter((i) => i.stage === s).length;
  return h("main", { id: "main" },
    h("h1", {}, "What would you like to do?"),
    h("p", { class: "lead" }, "Add ideas, decide what matters, say what done means, then build and review."),
    h("div", { class: "card next" }, h("div", { class: "row center" },
      h("div", { class: "grow" }, h("div", { class: "small mute" }, "Suggested next step"), h("h2", { style: "margin:2px 0 4px" }, title), h("div", { class: "mute" }, text)),
      h("a", { class: "btn primary big", href: `#/${to}` }, label))),
    h("div", { class: "row" },
      h("a", { class: "btn", href: "#/add" }, "Add an idea"),
      h("a", { class: "btn", href: "#/build" }, "Build something")),
    h("div", { class: "pills" },
      [["Ideas", n("idea")], ["Ready", n("ready")], ["Building", n("building")], ["Done", n("done")], ["Needs attention", n("attention")]].map(([l, c]) => h("a", { class: "pill", href: "#/prioritize" }, h("b", {}, c), l))));
}

// --- add wizard ------------------------------------------------------------
function composeSummary() {
  return [wiz.idea.trim(), wiz.who.trim() && `For: ${wiz.who.trim()}.`, wiz.why.trim() && `Why: ${wiz.why.trim()}`].filter(Boolean).join(" ");
}
function addScreen() {
  const dots = h("div", { class: "dots", "aria-label": `Step ${wiz.step + 1} of 5` }, [0, 1, 2, 3, 4].map((i) => h("i", { class: i <= wiz.step ? "on" : "" })));
  if (wiz.saved) {
    return h("main", { id: "main" }, h("h1", {}, "Idea saved"), h("p", { class: "lead" }, "It is in your list. Next you can rank it against the others."),
      h("div", { class: "row" },
        h("button", { class: "btn", onclick: () => { wiz = freshWizard(); render(); } }, "Add another"),
        h("a", { class: "btn primary", href: "#/prioritize" }, "Prioritize")));
  }
  const nav = (canNext, nextLabel = "Next", skippable = false) =>
    h("div", { class: "row", style: "margin-top:20px" },
      wiz.step > 0 ? h("button", { class: "btn", onclick: () => { wiz.step--; render(); } }, "Back") : null,
      h("button", { class: "btn primary", disabled: !canNext, onclick: () => { wiz.step++; if (wiz.step === 4 && !wiz.title) { wiz.title = ""; prepDraft(); } render(); } }, nextLabel),
      skippable ? h("button", { class: "btn link", onclick: () => { wiz.step++; if (wiz.step === 4) prepDraft(); render(); } }, "Skip") : null);
  let body;
  if (wiz.step === 0) {
    const ta = h("textarea", { id: "idea", value: wiz.idea, placeholder: "For example: Managers should be able to download last month's report as a PDF.", oninput: (e) => { wiz.idea = e.target.value; next.disabled = !wiz.idea.trim(); } });
    const next = h("button", { class: "btn primary", disabled: !wiz.idea.trim(), onclick: () => { wiz.step++; render(); } }, "Next");
    body = [h("h1", {}, "What is the idea?"), h("p", { class: "lead" }, "Plain words are fine. You can add detail in the next steps."), h("label", { for: "idea" }, "Describe it"), ta, h("div", { class: "row", style: "margin-top:20px" }, next)];
  } else if (wiz.step === 1) {
    body = [h("h1", {}, "Who is it for?"), h("p", { class: "lead" }, "A person or group, such as “managers” or “new customers”."), h("label", { for: "who" }, "Who benefits"), h("input", { type: "text", id: "who", value: wiz.who, oninput: (e) => { wiz.who = e.target.value; } }), nav(true, "Next", true)];
  } else if (wiz.step === 2) {
    body = [h("h1", {}, "Why does it matter?"), h("p", { class: "lead" }, "What problem does it solve, or what does it make possible?"), h("label", { for: "why" }, "The reason"), h("textarea", { id: "why", value: wiz.why, oninput: (e) => { wiz.why = e.target.value; } }), nav(true, "Next", true)];
  } else if (wiz.step === 3) {
    const wrap = h("div", {});
    const draw = () => {
      wrap.replaceChildren(...wiz.criteria.map((c, i) => {
        const hint = h("p", { class: "hint" }, vagueHint(c) || "");
        const input = h("input", { type: "text", "aria-label": `Done when, line ${i + 1}`, value: c, placeholder: "A manager clicks Download and gets a PDF of the month", oninput: (e) => { wiz.criteria[i] = e.target.value; hint.textContent = vagueHint(e.target.value) || ""; } });
        return h("div", {}, input, hint);
      }));
    };
    draw();
    body = [h("h1", {}, "How will you know it is done?"), h("p", { class: "lead" }, "Write what someone could see or check. One line each. It must be filled in before this can be built."), wrap,
      h("div", { class: "chips" }, STARTERS.map((s) => h("button", { class: "chip", type: "button", onclick: () => { const empty = wiz.criteria.findIndex((x) => !x.trim()); if (empty >= 0) wiz.criteria[empty] = s; else wiz.criteria.push(s); draw(); } }, s))),
      h("button", { class: "btn", type: "button", onclick: () => { wiz.criteria.push(""); draw(); } }, "Add another line"), nav(true, "Next", true)];
  } else {
    body = [h("h1", {}, "Check the draft"), h("p", { class: "lead" }, "Change anything, then save."),
      h("label", { for: "t" }, "Title"), h("input", { type: "text", id: "t", value: wiz.title, oninput: (e) => { wiz.title = e.target.value; } }),
      h("label", { for: "s" }, "Summary"), h("textarea", { id: "s", value: wiz.summary, oninput: (e) => { wiz.summary = e.target.value; } }),
      h("div", { class: "row center", style: "margin-top:8px" }, h("button", { class: "btn", disabled: wiz.busy, onclick: polish }, wiz.busy ? "Working…" : "Polish with AI"), h("span", { class: "small mute" }, "Optional. Uses your configured AI to tighten the wording.")),
      h("label", {}, "How important is it?"), seg(wiz.priority, (p) => { wiz.priority = p; render(); }),
      h("label", {}, "Done when"), wiz.criteria.some((c) => c.trim()) ? h("ul", { class: "plain" }, wiz.criteria.filter((c) => c.trim()).map((c) => h("li", {}, c))) : h("p", { class: "hint" }, "Nothing yet. You can add it later in Clarify, but it cannot be built without it."),
      h("div", { class: "row", style: "margin-top:20px" }, h("button", { class: "btn", onclick: () => { wiz.step--; render(); } }, "Back"),
        h("button", { class: "btn primary", disabled: !wiz.title.trim(), onclick: saveIdea }, "Save idea"))];
  }
  return h("main", { id: "main" }, dots, body);
}
function prepDraft() { wiz.title = wiz.title || titleFrom(wiz.idea); wiz.summary = wiz.summary || composeSummary(); }
function titleFrom(text) {
  const one = text.trim().replace(/\s+/g, " ");
  const first = one.split(/(?<=[.!?])\s/)[0];
  return first.length <= 80 ? first.replace(/[.!?]$/, "") : `${first.slice(0, 77).trimEnd()}…`;
}
async function polish() {
  wiz.busy = true; render();
  try {
    const out = await api("/api/polish", { text: composeSummary() });
    if (out.summary) { wiz.summary = out.summary; if (out.title) wiz.title = out.title; say("Wording updated.", false); } else say("AI polish is not available right now. Your text is unchanged.", false);
  } catch (e) { say(e.message, false); }
  wiz.busy = false; render();
}
async function saveIdea() {
  wiz.busy = true;
  try {
    await api("/api/ideas", { title: wiz.title, summary: wiz.summary, priority: wiz.priority, criteria: wiz.criteria.filter((c) => c.trim()) });
    wiz.saved = true; say("Idea saved.");
  } catch (e) { say(e.message, false); }
  wiz.busy = false;
  await refresh();
}

// --- prioritize ------------------------------------------------------------
function prioritize() {
  const items = open();
  const toggleRound = (id, on) => {
    const ids = on ? [...S.round, id] : S.round.filter((x) => x !== id);
    S.round = ids;
    render();
    roundChain = roundChain.then(() => api("/api/round", { ids })).catch((e) => say(e.message, false)).then(refresh);
  };
  const cards = items.map((i) => {
    const inRound = S.round.includes(i.id);
    const full = !inRound && S.round.length >= S.maxPerRound;
    return h("div", { class: "card" }, h("div", { class: "row" },
      h("label", { style: "margin:2px 0 0;font-weight:400" }, h("input", { type: "checkbox", checked: inRound, disabled: full || i.stage === "building", "aria-label": `Include “${i.title}” in this round`, onchange: (e) => toggleRound(i.id, e.target.checked) })),
      h("div", { class: "grow" },
        h("div", {}, h("b", {}, i.title)),
        i.summary ? h("div", { class: "mute small" }, i.summary.length > 160 ? `${i.summary.slice(0, 157)}…` : i.summary) : null,
        h("div", { style: "margin-top:6px" },
          i.criteria.length ? h("span", { class: "tag ok" }, `${i.criteria.length} done-when`) : h("span", { class: "tag warn" }, "Needs “Done when”"),
          i.stage === "attention" ? h("span", { class: "tag bad" }, "Needs attention") : null,
          i.stage === "building" ? h("span", { class: "tag" }, "Building") : null)),
      h("div", { class: "row center" },
        seg(i.priority, (p) => act(() => api("/api/items/update", { id: i.id, priority: p }))),
        h("button", { class: "btn", "aria-pressed": String(i.starred), title: "Top pick: listed first", onclick: () => act(() => api("/api/items/update", { id: i.id, starred: !i.starred })) }, i.starred ? "★ Top pick" : "☆ Top pick"))));
  });
  return h("main", { id: "main" }, h("h1", {}, "What matters most?"),
    h("p", { class: "lead" }, `Set how important each idea is, then tick up to ${S.maxPerRound} for this round.`),
    items.length ? cards : h("div", { class: "card" }, "No ideas yet. ", h("a", { href: "#/add" }, "Add one.")),
    dock(h("span", {}, `${S.round.length} in this round`), h("button", { class: "btn primary", disabled: !S.round.length, onclick: () => { clar.i = Math.max(0, roundItems().findIndex((i) => !i.criteria.length)); go(needDetails().length ? "clarify" : "build"); } }, needDetails().length ? "Next: say what done means" : "Next: build")));
}

// --- clarify ---------------------------------------------------------------
function clarify() {
  const items = roundItems();
  if (!items.length) return h("main", { id: "main" }, h("h1", {}, "Nothing to clarify yet"), h("p", { class: "lead" }, "Pick the ideas for this round first."), h("a", { class: "btn primary", href: "#/prioritize" }, "Prioritize"));
  if (clar.i >= items.length) clar.i = items.length - 1;
  const it = items[clar.i];
  const lines = clar.drafts[it.id] ?? (clar.drafts[it.id] = it.criteria.length ? [...it.criteria] : [""]);
  const wrap = h("div", {});
  const draw = () => wrap.replaceChildren(...lines.map((c, i) => {
    const hint = h("p", { class: "hint" }, vagueHint(c) || "");
    return h("div", {}, h("div", { class: "row center" },
      h("div", { class: "grow" }, h("input", { type: "text", "aria-label": `Done when, line ${i + 1}`, value: c, oninput: (e) => { lines[i] = e.target.value; hint.textContent = vagueHint(e.target.value) || ""; } })),
      lines.length > 1 ? h("button", { class: "btn link", type: "button", onclick: () => { lines.splice(i, 1); draw(); } }, "Remove") : null), hint);
  }));
  draw();
  const save = async (to) => {
    const cleaned = lines.map((l) => l.trim()).filter(Boolean);
    await act(() => api("/api/items/update", { id: it.id, criteria: cleaned }), "Saved.");
    delete clar.drafts[it.id];
    if (clar.i + 1 < items.length) { clar.i++; render(); } else go(to);
  };
  return h("main", { id: "main" },
    h("div", { class: "small mute" }, `Item ${clar.i + 1} of ${items.length}`),
    h("h1", {}, it.title), it.summary ? h("p", { class: "lead" }, it.summary) : null,
    h("h2", { style: "margin-top:8px" }, "Done when"),
    h("p", { class: "mute" }, "What could someone see or check to know this is finished? One line each."),
    wrap,
    h("div", { class: "chips" }, STARTERS.map((s) => h("button", { class: "chip", type: "button", onclick: () => { const e = lines.findIndex((x) => !x.trim()); if (e >= 0) lines[e] = s; else lines.push(s); draw(); } }, s))),
    h("button", { class: "btn", type: "button", onclick: () => { lines.push(""); draw(); } }, "Add another line"),
    dock(clar.i > 0 ? h("button", { class: "btn", onclick: () => { clar.i--; render(); } }, "Back") : h("span", {}),
      h("button", { class: "btn primary", onclick: () => save("build") }, clar.i + 1 < items.length ? "Save and next" : "Save and go to Build")));
}

// --- build -----------------------------------------------------------------
function plainError(e) {
  if (/No test command configured/i.test(e || "")) return "This project has no test command, so n-dx stopped without saving the work. Add a test command (see the Build screen), then try again.";
  return e;
}
const RESULT = { waiting: ["Waiting", ""], working: ["Working…", ""], done: ["Finished, ready for your review", "ok"], failed: ["Needs attention", "bad"], stopped: ["Stopped", "warn"] };
function build() {
  const b = S.build;
  const ids = Object.keys(b.results);
  if (b.running || ids.length) {
    return h("main", { id: "main" },
      h("h1", {}, b.running ? "Building" : "Build finished"),
      h("p", { class: "lead" }, b.running ? "You can leave this page. Progress stays in the bar at the top." : "Review what was built, or fix anything that needs attention."),
      ids.map((id) => {
        const r = b.results[id]; const it = stageOf(id); const [label, tone] = RESULT[r.state] ?? [r.state, ""];
        return h("div", { class: "card" }, h("div", { class: "row center" }, h("div", { class: "grow" }, h("b", {}, it ? it.title : "Removed item"), h("div", { class: "small mute" }, plainError(r.error) || r.summary || "")), h("span", { class: `tag ${tone}` }, label, r.state === "working" && b.step ? ` · step ${b.step}` : "")));
      }),
      b.log.length ? h("details", {}, h("summary", {}, "Technical details"), h("pre", {}, b.log.join("\n"))) : null,
      h("div", { class: "row", style: "margin-top:16px" },
        b.running ? h("button", { class: "btn", onclick: () => act(() => api("/api/build/stop", {})) }, "Stop") : [h("a", { class: "btn primary", href: "#/review" }, "Go to review"), h("button", { class: "btn", onclick: async () => { await api("/api/build/clear", {}); await refresh(); go("prioritize"); } }, "Pick the next round")]));
  }
  const items = roundItems().filter((i) => i.stage !== "building");
  const ready = items.filter((i) => i.criteria.length);
  const blocked = items.filter((i) => !i.criteria.length);
  if (!preflight) api("/api/preflight").then((p) => { preflight = p; render(); }).catch(() => { preflight = { branch: "unknown", uncommittedFiles: 0 }; });
  return h("main", { id: "main" }, h("h1", {}, "Ready to build"),
    h("p", { class: "lead" }, items.length ? "These run one after another, in this order." : "Nothing is chosen for this round yet."),
    ready.map((i, n) => h("div", { class: "card" }, h("div", { class: "row center" }, h("span", { class: "tag" }, n + 1), h("div", { class: "grow" }, h("b", {}, i.title), h("div", { class: "small mute" }, `${i.criteria.length} done-when · ${LABEL[i.priority]}`))))),
    blocked.map((i) => h("div", { class: "card" }, h("div", { class: "row center" }, h("div", { class: "grow" }, h("b", {}, i.title), h("div", { class: "hint" }, "Cannot build yet: it needs a “Done when”.")), h("a", { class: "btn", href: "#/clarify", onclick: () => { clar.i = roundItems().findIndex((x) => x.id === i.id); } }, "Add it")))),
    !items.length ? h("a", { class: "btn primary", href: "#/prioritize" }, "Choose items") : null,
    ready.length && preflight && preflight.testCommand && !preflight.testCommand.found ? h("div", { class: "card", style: "border-color:var(--warn)" },
      h("b", {}, "No test command found for this project"),
      h("p", { class: "small" }, "n-dx checks the finished work by running the project's tests. Without a test command it runs the whole build and then refuses to save it."),
      h("p", { class: "small" }, "To keep the check, add a \"test\" script to package.json, or run this in the project folder (replace the command with yours):"),
      h("pre", {}, 'ndx config hench.fullTestCommand "npm test"'),
      h("label", { style: "font-weight:400;display:flex;gap:8px;align-items:center" }, h("input", { type: "checkbox", checked: skipTests, onchange: (e) => { skipTests = e.target.checked; render(); } }), "Build without a test check (not recommended)")) : null,
    ready.length ? h("div", { class: "card" },
      h("div", {}, preflight ? `Branch: ${preflight.branch}` : "Checking your branch…"),
      preflight && preflight.uncommittedFiles ? h("div", { class: "hint" }, `${preflight.uncommittedFiles} files have uncommitted changes. They will not be overwritten, but save or commit them first if they matter.`) : null,
      h("div", { class: "small mute" }, "Nothing is pushed, merged, or sent anywhere. You review everything before it counts as done.")) : null,
    ready.length ? dock(h("span", {}, `${ready.length} to build`), confirming
      ? h("span", { class: "row center" }, h("button", { class: "btn", onclick: () => { confirming = false; render(); } }, "Cancel"), h("button", { class: "btn primary", onclick: async () => { confirming = false; await act(() => api("/api/build", { ids: ready.map((i) => i.id), skipTestGate: skipTests }), "Build started.", false); } }, `Yes, build ${ready.length}`))
      : h("button", { class: "btn primary big", disabled: Boolean(preflight && preflight.testCommand && !preflight.testCommand.found && !skipTests), onclick: () => { confirming = true; render(); } }, `Build ${ready.length} ${ready.length === 1 ? "item" : "items"}`)) : null);
}

// --- review ----------------------------------------------------------------
function review() {
  const pending = toReview();
  const attention = S.items.filter((i) => i.stage === "attention");
  const shipped = S.items.filter((i) => i.stage === "done" && i.reviewed === "accepted");
  const results = S.build.results;
  const cards = pending.map((i) => {
    const r = results[i.id] ?? {};
    let note = "";
    const noteBox = h("textarea", { "aria-label": "What should change?", placeholder: "What should be different?", style: "display:none;min-height:70px", oninput: (e) => { note = e.target.value; } });
    const ask = h("button", { class: "btn", onclick: () => { noteBox.style.display = noteBox.style.display === "none" ? "block" : "none"; send.style.display = noteBox.style.display; } }, "Request changes");
    const send = h("button", { class: "btn", style: "display:none;margin-top:8px", onclick: () => act(() => api("/api/review", { id: i.id, decision: "changes", note }), "Sent back to the build list.", false) }, "Send back");
    return h("div", { class: "card" }, h("b", {}, i.title), r.files?.length ? h("p", { class: "mute small" }, `Built and saved on your branch. ${r.files.length} ${r.files.length === 1 ? "file" : "files"} changed.`) : null,
      i.criteria.length ? [h("div", { class: "small mute" }, "Done when"), h("ul", { class: "plain" }, i.criteria.map((c) => h("li", {}, c)))] : null,
      r.files?.length ? h("details", {}, h("summary", {}, `${r.files.length} files changed`), h("ul", { class: "plain small" }, r.files.map((f) => h("li", {}, f)))) : null,
      r.summary ? h("details", {}, h("summary", {}, "The builder's own notes"), h("p", { class: "small" }, r.summary)) : null,
      h("div", { class: "row", style: "margin-top:10px" }, h("button", { class: "btn primary", onclick: () => act(() => api("/api/review", { id: i.id, decision: "accept" }), "Accepted.", false) }, "Accept"), ask), noteBox, send);
  });
  return h("main", { id: "main" }, h("h1", {}, "Review"),
    h("p", { class: "lead" }, pending.length ? "Check each finished item against its “Done when”." : "Nothing is waiting for review."),
    cards,
    attention.length ? [h("h2", {}, "Needs attention"), attention.map((i) => h("div", { class: "card" }, h("div", { class: "row center" }, h("div", { class: "grow" }, h("b", {}, i.title), h("div", { class: "small mute" }, plainError(results[i.id]?.error || i.failureReason) || "The last build did not finish.")),
      h("button", { class: "btn", onclick: () => act(() => api("/api/retry", { id: i.id }), "Back on the build list.", false) }, "Try again"))))] : null,
    h("h2", {}, "What shipped"),
    shipped.length ? shipped.map((i) => h("div", { class: "card" }, h("b", {}, i.title), h("span", { class: "tag ok", style: "margin-left:8px" }, "Accepted"), i.summary ? h("div", { class: "small mute" }, i.summary) : null)) : h("p", { class: "mute" }, "Accepted items appear here."),
    shipped.length ? h("button", { class: "btn", onclick: downloadShipped }, "Download as Markdown") : null);
}
async function downloadShipped() {
  const res = await fetch("/api/shipped.md", { headers: { "X-Simple-Token": TOKEN } });
  const url = URL.createObjectURL(await res.blob());
  const a = h("a", { href: url, download: "what-shipped.md" }); document.body.append(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}

// --- shell -----------------------------------------------------------------
const SCREENS = { home, add: addScreen, prioritize, clarify, build, review };
function render() {
  const app = document.getElementById("app");
  const active = document.activeElement?.id;
  if (!TOKEN) { app.replaceChildren(h("main", { id: "main" }, h("h1", {}, "Open the link from the terminal"), h("p", { class: "lead" }, "This page needs the private link that “ndx simple” prints when it starts."))); return; }
  if (!S) { app.replaceChildren(h("main", { id: "main" }, loadError ? [h("h1", {}, "Cannot load your project"), h("p", { class: "err" }, loadError), h("button", { class: "btn", onclick: refresh }, "Try again")] : h("p", {}, "Loading…"))); return; }
  const r = route() in SCREENS ? route() : "home";
  const kids = [header(r), SCREENS[r](), h("footer", {}, "Simple works on top of n-dx. For everything else, use the full n-dx dashboard.")];
  if (loadError) kids.splice(1, 0, h("div", { class: "now" }, h("div", { class: "bar err" }, `Connection problem: ${loadError}`)));
  if (toast) kids.push(h("div", { class: "toast", role: "status" }, toast.message, toast.undo && S.undo ? h("button", { onclick: () => act(() => api("/api/undo", {}), "Undone.", false) }, "Undo") : null));
  const keep = lastRoute === r ? snapshot(app) : null;
  app.replaceChildren(...kids);
  if (keep) restore(app, keep);
  lastRoute = r;
  if (active) document.getElementById(active)?.focus();
}

// Re-rendering rebuilds the page. Keep what the user is looking at: open "details" blocks,
// typed text, and the scroll position of log boxes, as long as the screen has not changed.
let lastRoute = null;
function snapshot(app) {
  return {
    open: [...app.querySelectorAll("details")].map((d) => d.open),
    text: [...app.querySelectorAll("textarea, input[type=text]")].map((e) => e.value),
    scroll: [...app.querySelectorAll("pre")].map((e) => [e.scrollTop, e.scrollHeight - e.scrollTop - e.clientHeight < 8]),
  };
}
function restore(app, keep) {
  app.querySelectorAll("details").forEach((d, i) => { if (keep.open[i]) d.open = true; });
  app.querySelectorAll("textarea, input[type=text]").forEach((e, i) => { if (keep.text[i] !== undefined && keep.text[i] !== e.value && !e.value) e.value = keep.text[i]; });
  app.querySelectorAll("pre").forEach((e, i) => { const k = keep.scroll[i]; if (k) e.scrollTop = k[1] ? e.scrollHeight : k[0]; });
}
window.addEventListener("hashchange", () => { confirming = false; render(); if (route() === "build") { preflight = null; refresh(); } else refresh(); });
refresh();
