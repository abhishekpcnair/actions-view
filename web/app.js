import { simulate } from "./engine.js";
import { samples } from "./samples.js";

const $ = (id) => document.getElementById(id);
const plain = ["ref_kind", "ref_name", "head", "base", "message", "repository", "default_branch", "actor", "number",
  "cron", "run_name", "conclusion", "tag", "comment"];
const ticks = ["draft", "fork", "merged", "no_files", "prerelease", "on_pull"];
const events = ["push", "pull_request", "workflow_dispatch", "schedule", "release", "workflow_run", "pull_request_target",
  "issues", "issue_comment", "pull_request_review", "pull_request_review_comment", "merge_group", "repository_dispatch",
  "create", "delete", "branch_protection_rule", "check_run", "check_suite", "deployment", "deployment_status", "discussion",
  "discussion_comment", "fork", "gollum", "image_version", "label", "milestone", "page_build", "public", "registry_package",
  "status", "watch"];
const names = { workflow_dispatch: "manual run", workflow_run: "another workflow ran", merge_group: "merge queue", repository_dispatch: "custom event", gollum: "wiki change" };
const failed = new Set();
const known = new Map();
const given = new Map();
const called = new Map();
// Values once asked for, by job path. The top list is under "".
const asked = new Map();
// Boxes the person types in. They live on between runs, so typing does not lose the cursor.
const boxes = new Map();
const words = { run: "Runs", failed: "Failed", skipped: "Skipped", unknown: "Unknown", some: "Varies", idle: "Not started" };

function make(tag, props = {}, ...kids) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids.filter((kid) => kid != null));
  return node;
}

/** Turns `code` marks from the core into elements, without touching innerHTML. */
function prose(text) {
  return text.split("`").map((part, i) => (i % 2 ? make("code", { textContent: part }) : part));
}

const event = () => $("event").value;

function request() {
  const out = { workflow: $("workflow").value, event: event(), failed: [...failed], known: [...known].filter(([, v]) => v !== ""), inputs: [...given], called: [...called] };
  out.action = event() === "repository_dispatch" ? $("custom").value.trim() : $("action").value;
  for (const id of plain) out[id] = $(id).value.trim();
  for (const id of ticks) out[id] = $(id).checked;
  out.labels = $("labels").value.split(",");
  out.files = $("no_files").checked ? [] : $("files").value.split("\n");
  return out;
}

function showFields() {
  const now = event();
  for (const box of document.querySelectorAll("[data-for]")) box.hidden = !box.dataset.for.split(" ").includes(now);
  $("merged_box").hidden = !now.startsWith("pull_request") || $("action").value !== "closed";
  // The type of a release event already tells these two.
  $("draft").parentElement.hidden ||= now === "release" && ["published", "released", "prereleased"].includes($("action").value);
  $("prerelease").parentElement.hidden ||= ["released", "prereleased"].includes($("action").value);
  $("conclusion_box").hidden = now !== "workflow_run" || $("action").value !== "completed";
  $("action_box").hidden = $("action").options.length < 2;
  $("files").disabled = $("no_files").checked;
}

/** Fills a list and keeps the choice when it is still there. Says whether the choice changed. */
function fill(select, values, first) {
  const old = select.value;
  if (values.length === select.options.length && values.every((value, i) => select.options[i].value === value)) return false;
  select.replaceChildren(...values.map((value) => make("option", { value, textContent: value.replaceAll("_", " ") })));
  select.value = values.includes(old) ? old : first ?? values[0] ?? "";
  return select.value !== old;
}

let listens = null;
function drawEvents(declared) {
  const next = declared.join();
  if (next === listens) return;
  listens = next;
  const now = event() || "push";
  const mine = events.filter((name) => declared.includes(name));
  const group = (label, list) => make("optgroup", { label }, ...list.map((name) => make("option", { value: name, textContent: names[name] ?? name.replaceAll("_", " ") })));
  $("event").replaceChildren(...(mine.length ? [group("In this workflow", mine)] : []), group(mine.length ? "Not in this workflow" : "Events", events.filter((name) => !mine.includes(name))));
  $("event").value = now;
}

