import type { Event } from "../engine/store.ts";
import type { Definition, Evidence, GateResult } from "../engine/types.ts";

/** Stands where something was left out. */
export const WITHHELD = "Not told here, because it can name hidden tests. The person can read it on the factory's page.";
const CHECKS = ["hidden-tests", "live-tests"], FILES = ["hidden-tests.json", "live-tests.json"], FAILED = /^Hidden test /;
const text = (v: unknown) => (typeof v === "string" ? v : ""), list = (v: unknown): any[] => (Array.isArray(v) ? v : []), stageOf = (e: Event) => { const x = e.data as any, key = e.key.startsWith(`${e.run}/`) ? e.key.slice(e.run.length + 1) : e.key; return String(x.stage ?? (x.topic ?? key).split(/[@#/:]/)[0]); };
/** Only the parts that other agents read too. Whatever else an agent wrote there can be a hidden test, also under a wrong name. */
function open(b: any): object {
  const o = b?.outcome, m = o?.metric, plain = (v: unknown) => (typeof v === "number" || typeof v === "string" ? v : null);
  return {
    title: text(b?.title), outcome: { goal: text(o?.goal), review_after_days: plain(o?.review_after_days), metric: { name: text(m?.name), source: text(m?.source), baseline: plain(m?.baseline), target: plain(m?.target) } },
    acceptance: list(b?.acceptance).map((a) => ({ id: text(a?.id), text: text(a?.text), ...(text(a?.manual) ? { manual: a.manual } : {}) })), not_included: list(b?.not_included).filter((x) => typeof x === "string"), hidden: { scenarios: [] },
  };
}

/**
 * The log of a run without everything that can tell what a hidden test does: for readers that may hand on what they read, such as Claude over MCP.
 * It is cleaned before anything is made of it, so no part of an answer has to think of it again.
 */
export function withoutHidden(d: Definition, events: Event[]): { events: Event[]; /** Saved files that were left out. */ files: Set<string>; tests: { count: number; failed: number | null } | null } {
  const files = new Set<string>(); let tests: { count: number; failed: number | null } | null = null;
  const writes = (e: Event) => d.stages[stageOf(e)]?.output === "requirements", hides = (e: Event, g: GateResult) => CHECKS.includes(g.id) || !!d.stages[stageOf(e)]?.gates.some((x) => x.id === g.id && CHECKS.includes(x.check));
  const leave = (all: unknown) => { for (const f of list(all) as Evidence[]) files.add(f.sha256); return []; };
  // Later rounds repeat results, and another entry can name the same file. So first all files are found, and then they are taken out everywhere.
  for (const e of events) {
    const x = e.data as any; if (writes(e)) leave(x.evidence);
    for (const g of e.type === "gate.result" ? [x] : list(x.results)) { if (writes(e) || hides(e, g)) leave(g.evidence); leave(list(g.evidence).filter((f) => FILES.includes(f.name))); }
  }
  const kept = (all: unknown) => list(all).filter((f) => !files.has(f.sha256));
  const check = (e: Event, g: GateResult): GateResult => {
    if (writes(e)) return { ...g, detail: /^\d+ of \d+ hidden tests fails? on the product as it is today$/.test(g.detail) ? g.detail : g.detail ? WITHHELD : "", remarks: [], evidence: [] };
    if (!hides(e, g)) return { ...g, evidence: kept(g.evidence) };
    const all = list(g.remarks), failed = all.filter((r) => FAILED.test(text(r?.title))).length; if (tests && g.outcome !== "skipped") tests.failed = g.outcome === "pass" ? 0 : failed || null;
    // What a person has to check is a part of the open requirements. The other remarks name tests.
    return { ...g, evidence: [], remarks: [...(failed ? [{ title: failed === 1 ? "1 hidden test failed" : `${failed} hidden tests failed`, text: WITHHELD }] : []), ...all.filter((r) => /^Please check \S+ yourself$/.test(text(r?.title)))] };
  };
  const clean = (e: Event): object => {
    const x = e.data as any, here = writes(e), said = (v: unknown) => (text(v) ? WITHHELD : "");
    if (e.type === "agent.finished") {
      const its = x.artifact?.type === "requirements"; if (its) tests = { count: list(x.artifact.body?.hidden?.scenarios).length, failed: null };
      return { ...x, evidence: here || its ? [] : kept(x.evidence), ...(here && x.error ? { error: WITHHELD } : {}), ...(its || (here && x.artifact) ? { artifact: { ...x.artifact, body: open(x.artifact.body) } } : {}) };
    }
    if (e.type === "gates.finished") return { ...x, results: list(x.results).map((g) => check(e, g)) };
    // Only its money is read.
    if (e.type === "gate.result") return { cost_usd: x.cost_usd, cost_unknown: x.cost_unknown };
    if (!here) return x;
    // The factory's own words about money and approvals name no test. Everything else can quote a check or an agent.
    if (e.type === "waiting") return ["approval", "budget", "month"].includes(x.why) ? x : { ...x, reason: WITHHELD };
    return { ...x, ...("note" in x ? { note: said(x.note) } : {}), ...("reason" in x ? { reason: said(x.reason) } : {}), ...("detail" in x ? { detail: said(x.detail) } : {}) };
  };
  return { events: events.map((e) => ({ ...e, data: clean(e) as Event["data"] })), files, tests };
}
