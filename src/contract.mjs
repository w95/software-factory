import { existsSync } from "node:fs";
import path from "node:path";
import { FactoryError, addDays, checkKeys, isDate, isNumber, isObject, isText, readYaml, yamlFiles } from "./util.mjs";

export const FEATURE_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const STATUSES = ["planned", "building", "live", "retired"];
const DECISIONS = ["keep", "change", "remove"];

/** Returns a list of problems; empty means the contract is usable. */
export function validateContract(c, expectedId) {
  const errors = [];
  const top = ["id", "title", "status", "repository", "prd", "design", "acceptance", "outcome", "released_at", "decision"];
  if (!checkKeys(c, top, "feature", errors)) return errors;
  if (!FEATURE_ID.test(c.id ?? "")) errors.push("id: use lowercase words joined by hyphens");
  if (expectedId && c.id !== expectedId) errors.push(`id: must match the file name "${expectedId}"`);
  if (!isText(c.title)) errors.push("title: required");
  if (!STATUSES.includes(c.status)) errors.push(`status: use one of ${STATUSES.join(", ")}`);
  if (!/^[\w.-]+\/[\w.-]+$/.test(c.repository ?? "")) errors.push('repository: use "owner/name"');
  if (!isText(c.prd)) errors.push("prd: link or path to the approved PRD is required");

  if (!Array.isArray(c.acceptance) || c.acceptance.length === 0) {
    errors.push("acceptance: list at least one criterion");
  } else {
    const seen = new Set();
    c.acceptance.forEach((ac, i) => {
      const where = `acceptance[${i}]`;
      if (!checkKeys(ac, ["id", "text", "manual"], where, errors)) return;
      if (!/^AC-\d+$/.test(ac.id ?? "")) errors.push(`${where}.id: use AC-1, AC-2, …`);
      if (seen.has(ac.id)) errors.push(`${where}.id: ${ac.id} is used twice`);
      seen.add(ac.id);
      if (!isText(ac.text)) errors.push(`${where}.text: required`);
      if (ac.manual !== undefined && !isText(ac.manual)) errors.push(`${where}.manual: say why a person must check this`);
    });
  }

  validateOutcome(c.outcome, errors);
  if (c.released_at !== undefined && !isDate(c.released_at)) errors.push("released_at: use YYYY-MM-DD");
  if (c.status === "live" && c.released_at === undefined) errors.push("released_at: required once the feature is live");
  if (c.decision !== undefined && checkKeys(c.decision, ["result", "on", "by", "note"], "decision", errors)) {
    if (!DECISIONS.includes(c.decision.result)) errors.push(`decision.result: use one of ${DECISIONS.join(", ")}`);
    if (!isDate(c.decision.on)) errors.push("decision.on: use YYYY-MM-DD");
    if (!isText(c.decision.by)) errors.push("decision.by: name the person who decided");
  }
  return errors;
}

function validateOutcome(o, errors) {
  if (!checkKeys(o, ["goal", "metric", "guardrails", "review_after_days"], "outcome", errors)) return;
  if (!isText(o.goal)) errors.push("outcome.goal: required");
  if (!Number.isInteger(o.review_after_days) || o.review_after_days < 1) errors.push("outcome.review_after_days: use a whole number of days");
  const m = o.metric;
  if (checkKeys(m, ["name", "query", "baseline", "target", "min_sample", "change_at"], "outcome.metric", errors)) {
    if (!isText(m.name)) errors.push("outcome.metric.name: required");
    if (!isText(m.query)) errors.push("outcome.metric.query: required");
    if (!isNumber(m.baseline)) errors.push("outcome.metric.baseline: measure it before release and write the number");
    if (!isNumber(m.target)) errors.push("outcome.metric.target: required number");
    if (m.baseline === m.target) errors.push("outcome.metric.target: must differ from the baseline");
    if (!Number.isInteger(m.min_sample) || m.min_sample < 1) errors.push("outcome.metric.min_sample: use a whole number above zero");
    if (m.change_at !== undefined && !(isNumber(m.change_at) && m.change_at > 0 && m.change_at < 1)) errors.push("outcome.metric.change_at: use a share between 0 and 1");
  }
  if (o.guardrails !== undefined && !Array.isArray(o.guardrails)) errors.push("outcome.guardrails: must be a list");
  for (const [i, g] of (Array.isArray(o.guardrails) ? o.guardrails : []).entries()) {
    const where = `outcome.guardrails[${i}]`;
    if (!checkKeys(g, ["name", "query", "max", "min"], where, errors)) continue;
    if (!isText(g.name)) errors.push(`${where}.name: required`);
    if (!isText(g.query)) errors.push(`${where}.query: required`);
    if (isNumber(g.max) === isNumber(g.min)) errors.push(`${where}: set exactly one number, max or min`);
  }
}

export function loadContract(root, id) {
  if (!FEATURE_ID.test(id ?? "")) throw new FactoryError(`"${id}" is not a feature id`);
  const file = path.join(root, "features", `${id}.yaml`);
  if (!existsSync(file)) throw new FactoryError(`No contract for feature "${id}"`);
  const contract = readYaml(file);
  const errors = validateContract(contract, id);
  if (errors.length) throw new FactoryError(`${file}:\n  ${errors.join("\n  ")}`);
  return contract;
}

export function listFeatureIds(root) {
  return yamlFiles(path.join(root, "features")).map((f) => path.basename(f).replace(/\.ya?ml$/, ""));
}

export const reviewDate = (c) => addDays(c.released_at, c.outcome.review_after_days);

/** Reads the "Factory-Feature: <id>" line. Returns the id, "none", or null when absent. */
export function featureFromDescription(description) {
  const ids = [...String(description ?? "").matchAll(/^[ \t>*_-]*Factory-Feature:[ \t]*([a-z0-9-]+)[ \t*_]*$/gim)].map((m) => m[1].toLowerCase());
  const unique = [...new Set(ids)];
  if (unique.length > 1) throw new FactoryError(`The task names several features: ${unique.join(", ")}`);
  return unique[0] ?? null;
}

export function loadConfig(root) {
  const file = path.join(root, "factory.config.yaml");
  if (!existsSync(file)) throw new FactoryError(`${file} is missing`);
  const c = readYaml(file);
  const errors = [];
  if (checkKeys(c, ["preview", "posthog"], "config", errors)) {
    if (checkKeys(c.preview, ["allowed_hosts", "version_path", "wait_minutes"], "preview", errors)) {
      const hosts = c.preview.allowed_hosts;
      if (!Array.isArray(hosts) || hosts.length === 0 || !hosts.every((h) => /^(\*\.)?[a-z0-9.-]+\.[a-z0-9-]+$|^localhost$|^127\.0\.0\.1$/i.test(h))) errors.push("preview.allowed_hosts: list host names, such as *.preview.example.com");
      if (c.preview.version_path !== null && !/^\/\S*$/.test(c.preview.version_path ?? "")) errors.push("preview.version_path: use a path such as /version, or null");
      if (!isNumber(c.preview.wait_minutes) || c.preview.wait_minutes < 0) errors.push("preview.wait_minutes: use a number");
    }
    if (checkKeys(c.posthog, ["host", "project_id"], "posthog", errors)) {
      if (!/^https:\/\//.test(c.posthog.host ?? "")) errors.push("posthog.host: use an https address");
      if (!isText(String(c.posthog.project_id ?? ""))) errors.push("posthog.project_id: required");
    }
  }
  if (errors.length) throw new FactoryError(`${file}:\n  ${errors.join("\n  ")}`);
  return c;
}
export { isObject };