let watching = "";
/** Fits the choices to the file and the event. Says whether that changed the question. */
function drawChoices(result) {
  drawEvents(result.events);
  let changed = fill($("action"), result.types, result.usual);
  changed = fill($("cron"), result.crons) || changed;
  // A plain name can be filled in. A pattern needs the person.
  const name = result.watched.find((text) => !/[*?+[\]!]/.test(text)) ?? "";
  if (name !== watching) {
    if ($("run_name").value === watching) { $("run_name").value = name; changed = true; }
    watching = name;
  }
  return changed;
}

let shape = "";
function drawInputs(inputs) {
  const next = JSON.stringify(inputs);
  if (next === shape) return false;
  shape = next;
  given.clear();
  $("inputs").replaceChildren(...inputs.map((input) => {
    const id = `input-${input.name}`;
    let start = input.default;
    let control;
    if (input.type === "boolean") {
      start = start === "true" ? "true" : "false";
      control = make("select", { id }, ...["false", "true"].map((v) => make("option", { value: v, textContent: v })));
    } else if (input.type === "choice") {
      start = start || input.options[0] || "";
      control = make("select", { id }, ...input.options.map((v) => make("option", { value: v, textContent: v })));
    } else {
      control = make("input", { id });
    }
    control.value = start;
    given.set(input.name, start);
    control.addEventListener("input", () => { given.set(input.name, control.value); refresh(); });
    return make("div", { className: "field" },
      make("label", { htmlFor: id, textContent: input.name + (input.required ? " (required)" : "") }),
      control, input.about ? make("small", { textContent: input.about }) : null);
  }));
  return true;
}

const bare = (path) => path.slice(path.lastIndexOf("/") + 1);

/** The boxes for one owner. A box stays while it holds a value, so an answer can be changed. */
function asks(owner, missing) {
  if (!asked.has(owner)) asked.set(owner, new Set());
  const paths = asked.get(owner);
  missing.forEach((path) => paths.add(path));
  return [...paths].filter((path) => known.get(path) || missing.includes(path)).map((path) => {
    const key = `${owner} ${path}`;
    if (!boxes.has(key)) {
      const box = make("input", { placeholder: "true, false or text", spellcheck: false });
      box.addEventListener("input", () => { known.set(path, box.value); refresh(); });
      const place = path.slice(0, path.length - bare(path).length - 1);
      boxes.set(key, make("label", { className: "ask" }, make("code", { textContent: bare(path) }), owner || !place ? null : ` in ${place}`, box));
    }
    const label = boxes.get(key);
    const box = label.querySelector("input");
    if (box.value !== (known.get(path) ?? "")) box.value = known.get(path) ?? "";
    return label;
  });
}

function drawAsks(jobs) {
  const nodes = asks("", [...new Set(jobs.flatMap((job) => job.missing))]);
  $("asks").hidden = nodes.length === 0;
  $("ask_list").replaceChildren(...nodes);
}

/** Gives each job a vertical track that stays reserved until its last dependent. */
function lanes(jobs) {
  const at = new Map(jobs.map((job, i) => [job.id, i]));
  const last = jobs.map((_, i) => i);
  jobs.forEach((job, i) => job.needs.forEach((need) => { last[at.get(need)] = Math.max(last[at.get(need)], i); }));
  const busy = [];
  return {
    at,
    lane: jobs.map((_, i) => {
      let k = busy.findIndex((until) => until < i);
      if (k < 0) k = busy.length;
      busy[k] = last[i];
      return k;
    }),
  };
}

function inOrder(jobs) {
  const ids = new Set();
  const out = [];
  const left = [...jobs];
  while (left.length) {
    const i = left.findIndex((job) => job.needs.every((need) => ids.has(need)));
    if (i < 0) return jobs.map((job) => ({ ...job, needs: [] })); // Only for files the core refused.
    const [job] = left.splice(i, 1);
    ids.add(job.id);
    out.push(job);
  }
  return out;
}

