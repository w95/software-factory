import { checkKeys, isObject, isText } from "./util.mjs";
import { fill, validateScenario } from "./scenario.mjs";

/** What a prototype may be made of. Everything is text, so a person can read what they approve. Pictures are data: addresses. */
export const LIMITS = { files: 60, bytes: 2 * 1024 * 1024, states: 24, flows: 24, steps: 30, shows: 20 };
export const FILE = /^(?!.*(?:^|\/)\.)[\w][\w.-]*(?:\/[\w][\w.-]*)*\.(?:html|css|js|svg|json)$/;
export const SIZES = ["desktop", "phone"];
/** Names of states become names of files. */
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const names = (value) => (typeof value === "string" ? [...value.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((m) => m[1]) : value !== null && typeof value === "object" ? Object.values(value).flatMap(names) : []);
const list = (v) => (Array.isArray(v) ? v : []);
/** Every state, with the title of its screen. */
export const statesOf = (d) => list(d?.screens).flatMap((s) => list(s?.states).map((x) => ({ ...x, screen: s.title })));

function stepProblems(steps, there, at, errors) {
  if (!Array.isArray(steps) || !steps.length || steps.length > LIMITS.steps) return void errors.push(`${at}: list 1 to ${LIMITS.steps} steps`);
  let open = false;
  for (const [i, s] of steps.entries()) {
    const w = `${at}[${i}]`, kind = isObject(s) ? ["open", "click", "fill", "choose", "press", "request"].filter((k) => k in s) : [];
    if (kind.length !== 1) { errors.push(`${w}: each step is one of open, click, fill, choose, press or request`); continue; }
    const k = kind[0]; if (!checkKeys(s, k === "fill" || k === "choose" ? [k, "value"] : [k], w, errors)) continue;
    for (const x of names(s)) if (!there.includes(x)) errors.push(`${w}: nothing gives a value for {{${x}}}. There are: ${there.join(", ")}`);
    if (k === "request") { errors.push(...validateScenario({ id: "S-1", title: "x", covers: ["x"], steps: [{ request: s.request, expect: { status: 200 } }] }).map((e) => `${w}: ${e.replace("steps[0].", "")}`)); continue; }
    if (!isText(s[k])) errors.push(`${w}.${k}: must be a text`);
    if ("value" in s ? typeof s.value !== "string" : k === "fill" || k === "choose") errors.push(`${w}.value: must be a text`);
    if (k === "open") { open = true; if (isText(s.open) && !/^\/(?!\/)/.test(s.open)) errors.push(`${w}.open: start with a single /`); }
    else if (!open) { errors.push(`${w}: open an address first`); open = true; }
  }
}

/**
 * Reads the answer of the designer. "wanted" are the ids of the approved requirements, or null if the run has none. "known" are the names the
 * product's start rule gives. What the factory added about the files is checked here too, so that a missing file is found before a person looks.
 * @param {any} d
 * @param {string[] | null} wanted
 * @param {string[]} known
 */
export function designProblems(d, wanted = null, known = []) {
  const errors = [];
  if (!checkKeys(d, ["title", "summary", "screens", "flows", "no_screen", "prototype"], "design", errors)) return errors;
  if (!isText(d.title)) errors.push("title: required");
  if (!isText(d.summary)) errors.push("summary: say what was decided and why");
  const files = new Set(list(d.prototype?.files).map((f) => f.name)), there = ["run_id", ...known], covered = new Set(), states = new Set(), screens = new Set(), places = new Set();
  for (const x of list(d.prototype?.left_out)) errors.push(`prototype: ${x}`);
  const covers = (v, at) => {
    if (v === undefined) return;
    if (!Array.isArray(v) || !v.every(isText)) return void errors.push(`${at}.covers: must be a list such as ["AC-1"]`);
    for (const id of v) if (wanted?.includes(id)) covered.add(id); else errors.push(`${at}.covers: ${id} is not an approved requirement`);
  };
  for (const k of ["screens", "flows", "no_screen"]) if (d[k] !== undefined && !Array.isArray(d[k])) errors.push(`${k}: must be a list`);
  if (!Array.isArray(d.screens)) errors.push("screens: required, and [] only if nothing in this request can be seen on a screen");
  for (const [n, s] of list(d.screens).entries()) {
    const at = `screens[${n}]`;
    if (!checkKeys(s, ["id", "title", "states"], at, errors)) continue;
    if (!ID.test(s.id ?? "") || s.id.length > 60) errors.push(`${at}.id: use small letters, numbers and hyphens`); else if (screens.has(s.id)) errors.push(`${at}.id: ${s.id} is used twice`);
    screens.add(s.id);
    if (!isText(s.title)) errors.push(`${at}.title: required`);
    if (!list(s.states).length) errors.push(`${at}.states: list at least one`);
    for (const [m, x] of list(s.states).entries()) {
      const w = `${at}.states[${m}]`;
      if (!checkKeys(x, ["id", "title", "when", "covers", "size", "prototype", "shows", "product"], w, errors)) continue;
      if (!ID.test(x.id ?? "") || x.id.length > 60) errors.push(`${w}.id: use small letters, numbers and hyphens`); else if (states.has(x.id)) errors.push(`${w}.id: ${x.id} is used twice`);
      states.add(x.id);
      for (const k of ["title", "when"]) if (!isText(x[k])) errors.push(`${w}.${k}: required`);
      covers(x.covers, w);
      if (x.size !== undefined && !SIZES.includes(x.size)) errors.push(`${w}.size: use ${SIZES.join(" or ")}`);
      const file = /^([^?#\s]+\.html)(?:\?[^#\s]*)?(?:#\S*)?$/.exec(x.prototype ?? "")?.[1], place = `${x.prototype} ${x.size ?? SIZES[0]}`;
      if (!file) errors.push(`${w}.prototype: use a file of the prototype and a place in it, such as index.html#${x.id}`);
      else if (!files.has(file)) errors.push(`${w}.prototype: there is no file /task/out/prototype/${file}`);
      if (places.has(place)) errors.push(`${w}.prototype: another state has the same address, so nobody could see the difference`);
      places.add(place);
      if (!list(x.shows).length || x.shows.length > LIMITS.shows || !x.shows.every((t) => isText(t) && t.length <= 200)) errors.push(`${w}.shows: list 1 to ${LIMITS.shows} short texts that must be visible`);
      else if (names(x.shows).length) errors.push(`${w}.shows: use only words that are the same in the prototype and in the product, without {{…}}`);
      if (!checkKeys(x.product, ["steps", "manual"], `${w}.product`, errors)) continue;
      if (("steps" in x.product) === ("manual" in x.product)) errors.push(`${w}.product: give either "steps" or "manual"`);
      else if ("manual" in x.product) { if (!isText(x.product.manual)) errors.push(`${w}.product.manual: say why no program can get there`); }
      else stepProblems(x.product.steps, there, `${w}.product.steps`, errors);
    }
  }
  if (states.size > LIMITS.states) errors.push(`screens: ${states.size} states, and ${LIMITS.states} are allowed. Leave out those that show nothing new`);
  if (states.size && !files.has("index.html")) errors.push("prototype: there is no file /task/out/prototype/index.html");
  const flows = new Set();
  if (list(d.flows).length > LIMITS.flows) errors.push(`flows: use at most ${LIMITS.flows}`);
  for (const [n, f] of list(d.flows).entries()) {
    const at = `flows[${n}]`;
    if (!checkKeys(f, ["id", "title", "covers", "from", "steps"], at, errors)) continue;
    if (!/^F-\d{1,4}$/.test(f.id ?? "")) errors.push(`${at}.id: use F-1, F-2, …`); else if (flows.has(f.id)) errors.push(`${at}.id: ${f.id} is used twice`);
    flows.add(f.id);
    if (!isText(f.title)) errors.push(`${at}.title: required`);
    covers(f.covers, at);
    if (!states.has(f.from)) errors.push(`${at}.from: there is no state "${f.from}"`);
    if (!list(f.steps).length || f.steps.length > LIMITS.steps) errors.push(`${at}.steps: list 1 to ${LIMITS.steps} steps`);
    for (const [m, s] of list(f.steps).entries()) {
      if (!checkKeys(s, ["click", "to"], `${at}.steps[${m}]`, errors)) continue;
      if (!isText(s.click)) errors.push(`${at}.steps[${m}].click: name what a person clicks`);
      if (!states.has(s.to)) errors.push(`${at}.steps[${m}].to: there is no state "${s.to}"`);
    }
  }
  const none = new Set();
  for (const [n, x] of list(d.no_screen).entries()) {
    if (!checkKeys(x, ["id", "why"], `no_screen[${n}]`, errors)) continue;
    if (!wanted?.includes(x.id)) errors.push(`no_screen[${n}].id: ${x.id} is not an approved requirement`);
    if (!isText(x.why)) errors.push(`no_screen[${n}].why: say why it has no screen`);
    if (covered.has(x.id)) errors.push(`no_screen[${n}]: ${x.id} is covered by a state or a flow already`);
    none.add(x.id);
  }
  for (const id of wanted ?? []) if (!covered.has(id) && !none.has(id)) errors.push(`${id}: no state and no flow covers it, and no_screen does not say why`);
  if (!wanted && !states.size) errors.push("screens: list at least one");
  return errors;
}

/** One step as a person would say it. */
export function stepInWords(s) {
  if ("open" in s) return `open ${s.open}`;
  if ("click" in s) return `click "${s.click}"`;
  if ("fill" in s) return `write "${s.value}" into "${s.fill}"`;
  if ("choose" in s) return `choose "${s.value}" in "${s.choose}"`;
  if ("press" in s) return `press ${s.press}`;
  const q = s.request ?? {}; return `prepare data: ${q.method ?? "GET"} ${q.path}${q.json !== undefined ? ` with ${JSON.stringify(q.json)}` : q.form ? ` with the form ${JSON.stringify(q.form)}` : ""}${q.headers ? ` (${Object.entries(q.headers).map(([k, v]) => `${k}: ${v}`).join(", ")})` : ""}`;
}
/** The design for agents and for the terminal. The values of the start rule are put in, because agents start the same product. */
export function designInWords(d, values = {}) {
  const put = (s) => { try { return fill(s, { ...values, run_id: "a new word each time" }); } catch { return s; } }, covers = (c) => (list(c).length ? ` (${c.join(", ")})` : "");
  return [
    d.title, "", d.summary,
    ...list(d.screens).flatMap((s) => ["", `Screen: ${s.title}`, ...list(s.states).flatMap((x) => [
      `- ${x.id}: ${x.title}${covers(x.covers)}`, `  When: ${x.when}`, `  Prototype: ${x.prototype}${x.size === "phone" ? ", on a phone" : ""}`, `  Visible: ${list(x.shows).map((t) => `"${t}"`).join(", ")}`,
      x.product?.manual ? `  In the product: a person checks this, because ${x.product.manual}` : `  In the product: ${list(x.product?.steps).map((p) => stepInWords(put(p))).join(", then ")}`,
    ])]),
    ...(list(d.flows).length ? ["", "Ways through it:", ...d.flows.map((f) => `- ${f.id}: ${f.title}${covers(f.covers)}. From ${f.from}: ${list(f.steps).map((s) => `click "${s.click}", which leads to ${s.to}`).join(", then ")}`)] : []),
    ...(list(d.no_screen).length ? ["", "Without a screen:", ...d.no_screen.map((x) => `- ${x.id}: ${x.why}`)] : []),
  ].join("\n");
}
/** An answer that failed its check can have any shape. */
export const designForPeople = (d) => { try { return designInWords(d); } catch { return JSON.stringify(d, null, 2); } };
