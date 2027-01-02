import { statusOf } from "../engine/status.ts";
import type { Event, Run } from "../engine/store.ts";
import type { Definition, GateResult } from "../engine/types.ts";
import { modelName, type Call } from "../runner/gateway.ts";
import { labelOf, restOf } from "../runner/label.ts";
import { trialName } from "../trials/tasks.ts";

// Everything here is plain data that survives JSON.stringify: names, numbers, true and false, null, and times as text (UTC).
// It holds no text of a prompt, an answer, an error, a check or a hidden test. Only names and results leave the log.

/** "charged" is what the provider said that it took, for the "known" calls of all "calls". Null: it said it for none of them. */
export interface Sum { calls: number; usd: number; charged: number | null; known: number; /** What LiteLLM counted for the calls whose charged price is known. Only this may be compared with "charged". */ usd_known: number; input: number; output: number; cache_read: number; cache_write: number; /** Those of "calls" that got no answer. They are counted too. */ unanswered: number; }
export type Result = "working" | "finished" | "failed" | "fault" | "cut off" | "unknown";
export interface Gate { id: string; outcome: GateResult["outcome"]; level: GateResult["level"]; }
export interface Attempt {
  /** The label at the gateway. Empty for calls whose key had no labels. */
  id: string;
  stage: string; role: string; component: string | null; models: string[];
  /** Which try of this stage and part of the product it was. Null for a review, which is not a try of its own, and when the log does not know the attempt. */
  try: number | null;
  result: Result;
  /** For work: what the checks said about it. For a review: what the reviewer's own check said. Empty when no check ran. */
  gates: Gate[];
  /** The agent finished and nothing that was checked stopped the work. Null: not known, or not decided yet. */
  passed: boolean | null;
  sum: Sum; calls: Call[];
}
export interface LedgerRun { id: string; title: string; /** It measured a role and built nothing. */ trial?: true; product: string; state: string; merged: { url: string; at: string }[]; sum: Sum; /** The part of "sum" for attempts that did not pass. It says nothing about the two parts after it. */ failed: Sum; /** The part for calls whose attempt the log does not know, such as calls without labels. */ unknown: Sum; /** The part for attempts that still work or that no check has decided on. */ undecided: Sum; attempts: Attempt[]; }
export interface LedgerProduct { id: string; title: string; sum: Sum; runs: LedgerRun[]; }
/** A run with at least one merge. Its cost counts whole, with failed attempts and with calls from other months. */
export interface MergedChange { run: string; title: string; product: string; urls: string[]; sum: Sum; failed: Sum; unknown: Sum; undecided: Sum; }
export interface Ledger { month: string; sum: Sum; products: LedgerProduct[]; merged: MergedChange[]; /** Calls that belong to no run that the factory knows, such as a comparison of models. */ other: { sum: Sum; calls: Call[] }; }
export interface Known { run: Run; d: Definition; events: Event[]; }

export const sumOf = (calls: Call[]): Sum => calls.reduce((a, c) => ({
  calls: a.calls + 1, usd: a.usd + c.usd, charged: c.charged === null ? a.charged : (a.charged ?? 0) + c.charged, known: a.known + (c.charged === null ? 0 : 1), usd_known: a.usd_known + (c.charged === null ? 0 : c.usd),
  input: a.input + c.input, output: a.output + c.output, cache_read: a.cache_read + c.cache_read, cache_write: a.cache_write + c.cache_write, unanswered: a.unanswered + (c.ok ? 0 : 1),
}), { calls: 0, usd: 0, charged: null, known: 0, usd_known: 0, input: 0, output: 0, cache_read: 0, cache_write: 0, unanswered: 0 } as Sum);
const group = <T,>(all: T[], by: (x: T) => string) => { const m = new Map<string, T[]>(); for (const x of all) { const k = by(x), there = m.get(k); if (there) there.push(x); else m.set(k, [x]); } return m; };
/** The runner's own words for an attempt that it stopped, see "cut" in runner.ts. The log keeps no other sign. */
const CUT = /^((it was started, but )?the reviewer used up its own |the agent did not finish in |the budget of |the sandbox did not answer in time|The sandbox stopped answering|the gateway counts no cost for |the second round was ended|a person stopped the run)/;
const stopsWork = (g: Gate) => (g.outcome === "fail" || g.outcome === "error") && (g.level === "block" || g.level === "overridable");