let map = null;
function drawTracks() {
  const board = $("board");
  board.querySelector("svg")?.remove();
  if (!map) return;
  const { jobs, at, lane } = map;
  // Wide graphs get tighter tracks, so the text keeps at least two thirds of the board.
  const gaps = Math.max(0, ...lane);
  const step = Math.min(22, Math.max(5, (board.clientWidth / 3 - 42) / Math.max(1, gaps)));
  const label = 42 + gaps * step;
  board.style.setProperty("--tracks", `${label}px`);
  const rows = [...board.children].filter((node) => node.matches(".job"));
  const y = rows.map((row) => row.offsetTop + 24);
  const x = (i) => 10 + lane[i] * step;
  const parts = [];
  const colour = { run: "#17324d", failed: "#c8321f", unknown: "#8f5600", skipped: "#9fb0bb", idle: "#9fb0bb" };
  const order = { idle: 0, skipped: 0, unknown: 1, failed: 2, run: 3 };
  const edges = jobs.flatMap((job, i) => job.needs.map((need) => ({ from: at.get(need), to: i })));
  edges.sort((a, b) => order[jobs[a.from].state] - order[jobs[b.from].state]);
  // Thousands of lines on one row say nothing and freeze the page.
  for (const { from, to } of edges.slice(-5000)) {
    const turn = Math.min(step, 12, Math.abs(x(to) - x(from)));
    const side = Math.sign(x(to) - x(from));
    const path = side === 0 ? `M${x(from)} ${y[from]}V${y[to]}`
      : `M${x(from)} ${y[from]}V${y[to] - turn}L${x(from) + side * turn} ${y[to]}H${x(to)}`;
    const quiet = ["skipped", "idle"].includes(jobs[from].state);
    parts.push(`<path d="${path}" fill="none" stroke="${colour[jobs[from].state]}" stroke-width="${quiet ? 1.5 : 2.5}" stroke-linejoin="round"/>`);
  }
  jobs.forEach((job, i) => {
    const c = colour[job.state];
    const cx = x(i), cy = y[i];
    parts.push(`<path d="M${cx + 11} ${cy}H${label - 6}" stroke="${c}" stroke-width="1" stroke-dasharray="1 4"/>`);
    if (job.state === "run") parts.push(`<circle cx="${cx}" cy="${cy}" r="7" fill="${c}"/>`);
    else if (job.state === "failed") parts.push(`<circle cx="${cx}" cy="${cy}" r="9" fill="${c}"/><path d="M${cx - 4} ${cy - 4}l8 8m0-8l-8 8" stroke="#fff" stroke-width="2.5"/>`);
    else if (job.state === "unknown") parts.push(`<circle cx="${cx}" cy="${cy}" r="8.5" fill="#fff" stroke="${c}" stroke-width="2.5"/><text x="${cx}" y="${cy + 4.5}" text-anchor="middle" font-size="13" font-weight="700" fill="${c}">?</text>`);
    else parts.push(`<circle cx="${cx}" cy="${cy}" r="6" fill="#fffefa" stroke="${c}" stroke-width="2.5"/>`);
  });
  board.insertAdjacentHTML("afterbegin", `<svg width="${label}" height="${board.offsetHeight}" aria-hidden="true">${parts.join("")}</svg>`);
}

const open = new Set();
/** A part that opens and closes, and is remembered under `key`. */
function fold(key, className, title, ...kids) {
  const box = make("details", { className, open: open.has(key) }, make("summary", {}, ...prose(title)), ...kids);
  box.addEventListener("toggle", () => { box.open ? open.add(key) : open.delete(key); drawTracks(); });
  return box;
}

function rule(doc) { return make("a", { href: doc, target: "_blank", rel: "noreferrer", textContent: "Rule" }); }

/** The state word, then the reason. The core's sentence often opens with that word; then it is set bold. */
function explain(state, reason, doc) {
  const word = words[state];
  const opens = reason.startsWith(word);
  const text = make("p", { className: "text" }, make("span", { className: "state", textContent: opens || !reason ? word : `${word}. ` }));
  text.append(...prose(opens ? reason.slice(word.length) : reason));
  if (doc && reason && state !== "idle") text.append(" ", rule(doc));
  return text;
}

function failButton(key, name, isFailed, undo) {
  const button = make("button", { type: "button", textContent: isFailed ? "Undo" : "Fail it" });
  button.dataset.key = key;
  button.setAttribute("aria-label", isFailed ? `Let ${name} succeed` : `Mark ${name} as failed`);
  button.addEventListener("click", () => { isFailed ? undo() : failed.add(key); refresh(); });
  return button;
}

