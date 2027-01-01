import { coverageErrors, texts, validateScenario } from "./scenario.mjs";
import { checkKeys, isNumber, isObject, isText } from "./util.mjs";

const TOP = ["title", "outcome", "acceptance", "not_included", "hidden"];

/** Every {{name}} in a value, wherever it is. */
export const names = (value) => (typeof value === "string" ? [...value.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((m) => m[1]) : value !== null && typeof value === "object" ? Object.values(value).flatMap(names) : []);

/**
 * Reads the answer of the agent that writes requirements. A field with another name is an error, so a hidden
 * test cannot end up in a part that other agents read. "known" are the names the product's start rule gives.
 */
export function requirementProblems(r, known = []) {
  const errors = [];
  if (!checkKeys(r, TOP, "requirements", errors)) return errors;
  if (!isText(r.title)) errors.push("title: required");
  if (checkKeys(r.outcome, ["goal", "metric", "review_after_days"], "outcome", errors)) {
    if (!isText(r.outcome.goal)) errors.push("outcome.goal: say who gets what out of it");
    if (!Number.isInteger(r.outcome.review_after_days) || r.outcome.review_after_days < 1) errors.push("outcome.review_after_days: use a whole number of days");
    const m = r.outcome.metric;
    if (checkKeys(m, ["name", "source", "baseline", "target"], "outcome.metric", errors)) {
      if (!isText(m.name)) errors.push("outcome.metric.name: say what is counted");
      if (!isText(m.source)) errors.push("outcome.metric.source: say where the number comes from");
      if (m.baseline !== null && !isNumber(m.baseline)) errors.push("outcome.metric.baseline: use a number that somebody measured, or null");
      if (!isNumber(m.target)) errors.push("outcome.metric.target: required number");
    }
  }
  if (r.not_included !== undefined && !(Array.isArray(r.not_included) && r.not_included.every(isText))) errors.push("not_included: must be a list of texts");

  let usable = Array.isArray(r.acceptance) && r.acceptance.length > 0;
  if (!usable) errors.push("acceptance: list at least one criterion");
  const seen = new Set();
  for (const [i, a] of (usable ? r.acceptance : []).entries()) {
    const at = `acceptance[${i}]`;
    if (!checkKeys(a, ["id", "text", "manual"], at, errors)) { usable = false; continue; }
    if (!/^AC-\d+$/.test(a.id ?? "")) errors.push(`${at}.id: use AC-1, AC-2, …`);
    if (seen.has(a.id)) errors.push(`${at}.id: ${a.id} is used twice`);
    seen.add(a.id);
    if (!isText(a.text)) errors.push(`${at}.text: required`);
    if (a.manual !== undefined && !isText(a.manual)) errors.push(`${at}.manual: say why a person must check this`);
  }

  if (!checkKeys(r.hidden, ["scenarios"], "hidden", errors)) return errors;
  const list = r.hidden.scenarios;
  if (!Array.isArray(list)) return [...errors, "hidden.scenarios: must be a list"];
  if (list.length > 40) errors.push("hidden.scenarios: use at most 40");
  const ids = new Set();
  let whole = true;
  for (const [i, s] of list.entries()) {
    // Only requirements have this field. The scenario files of a factory folder stay as they are.
    const { new_from, ...test } = isObject(s) ? s : {}, own = validateScenario(isObject(s) ? test : s), last = Array.isArray(s?.steps) ? s.steps.length : 0;
    if (isObject(s) && new_from !== null && !(Number.isInteger(new_from) && new_from >= 1 && new_from <= last)) own.push(`new_from: the number of the first step that needs what is asked for, from 1 to ${last}, or null if the whole test must pass today already`);
    if (own.length) { whole = false; errors.push(...own.map((e) => `hidden.scenarios[${i}] ${e}`)); continue; }
    if (ids.has(s.id)) errors.push(`hidden.scenarios[${i}] id: ${s.id} is used twice`);
    ids.add(s.id);
    const there = new Set(["run_id", ...known]);
    for (const [n, step] of s.steps.entries()) {
      for (const x of names([step.request, step.expect])) if (!there.has(x)) errors.push(`${s.id} step ${n + 1}: nothing gives a value for {{${x}}}. There are: ${[...there].join(", ")}`);
      for (const x of Object.keys(step.capture ?? {})) there.add(x);
    }
  }
  // The same test under a manual criterion would be ignored, and a criterion without a test would never be checked.
  if (usable && whole) errors.push(...coverageErrors(r, list));
  return errors;
}

/** The part that every agent may read. Only named fields get through, so nothing new can slip out. */
export function openPart(r) {
  const { title, outcome, acceptance, not_included } = r;
  return { title, outcome, acceptance: (Array.isArray(acceptance) ? acceptance : []).map(({ id, text, manual }) => ({ id, text, ...(manual ? { manual } : {}) })), ...(not_included?.length ? { not_included } : {}) };
}

/** The same in words, for prompts and for the terminal. Never holds a hidden test. */
export function inWords(r) {
  const { title, outcome: o, acceptance, not_included } = openPart(r), m = isObject(o?.metric) ? o.metric : null;
  return [
    title, "", `Goal: ${o?.goal}`,
    ...(m ? [`Success: ${m.name}, from ${m.baseline ?? "a value that nobody has measured yet"} to ${m.target}. Measured by: ${m.source}. Looked at after ${o.review_after_days} days.`] : []),
    "", "What must be true:", ...acceptance.map((a) => `- ${a.id}: ${a.text}${a.manual ? ` (a person checks this: ${a.manual})` : ""}`),
    ...(not_included ? ["", "Not part of this:", ...not_included.map((x) => `- ${x}`)] : []),
  ].join("\n");
}

/** One hidden test as lines a person can read before approving it. */
export function testInWords(s) {
  const short = (v) => (typeof v === "string" ? v : JSON.stringify(v));
  return s.steps.map(({ request: q, expect: e, capture }) => {
    const sent = q.json !== undefined ? ` with ${JSON.stringify(q.json)}` : q.form ? ` with the form ${JSON.stringify(q.form)}` : "", heads = Object.entries(q.headers ?? {}).map(([k, v]) => `${k}: ${v}`).join(", ");
    const wants = [`status ${e.status}`, ...Object.entries(e.json ?? {}).map(([p, v]) => `${p} ${isObject(v) ? Object.entries(v).map(([k, x]) => `${k} ${short(x)}`).join(" and ") : `is ${short(v)}`}`), ...Object.entries(e.headers ?? {}).map(([p, v]) => `header ${p} ${isObject(v) ? Object.entries(v).map(([k, x]) => `${k} ${short(x)}`).join(" and ") : `is ${short(v)}`}`),
      ...texts(e.body_contains).map((t) => `the answer contains "${t}"`), ...texts(e.body_lacks).map((t) => `the answer does not contain "${t}"`), ...(e.max_ms !== undefined ? [`at most ${e.max_ms} ms`] : [])];
    return `${q.method ?? "GET"} ${q.path}${sent}${heads ? ` (${heads})` : ""} → ${wants.join(", ")}${capture ? `. Keeps ${Object.keys(capture).join(", ")}` : ""}`;
  });
}

/** Everything, for the terminal of the person who decides. An answer that failed its check can have any shape. */
export function forPeople(r) {
  try { return `${inWords(r)}\n\nHidden tests, which the building agent never sees:\n${r.hidden.scenarios.map((s) => `${s.id}: ${s.title} (${s.covers.join(", ")}${s.new_from === undefined ? "" : s.new_from === null ? ", passes today already" : `, new from step ${s.new_from}`})\n${testInWords(s).map((l) => `  ${l}`).join("\n")}`).join("\n")}`; } catch { return JSON.stringify(r, null, 2); }
}
