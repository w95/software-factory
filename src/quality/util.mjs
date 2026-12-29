import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";

/** A problem the reader can fix: bad file, bad argument, missing setting. */
export class FactoryError extends Error {}

export const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

export function readYaml(file) {
  try {
    return parse(readFileSync(file, "utf8"), { uniqueKeys: true });
  } catch (error) {
    throw new FactoryError(`${file}: ${error.message}`);
  }
}

export function yamlFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => /\.ya?ml$/.test(name))
    .sort()
    .map((name) => path.join(dir, name));
}

/** Unknown keys are errors: a misspelled expectation must not silently pass. */
export function checkKeys(value, allowed, where, errors) {
  if (!isObject(value)) {
    errors.push(`${where}: must be a mapping`);
    return false;
  }
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) errors.push(`${where}: unknown field "${key}"`);
  }
  return true;
}

export const isText = (v) => typeof v === "string" && v.trim() !== "";
export const isNumber = (v) => typeof v === "number" && Number.isFinite(v);

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export function isDate(v) {
  if (typeof v !== "string" || !DATE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
export function addDays(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