function drawSteps(job) {
  const count = (state) => job.steps.filter((step) => step.state === state).length;
  const parts = [["failed", "failed"], ["skipped", "skipped"], ["some", "in some matrix jobs"], ["unknown", "unknown"]]
    .filter(([state]) => count(state)).map(([state, word]) => `${count(state)} ${word}`);
  const title = `${job.steps.length} ${job.steps.length === 1 ? "step" : "steps"}${parts.length ? `: ${parts.join(", ")}` : ""}`;
  const list = make("ol", { className: "steps" }, ...job.steps.map((step, i) => {
    const key = `${job.path}#${i}`;
    const item = make("li", { className: step.state }, make("div", {}, make("strong", { textContent: step.name }), explain(step.state, step.reason, step.doc)));
    const canFail = ["run", "some"].includes(step.state) || failed.has(key);
    if (canFail) item.append(failButton(key, `step ${step.name}`, failed.has(key), () => failed.delete(key)));
    return item;
  }));
  const wanted = asks(job.path, [...new Set(job.steps.flatMap((step) => step.missing))]);
  return fold(`${job.path} steps`, "more", title, wanted.length ? make("div", { className: "wanted" }, ...wanted) : null, list);
}

/** The box for the file a job calls. Two jobs may call the same file, so it is drawn once. */
function drawFile(job, drawn) {
  if (drawn.has(job.file)) return make("p", { className: "note" }, ...prose(`Calls \`${job.file}\`, the same file as \`${drawn.get(job.file)}\`.`));
  drawn.set(job.file, job.path);
  const key = `file ${job.file}`;
  if (!boxes.has(key)) {
    const box = make("textarea", { rows: 8, spellcheck: false, wrap: "off" });
    box.setAttribute("aria-label", `Contents of ${job.file}`);
    box.addEventListener("input", () => { called.set(job.file, box.value); refresh(); });
    boxes.set(key, box);
  }
  const box = boxes.get(key);
  if (box.value !== (called.get(job.file) ?? "")) box.value = called.get(job.file) ?? "";
  return fold(key, "more", job.opened ? `Called file \`${job.file}\`` : `Paste \`${job.file}\` to see the jobs inside`, box);
}

function drawJob(job, all, drawn) {
  const inner = all.get(job.path) ?? [];
  const name = make("div", {}, make("h3", { textContent: job.id }));
  if (job.title && job.title !== job.id) name.append(make("div", { className: "title", textContent: job.title }));
  const why = make("div", { className: "why" }, explain(job.state, job.reason, job.doc));
  const live = job.state !== "skipped" && job.state !== "idle";
  if (job.parent && job.needs.length) name.append(make("div", { className: "title", textContent: `after ${job.needs.join(", ")}` }));
  if (job.matrix && live) {
    if (job.legs_known) {
      why.append(fold(`${job.path} legs`, "legs", job.legs.length === 1 ? "1 matrix job" : `${job.legs.length} matrix jobs`,
        make("ul", {}, ...job.legs.map((leg) => make("li", { textContent: leg })))));
    } else {
      why.append(make("p", { className: "legs" }, ...prose(job.legs_why)));
    }
  }
  for (const note of job.notes) why.append(make("p", { className: "note" }, ...prose(note)));
  if (job.steps.length) why.append(drawSteps(job));
  if (job.file && live) why.append(drawFile(job, drawn));
  const row = make("article", { className: `job ${job.state}` }, name, why);
  if ((job.state === "run" || job.state === "failed") && !job.opened) {
    row.append(failButton(job.path, job.id, job.state === "failed", () => {
      for (const key of [...failed]) if (key === job.path || key.startsWith(`${job.path}#`)) failed.delete(key);
    }));
  }
  if (inner.length) row.append(make("div", { className: "inner" }, ...inner.map((kid) => drawJob(kid, all, drawn))));
  return row;
}

