import path from "node:path";
import vm from "node:vm";
import { FactoryError, checkKeys, isNumber, isObject, isText, readYaml, yamlFiles } from "./util.mjs";

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"];
const MATCHERS = ["equals", "contains", "matches", "exists", "min", "max", "length"];

/** "body_contains" and "body_lacks" take one text or a list. Every text of a list counts. */
export const texts = (v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

export function validateScenario(s) {
  const errors = [];
  if (!checkKeys(s, ["id", "title", "covers", "steps"], "scenario", errors)) return errors;
  if (!/^S-\d+$/.test(s.id ?? "")) errors.push("id: use S-1, S-2, …");
  if (!isText(s.title)) errors.push("title: required");
  if (!Array.isArray(s.covers) || s.covers.length === 0) errors.push("covers: list the criteria this proves, such as [AC-1]");
  if (!Array.isArray(s.steps) || s.steps.length === 0) return [...errors, "steps: at least one is required"];
  s.steps.forEach((step, i) => {
    const w = `steps[${i}]`;
    if (!checkKeys(step, ["request", "expect", "capture"], w, errors)) return;
    if (checkKeys(step.request, ["method", "path", "headers", "json", "form"], `${w}.request`, errors)) {
      const { headers, json, form } = step.request;
      if (headers !== undefined && !(isObject(headers) && Object.entries(headers).every(([k, v]) => /^[\w-]+$/.test(k) && typeof v === "string"))) errors.push(`${w}.request.headers: must map a name to a text`);
      if (form !== undefined && !(isObject(form) && Object.values(form).every((v) => ["string", "number", "boolean"].includes(typeof v)))) errors.push(`${w}.request.form: must map a field to a value`);
      if (form !== undefined && json !== undefined) errors.push(`${w}.request: use json or form, not both`);
      if (!METHODS.includes(step.request.method ?? "GET")) errors.push(`${w}.request.method: use one of ${METHODS.join(", ")}`);
      if (!/^\/(?!\/)/.test(step.request.path ?? "")) errors.push(`${w}.request.path: start with a single /`);
    }
    if (checkKeys(step.expect, ["status", "body_contains", "body_lacks", "headers", "json", "max_ms"], `${w}.expect`, errors)) {
      const e = step.expect;
      if (!Number.isInteger(e.status)) errors.push(`${w}.expect.status: required`);
      for (const k of ["body_contains", "body_lacks"]) if (e[k] !== undefined && !(texts(e[k]).length && texts(e[k]).every(isText))) errors.push(`${w}.expect.${k}: must be a text or a list of texts`);
      for (const part of ["json", "headers"]) if (e[part] !== undefined) {
        if (!isObject(e[part])) errors.push(`${w}.expect.${part}: must be a mapping of ${part === "json" ? "path" : "name"} to value`);
        else for (const [p, m] of Object.entries(e[part])) {
          if (!isObject(m)) continue;
          const keys = Object.keys(m);
          if (keys.length === 0) errors.push(`${w}.expect.${part}["${p}"]: empty check`);
          for (const k of keys) if (!MATCHERS.includes(k)) errors.push(`${w}.expect.${part}["${p}"]: unknown check "${k}"`);
          if (m.matches !== undefined) try { new RegExp(m.matches); } catch { errors.push(`${w}.expect.${part}["${p}"]: invalid pattern`); }
        }
      }
      if (e.max_ms !== undefined && !isNumber(e.max_ms)) errors.push(`${w}.expect.max_ms: use a number`);
    }
    if (step.capture !== undefined && !isObject(step.capture)) errors.push(`${w}.capture: must be a mapping of name to path`);
    else for (const [name, from] of Object.entries(step.capture ?? {})) {
      if (!/^\w+$/.test(name)) errors.push(`${w}.capture: "${name}" is not a usable name`);
      if (isText(from)) continue;
      if (!isObject(from) || Object.keys(from).join() !== "matches" || !isText(from.matches)) { errors.push(`${w}.capture.${name}: use a path in the JSON, or { matches: "a pattern with one group" }`); continue; }
      try { if (new RegExp(`${from.matches}|`).exec("").length !== 2) errors.push(`${w}.capture.${name}: the pattern needs exactly one group`); } catch { errors.push(`${w}.capture.${name}: invalid pattern`); }
    }
  });
  return errors;
}

export function loadScenarios(root, featureId) {
  const dir = path.join(root, "scenarios", featureId);
  const seen = new Set();
  return yamlFiles(dir).map((file) => {
    const s = readYaml(file);
    const errors = validateScenario(s);
    if (seen.has(s?.id)) errors.push(`id: ${s.id} is used twice`);
    seen.add(s?.id);
    if (errors.length) throw new FactoryError(`${file}:\n  ${errors.join("\n  ")}`);
    return s;
  });
}

/** Every criterion needs a hidden scenario, unless a person has agreed to check it by hand. */
export function coverageErrors(contract, scenarios) {
  const errors = [];
  const known = new Set(contract.acceptance.map((a) => a.id));
  const covered = new Set(scenarios.flatMap((s) => s.covers));
  for (const s of scenarios) for (const id of s.covers) if (!known.has(id)) errors.push(`${s.id} covers ${id}, which the contract does not have`);
  for (const a of contract.acceptance) if (!covered.has(a.id) && !a.manual) errors.push(`${a.id} has no hidden scenario`);
  return errors;
}

export function valueAt(data, dotted) {
  let v = data;
  for (const part of dotted.split(".")) {
    if (v === null || typeof v !== "object" || !Object.hasOwn(v, part)) return undefined;
    v = v[part];
  }
  return v;
}

const ALONE = /^\{\{\s*([\w.]+)\s*\}\}$/;
/** Puts the kept values in. With "typed", a text that is only {{name}} becomes the value itself, so a kept number stays a number. */
export function fill(value, vars, typed = false) {
  if (typeof value === "string") {
    const known = (name) => { if (!Object.hasOwn(vars, name)) throw new FactoryError(`Unknown value {{${name}}}`); return vars[name]; }, alone = typed && ALONE.exec(value);
    return alone ? known(alone[1]) : value.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, name) => String(known(name)));
  }
  if (Array.isArray(value)) return value.map((v) => fill(v, vars, typed));
  if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, vars, typed)]));
  return value;
}

/** Only JSON has types. A path, a header, a form and the text of a page are text. */
export const fillRequest = (request, vars) => ({ ...fill(request, vars), ...(request.json !== undefined ? { json: fill(request.json, vars, true) } : {}) });

/** A pattern and the text it reads can both come from a model, and some patterns never end. */
export function find(pattern, text) {
  try { return vm.runInNewContext("new RegExp(p).exec(t)", { p: pattern, t: text }, { timeout: 1000 }); } catch { return null; }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function compare(actual, expected) {
  if (!isObject(expected)) return same(actual, expected);
  const checks = {
    equals: (x) => same(actual, x),
    contains: (x) => (Array.isArray(actual) ? actual.some((v) => same(v, x)) : typeof actual === "string" && actual.includes(x)),
    matches: (x) => typeof actual === "string" && find(x, actual) !== null,
    exists: (x) => (actual !== undefined) === x,
    // As text, because a kept null or false would count as 0.
    min: (x) => isNumber(actual) && actual >= Number(String(x)),
    max: (x) => isNumber(actual) && actual <= Number(String(x)),
    length: (x) => (Array.isArray(actual) || typeof actual === "string") && actual.length === x,
  };
  return Object.entries(expected).every(([k, x]) => checks[k](x));
}