type Facts = Pick<Attempt, "id" | "component" | "try" | "result" | "gates" | "passed">;
/** What the log says about each attempt, under its label at the gateway. */
export function attemptsIn(run: string, d: Definition, events: Event[]): Map<string, Facts> {
  const all = new Map<string, Facts>(), tries = new Map<string, number>(), over = events.some((e) => e.type === "run.ended"), at = new Map<string, Facts>();
  for (const e of events) {
    const x = e.data as any, key = e.key.replace(/:[^:]*$/, "");
    if (e.type === "agent.started") {
      const same = `${key.split("#")[0]} ${x.component ?? ""}`, n = (tries.get(same) ?? 0) + 1; tries.set(same, n);
      const id = labelOf(`${run}/${key}`), f: Facts = { id, component: x.component ?? null, try: n, result: over ? "cut off" : "working", gates: [], passed: over ? false : null }; at.set(key, f); all.set(id, f);
    }
    const f = at.get(key);
    if (e.type === "agent.finished" && f) { f.result = !x.error ? "finished" : CUT.test(x.error) ? "cut off" : "failed"; f.passed = x.error ? false : null;
      // The next one is not a repair.
      if (x.fault) { f.result = "fault"; const same = `${key.split("#")[0]} ${x.component ?? ""}`; tries.set(same, tries.get(same)! - 1); } }
    if (e.type === "gates.finished" && f) { f.gates = ((x.results ?? []) as GateResult[]).map(({ id, outcome, level }) => ({ id, outcome, level })); f.passed = x.stopped ? false : !f.gates.some(stopsWork); }
    // A review runs inside a check. The name of its files holds its key, and the first check that has them paid for it.
    if (e.type === "gate.result") for (const file of (x.evidence ?? []) as { name: string; path: string }[]) {
      const review = file.name === "conversation.jsonl" && file.path.match(/^evidence\/(.+)\/conversation\.jsonl$/)?.[1]?.replace(/\/rest$/, ""), label = review && labelOf(review);
      if (!label || all.has(label)) continue;
      const own = { id: String(x.id), outcome: x.outcome, level: x.level } as Gate;
      // A review that brought no result is only a warning for the work, but its money brought nothing.
      // One that is not finished did bring something, but it is not called finished.
      const [, kind = "", why = ""] = String(x.detail ?? "").match(/^The independent review (did not happen|brought no result|is not finished): ([\s\S]*)/) ?? [], read = x.outcome === "pass" || !kind || kind === "is not finished";
      // Two rounds of one review are one attempt here, because they have one result.
      for (const l of [label, labelOf(restOf(review))]) all.set(l, { id: label, component: review.split("/")[2] ?? null, try: null, result: CUT.test(why) ? "cut off" : read ? "finished" : "failed", gates: [own], passed: read });
    }
  }
  // A stage without checks: the work passed when it was finished.
  for (const [key, f] of at) if (f.result === "finished" && f.passed === null && !gatesOf(d, key)) f.passed = true;
  return all;
}
/** Plans and requirements are always checked, also when the stage names no check. */
const gatesOf = (d: Definition, key: string) => { const s = d.stages?.[key.split(/[@#/]/)[0]!]; return !!s && ((s.gates ?? []).length > 0 || s.output === "plan" || s.output === "requirements"); };

function runOf({ run, d, events }: Known, calls: Call[]): LedgerRun {
  const facts = attemptsIn(run.id, d, events), merged = new Map<string, string>();
  for (const e of events) if (e.type === "effect.applied" && e.data.effect === "merge") { const url = String((e.data.result as any)?.url ?? ""), id = url || e.key; if (!merged.has(id)) merged.set(id, e.at.toISOString()); }
  // Without a label, calls of one stage and role are shown together, and nothing is said about their result.
  const attempts = [...group(calls, (c) => facts.get(c.attempt)?.id ?? (c.attempt || `${c.stage} ${c.role}`)).values()].map((own): Attempt => {
    const { attempt: id, stage, role } = own[0]!, f = facts.get(id);
    return { id, stage, role, component: null, try: null, result: "unknown", gates: [], passed: null, ...f, models: [...new Set(own.map((c) => modelName(c.model)))], sum: sumOf(own), calls: own };
  });
  const part = (of: (a: Attempt) => boolean) => sumOf(attempts.filter(of).flatMap((a) => a.calls));
  return {
    id: run.id, title: d.trial ? trialName(d.trial) : String((d.features[run.feature] as any)?.title ?? run.pipeline), ...(d.trial ? { trial: true as const } : {}), product: run.product, state: statusOf(events).state,
    merged: [...merged].map(([url, at]) => ({ url: /^https?:/.test(url) ? url : "", at })), sum: sumOf(calls), failed: part((a) => a.passed === false),
    unknown: part((a) => a.passed === null && a.result === "unknown"), undecided: part((a) => a.passed === null && a.result !== "unknown"), attempts,
  };
}

/** One run with every call it made, in whatever month. */
export const ledgerRun = (known: Known, calls: Call[]): LedgerRun => runOf(known, calls.filter((c) => c.run === known.run.id));

/**
 * One month: products, their runs, the attempts and every single call. Results come from the log each time, because a
 * run can still be merged later. "calls" are those of the month, and all calls of the runs that were merged in it.
 */
export function ledgerOf(month: string, calls: Call[], known: Known[]): Ledger {
  const mine = calls.filter((c) => c.start.startsWith(month)), byRun = group(mine, (c) => c.run), whole = group(calls, (c) => c.run), there = new Map(known.map((k) => [k.run.id, k]));
  const runs = known.filter((k) => byRun.has(k.run.id)).map((k) => ({ k, r: runOf(k, byRun.get(k.run.id)!) })), other = mine.filter((c) => !there.has(c.run));
  const products = [...group(runs, (x) => x.k.run.product)].map(([id, xs]): LedgerProduct => ({ id, title: xs.at(-1)!.k.d.products[id]?.title ?? id, sum: sumOf(xs.flatMap((x) => byRun.get(x.r.id)!)), runs: xs.map((x) => x.r).reverse() }));
  const merged = known.filter((k) => k.events.some((e) => e.type === "effect.applied" && e.data.effect === "merge")).map((k) => runOf(k, whole.get(k.run.id) ?? [])).filter((r) => r.merged.some((m) => m.at.startsWith(month)));
  return { month, sum: sumOf(mine), products: products.sort((a, b) => b.sum.usd - a.sum.usd), merged: merged.map((r) => ({ run: r.id, title: r.title, product: r.product, urls: r.merged.map((m) => m.url).filter(Boolean), sum: r.sum, failed: r.failed, unknown: r.unknown, undecided: r.undecided })).reverse(), other: { sum: sumOf(other), calls: other } };
}