function draw(result) {
  const all = new Map();
  for (const job of result.jobs) all.has(job.parent) ? all.get(job.parent).push(job) : all.set(job.parent, [job]);
  const jobs = inOrder(all.get("") ?? []);
  // A job that calls a file stands for the jobs inside it, once those are known.
  const leaves = result.jobs.filter((job) => !all.has(job.path));
  const count = (state) => leaves.filter((job) => job.state === state).length;
  const verdict = document.querySelector(".verdict");
  const going = count("run") + count("failed");
  let headline = `${going} of ${leaves.length} ${leaves.length === 1 ? "job runs" : "jobs run"}`;
  let tone = "yes";
  // Do not let a count hide the jobs nobody can be sure about.
  if (count("unknown")) headline = going ? `At least ${headline}` : "No job is sure to run";
  if (result.starts === "no") { headline = result.error ? "Not a valid workflow" : "Does not start"; tone = "no"; }
  if (result.starts === "unknown") { headline = result.error ? "Could not read this" : "May not start"; tone = "unknown"; }
  if (!$("workflow").value.trim()) { headline = "Waiting for a workflow"; tone = "yes"; }
  verdict.className = `verdict ${tone}`;
  $("headline").textContent = headline;
  const extra = [];
  if (result.starts !== "no" && count("unknown")) extra.push(`${count("unknown")} unknown.`);
  if (result.starts === "unknown" && !result.error) extra.push("If it does start, this is what happens.");
  $("why").replaceChildren(...prose([result.reason, ...extra].join(" ")));
  if (result.doc) $("why").append(" ", make("a", { href: result.doc, target: "_blank", rel: "noreferrer", textContent: "Rule" }));

  const board = $("board");
  const focused = document.activeElement;
  const spot = focused?.scrollTop;
  drawAsks(result.jobs);
  const { at, lane } = lanes(jobs);
  map = jobs.length ? { jobs, at, lane } : null;
  const drawn = new Map();
  board.replaceChildren(...jobs.map((job) => drawJob(job, all, drawn)));
  // Redrawing moves the focused box or replaces the pressed button, so give the focus back.
  const key = focused?.dataset?.key;
  const target = key ? board.querySelector(`[data-key="${CSS.escape(key)}"]`) : focused;
  if (target?.isConnected && target !== document.activeElement) { target.focus({ preventScroll: true }); target.scrollTop = spot; }
  drawTracks();
}

let turn = 0;
async function refresh() {
  showFields();
  const mine = ++turn;
  try {
    let result = await simulate(request());
    if (mine !== turn) return;
    const fresh = [drawChoices(result), drawInputs(result.inputs)];
    showFields();
    if (fresh.includes(true)) result = await simulate(request());
    if (mine === turn) draw(result);
  } catch (error) {
    if (mine !== turn) return;
    document.querySelector(".verdict").className = "verdict no";
    $("headline").textContent = "The simulator stopped";
    $("why").textContent = error.message;
    $("asks").hidden = true;
    map = null;
    $("board").replaceChildren();
  }
}

/** Another workflow starts clean: answers and files given for the last one do not belong to it. */
function forget() {
  for (const kept of [failed, known, asked, boxes, called, open]) kept.clear();
}

function load(sample) {
  $("workflow").value = sample.text;
  $("files").value = sample.files ?? "";
  forget();
  for (const [file, body] of Object.entries(sample.called ?? {})) called.set(file, body);
  for (const key of sample.open ?? []) open.add(key);
  refresh();
}

drawEvents([]);
$("sample").append(...samples.map((sample, i) => make("option", { value: String(i), textContent: sample.name })));
$("sample").addEventListener("change", (e) => { if (e.target.value) load(samples[e.target.value]); e.target.value = ""; });
$("facts").addEventListener("submit", (e) => e.preventDefault());
$("facts").addEventListener("input", (e) => { if (!e.target.closest("#inputs")) refresh(); });
$("workflow").addEventListener("beforeinput", (e) => {
  const box = e.target;
  if (box.selectionStart === 0 && box.selectionEnd === box.value.length) forget();
});
$("workflow").addEventListener("input", () => { failed.clear(); refresh(); });
$("event").addEventListener("change", refresh);
new ResizeObserver(drawTracks).observe($("board"));
load(samples[0]);
