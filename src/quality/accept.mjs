import { randomBytes } from "node:crypto";
import { compare, coverageErrors, fill, fillRequest, find, loadScenarios, texts, valueAt } from "./scenario.mjs";
import { FactoryError, isObject } from "./util.mjs";

const MAX_BODY = 1024 * 1024;

export function hostAllowed(url, allowed) {
  const host = new URL(url).hostname.toLowerCase();
  return allowed.some((entry) => {
    const e = entry.toLowerCase();
    return e.startsWith("*.") ? host.endsWith(e.slice(1)) && host.length > e.length - 1 : host === e;
  });
}

export function checkBaseUrl(url, allowed) {
  let u;
  try { u = new URL(url); } catch { throw new FactoryError("The preview address is not a valid URL"); }
  if (u.username || u.password) throw new FactoryError("The preview address must not contain credentials");
  if (!hostAllowed(url, allowed)) throw new FactoryError(`The preview host ${u.hostname} is not in preview.allowed_hosts`);
  const local = ["localhost", "127.0.0.1"].includes(u.hostname);
  if (u.protocol !== "https:" && !(local && u.protocol === "http:")) throw new FactoryError("The preview address must use https");
  return u.origin;
}

async function readBody(response) {
  if (!response.body) return "";
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error("response is larger than 1 MB");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** Redirects are not followed, so a preview cannot send test credentials to another host. */
export async function send(origin, req, timeoutMs, jar = new Map()) {
  const url = new URL(req.path, origin);
  if (url.origin !== origin) throw new Error("request left the preview host");
  const headers = { ...(req.headers ?? {}) };
  if (req.json !== undefined) headers["content-type"] ??= "application/json";
  if (jar.size) headers.cookie ??= [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
  const started = performance.now();
  const response = await fetch(url, {
    method: req.method ?? "GET", headers, redirect: "manual",
    body: req.form ? new URLSearchParams(Object.entries(req.form).map(([k, v]) => [k, String(v)])) : req.json === undefined ? undefined : JSON.stringify(req.json),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await readBody(response);
  for (const c of response.headers.getSetCookie()) { const [k, v] = c.split(";")[0].split(/=(.*)/s); jar.set(k.trim(), v ?? ""); }
  return { status: response.status, text, headers: Object.fromEntries(response.headers), ms: performance.now() - started };
}

/**
 * "send" carries one request to the product and keeps the cookies of this scenario. Nothing else here reaches the product. A test that fails
 * says at which step ("step", from 1), and "silent" if the product gave no answer there at all.
 */
export async function runScenario(send, scenario, vars) {
  const local = { ...vars, run_id: randomBytes(6).toString("hex") };
  for (const [i, step] of scenario.steps.entries()) {
    const fail = (detail) => ({ id: scenario.id, covers: scenario.covers, passed: false, step: i + 1, detail: `step ${i + 1}: ${detail}` });
    let response;
    try {
      response = await send(fillRequest(step.request, local));
    } catch (error) {
      if (error instanceof FactoryError) throw error;
      return { ...fail(`request failed (${error.cause?.code ?? error.name}: ${error.message})`), silent: true };
    }
    const expect = fill(step.expect, local);
    if (response.status !== expect.status) return fail(`status ${response.status}, expected ${expect.status}`);
    if (expect.max_ms !== undefined && response.ms > expect.max_ms) return fail(`took ${Math.round(response.ms)} ms, limit ${expect.max_ms}`);
    for (const t of texts(expect.body_contains)) if (!response.text.includes(t)) return fail(`body does not contain "${t}"`);
    for (const t of texts(expect.body_lacks)) if (response.text.includes(t)) return fail(`body contains "${t}"`);
    for (const [name, wanted] of Object.entries(expect.headers ?? {})) {
      const actual = response.headers[name.toLowerCase()];
      if (!compare(actual, wanted)) return fail(`the header ${name} is ${JSON.stringify(actual)}, expected ${JSON.stringify(wanted)}`);
    }
    let data;
    if (expect.json || Object.values(step.capture ?? {}).some((p) => typeof p === "string")) {
      try { data = JSON.parse(response.text); } catch { return fail("body is not JSON"); }
    }
    for (const [p, written] of Object.entries(step.expect.json ?? {})) {
      const actual = valueAt(data, p), wanted = fill(written, local, true);
      // Only what the test itself says can be a check. A kept value came from the product, so it is compared as it is.
      if (!compare(actual, isObject(written) ? wanted : { equals: wanted })) return fail(`${p} is ${JSON.stringify(actual)}, expected ${JSON.stringify(wanted)}`);
    }
    for (const [name, p] of Object.entries(step.capture ?? {})) {
      const v = typeof p === "string" ? valueAt(data, p) : find(p.matches, response.text)?.[1];
      if (v === undefined) return fail(`nothing to capture at ${typeof p === "string" ? p : p.matches}`);
      local[name] = v;
    }
  }
  return { id: scenario.id, covers: scenario.covers, passed: true, detail: "" };
}

export function environmentValues(env) {
  return Object.fromEntries(Object.entries(env).filter(([k]) => k.startsWith("ACCEPTANCE_")).map(([k, v]) => [`env.${k}`, v]));
}

/** Runs every hidden scenario. The result holds test detail: use publicReport before sharing it. */
export async function runAcceptance({ root, contract, baseUrl, allowedHosts, env = {}, timeoutMs = 10_000 }) {
  const origin = checkBaseUrl(baseUrl, allowedHosts);
  const scenarios = loadScenarios(root, contract.id);
  const gaps = coverageErrors(contract, scenarios);
  if (gaps.length) throw new FactoryError(`Hidden scenarios are incomplete:\n  ${gaps.join("\n  ")}`);
  const vars = environmentValues(env);
  const results = [];
  for (const s of scenarios) { const jar = new Map(); results.push(await runScenario((req) => send(origin, req, timeoutMs, jar), s, vars)); }
  return { feature: contract.id, ...judge(contract.acceptance, results) };
}
/**
 * What a result on the product as it is today says about the test itself. "new_from" is the first step that needs what is asked for.
 * "notices": it fails there or later, as it should. "passes": nothing is missing. "stays": it has to pass already, and does.
 * "broken": it fails before the new thing is needed, or gets no answer. Such a test would fail after any build too, and prove nothing.
 * Tests from before this field count as they did: each one that fails notices something.
 */
export function today(scenario, result) {
  const from = scenario.new_from;
  if (result.passed) return from === null ? "stays" : "passes";
  if (from === undefined) return "notices";
  return result.silent || from === null || result.step < from ? "broken" : "notices";
}
/** A failure after the change, in a step that needs nothing new. */
export const neededNothingNew = (scenario, result) => !result.passed && (scenario.new_from === null || result.step < scenario.new_from);

/** What the results say about each criterion. One without a test needs a person. */
export function judge(acceptance, results) {
  const criteria = acceptance.map((a) => {
    const mine = results.filter((r) => r.covers.includes(a.id));
    return { id: a.id, text: a.text, state: mine.length === 0 ? "manual" : mine.every((r) => r.passed) ? "met" : "unmet" };
  });
  return { passed: criteria.every((c) => c.state !== "unmet"), criteria, results };
}

/**
 * What the building agent may see: which criterion failed, never how it was tested.
 * Showing the request or the expected value would let it fit the code to the test.
 */
export function publicReport(report) {
  const tested = report.criteria.filter((c) => c.state !== "manual");
  const met = tested.filter((c) => c.state === "met").length;
  const unmet = tested.filter((c) => c.state === "unmet");
  const manual = report.criteria.filter((c) => c.state === "manual");
  const lines = [`**${met} of ${tested.length} tested criteria met** for \`${report.feature}\`.`, ""];
  for (const c of report.criteria) lines.push(`- ${{ met: "✅", unmet: "❌", manual: "👤" }[c.state]} **${c.id}** ${c.text}`);
  if (unmet.length) lines.push("", "Failing criteria are not met by the preview. The tests are hidden on purpose: fix the behaviour the criterion describes.");
  if (manual.length) lines.push("", "👤 A person must check these before merge.");
  return { passed: report.passed, met, total: tested.length, unmet: unmet.map((c) => c.id), manual: manual.map((c) => c.id), markdown: lines.join("\n") };
}

/** Waits until the preview reports the commit under test, so old code cannot pass for new code. */
export async function waitForVersion({ baseUrl, allowedHosts, versionPath, sha, deadline, pollMs = 10_000, timeoutMs = 10_000 }) {
  const origin = checkBaseUrl(baseUrl, allowedHosts);
  for (;;) {
    try {
      const r = await send(origin, { path: versionPath }, timeoutMs);
      if (r.status === 200) {
        let found = r.text.trim();
        try { const j = JSON.parse(r.text); if (typeof j?.sha === "string") found = j.sha.trim(); } catch { /* plain text */ }
        if (/^[0-9a-f]{40}$/i.test(found) && found.toLowerCase() === sha.toLowerCase()) return true;
      }
    } catch { /* not up yet */ }
    if (Date.now() + pollMs > deadline) return false;
    await new Promise((r) => setTimeout(r, pollMs));
  }
}
