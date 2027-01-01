import type { AttemptCost, CallRow, MonthCosts, RunCalls, Sums } from "../../ui/src/types.ts";
import { sumOf, type Attempt, type Ledger, type LedgerRun, type Sum } from "../costs/ledger.ts";
import { modelName, type Call } from "../runner/gateway.ts";
import type { Undone } from "../engine/store.ts";
import { monthOf, type Month, type Tokens } from "./costs.ts";
import { WORK } from "../requests/tables.ts";
import { gateName } from "./view.ts";

// Amounts leave here as words, so that no part of the page can turn a price that nobody knows into a zero.

const small = (n: number) => (n > 0 && n < 0.005 ? "under $0.01" : `$${n.toFixed(2)}`);
const many = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} million` : n >= 1e3 ? `${Math.round(n / 1e3)} thousand` : String(n));
const cached = (t: Pick<Tokens, "input" | "cache_read">) => (t.input ? `${Math.round((100 * t.cache_read) / t.input)}%` : "");
const nameOf = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleString("en", { month: "long", year: "numeric", timeZone: "UTC" });
const STATE: Record<string, string> = { queued: "In the queue", working: "Working", waiting: "Waits for you", finished: "Finished", stopped: "Stopped", failed: "Failed" };

/** Never a dollar sign for a price that nobody told us, and never a partial sum that looks like a whole one. */
const charged = (s: Sum) => (s.charged === null ? "not known" : s.known === s.calls ? small(s.charged) : `${small(s.charged)} for ${s.known} of ${s.calls} calls`);
const exact = (n: number) => `$${n.toFixed(n > 0 && n < 0.00005 ? 7 : 4)}`;
const count = (n: number) => (n === 1 ? "One call" : `${n} calls`);
const unanswered = (s: Sum) => (s.unanswered ? `${s.unanswered === s.calls ? (s.calls === 1 ? "it" : "all of them") : `${s.unanswered} of them`} got no answer` : "");
/** What attempts that did not pass cost. A part whose result nobody knows is named, and never looks like zero. */
function notPassed(r: Pick<LedgerRun, "sum" | "failed" | "unknown" | "undecided">): string {
  const { sum, failed, unknown, undecided } = r, decided = sum.calls > unknown.calls + undecided.calls;
  if (!decided && !undecided.calls) return "not known";
  if (!decided && !unknown.calls) return "not decided yet";
  // Calls that cost nothing, such as those without an answer, cannot change a known amount.
  const rest = [[unknown, "not known"], [undecided, "not decided yet"]] as const;
  return [decided ? small(failed.usd) : "", ...rest.filter(([s]) => s.calls && (s.usd || !decided)).map(([s, word]) => `${word} for ${decided ? "another " : ""}${small(s.usd)}`)].filter(Boolean).join(", ");
}
const RESULT: Record<Attempt["result"], string> = { working: "Working", finished: "Finished", failed: "Failed", fault: "Fault of the factory", "cut off": "Cut off", unknown: "Not known" };
const attemptName = (a: Attempt) => `${a.stage ? `${a.stage}${a.try ? `, ${a.try === 1 ? "first try" : `repair ${a.try - 1}`}` : ""}` : "Before keys had labels"}${a.component ? `, ${a.component}` : ""}`;
function outcome(a: Attempt): string {
  if (!a.try || a.result !== "finished") return RESULT[a.result];
  const bad = a.gates.filter((g) => g.outcome === "fail" || g.outcome === "error").map((g) => gateName(g.id)).join(", ");
  return a.passed ? (bad ? `Passed with a warning: ${bad}` : "Passed") : bad ? `Sent back: ${bad}` : "Finished, not checked yet";
}
const sums = (s: Sum): Sums => ({ calls: s.calls, counted: small(s.usd), charged: charged(s), read: many(s.input), cached: cached(s), written: many(s.output) });
const attempt = (a: Attempt): AttemptCost => ({ name: attemptName(a), role: a.role, outcome: outcome(a), sums: sums(a.sum) });

/** One month from every single call. "m" comes from LiteLLM's own daily totals, and both must agree. "read" is when the calls were copied. */
export function monthInWords(l: Ledger, m: Month, read: Date | null, undone: Undone[] = [], looked: Date | null = null): MonthCosts {
  const ends = new Map(undone.map((u) => [`${u.run} ${u.key}`, u])), s = l.sum, gap = Math.abs(s.usd - m.cost.usd) >= 0.005;
  return {
    month: l.month, read: read && read.toISOString(),
    runs: m.runs.map((r) => ({ id: r.id, title: r.title, product: r.product, result: r.merged.length ? "Merged" : STATE[r.state] ?? r.state, urls: r.merged.map((x) => x.url).filter(Boolean), cost: r.cost ? small(r.cost.usd) : "not known", cached: r.cost ? cached(r.cost) : "", lines: r.lines, extra: r.extra, waited: r.waited / 60, took: r.took === null ? null : r.took / 60 })),
    looked: looked && looked.toISOString(),
    // A run can merge several times. Its cost, its waiting and its attempts stand next to the first merge only, so that nobody adds them twice.
    merges: m.runs.flatMap((r) => r.merged.map((x, n) => ({ x, n })).filter(({ x }) => monthOf(x.at) === l.month).map(({ x, n }) => {
      const u = ends.get(`${r.id} ${x.key}`);
      return { id: r.id, title: r.title, product: r.product, url: x.url, at: x.at.toISOString(), ...(n ? { part: n + 1 } : { cost: r.cost ? small(r.cost.usd) : "not known", waited: r.waited / 60, extra: r.extra }), end: !u ? "not known" : u.commit ? "undone" : "kept", ...(u?.commit ? { by: u.commit.slice(0, 12), undone: u.at!.toISOString() } : {}) } as MonthCosts["merges"][number];
    })),
    ...(read ? {
      words: `${count(s.calls)} in ${nameOf(l.month)}${s.unanswered ? `, ${unanswered(s)}` : ""}. LiteLLM counted ${small(s.usd)}. ${s.charged === null ? (s.calls ? "What the providers really charged is not known." : "") : s.known === s.calls ? `The providers charged ${small(s.charged)}.` : `The charged price is known for ${s.known} of them: ${small(s.charged)}, where LiteLLM counted ${small(s.usd_known)}.`}`.trim(),
      gap: gap ? `The single calls add up to ${small(s.usd)}, but LiteLLM's daily totals say ${small(m.cost.usd)}. One of them is not complete.` : null,
      paid: l.products.flatMap((p) => p.runs.map((r) => ({ id: r.id, title: r.title, product: p.id, ...(r.trial ? { trial: true as const } : {}), result: r.merged.length ? "Merged" : STATE[r.state] ?? r.state, sums: sums(r.sum), attempts: r.attempts.map(attempt) }))),
      other: l.other.sum.calls ? `${count(l.other.sum.calls)} outside of runs: counted ${small(l.other.sum.usd)}, charged ${charged(l.other.sum)}. ${[...byWork(l.other.calls)].map(([name, some]) => `${name}: ${small(sumOf(some).usd)}`).join(". ")}.` : null,
      merged: l.merged.map((x) => ({ id: x.run, title: x.title, product: x.product, ...(x.sum.calls ? { counted: small(x.sum.usd), charged: charged(x.sum), failed: notPassed(x) } : { counted: "not known", charged: "not known", failed: "not known" }) })),
    } : { words: "The engine has not read the single calls yet.", gap: null, paid: [], other: null, merged: [] }),
  };
}

const plain = (n: number) => n.toLocaleString("en");
const row = (c: Call): CallRow => ({
  id: c.id, at: c.start, counted: exact(c.usd), parts: c.parts ? `${exact(c.parts.input)} read, ${exact(c.parts.output)} written` : "", charged: c.charged === null ? "not known" : exact(c.charged), model: modelName(c.model), by: c.provider ? `run by ${c.provider}` : c.via ? `through ${c.via}` : "",
  result: c.ok ? "Answered" : `Failed${c.error ? ` (${c.error})` : ""}`, took: c.ms === null ? "" : `${(c.ms / 1000).toFixed(1)} s`, read: plain(c.input), cache: `${plain(c.cache_read)} from cache, ${plain(c.cache_write)} to cache`, written: plain(c.output), thinking: c.reasoning === null ? "" : `${plain(c.reasoning)} for thinking`,
});
const total = (s: Sum) => `${count(s.calls)}${s.unanswered ? ` (${unanswered(s)})` : ""}, counted ${small(s.usd)}, charged ${charged(s)}.`;

/** Every call of one run, attempt by attempt. */
export const runCalls = (r: LedgerRun): RunCalls => ({ words: `${total(r.sum)}${r.failed.calls || r.unknown.calls || r.undecided.calls ? ` Attempts that did not pass: ${notPassed(r)}.` : ""}`, attempts: r.attempts.map((a) => ({ ...attempt(a), words: total(a.sum), calls: a.calls.map(row) })) });
/** What was paid outside of runs, under a name that a person understands. */
const workOf = (c: Call) => (c.run === WORK ? `Sorting requests${c.product ? ` of ${c.product}` : ""}` : c.run.startsWith("bench") ? "Comparing models for reviews" : "Other calls");
function byWork(calls: Call[]): Map<string, Call[]> { const all = new Map<string, Call[]>(); for (const c of calls) all.set(workOf(c), [...(all.get(workOf(c)) ?? []), c]); return all; }
/** Calls of a month that belong to no run, such as a comparison of models. */
export const otherCalls = (calls: Call[]): RunCalls => ({ words: total(sumOf(calls)), attempts: [...byWork(calls)].map(([name, some]) => ({ name, role: "", outcome: "", sums: sums(sumOf(some)), words: total(sumOf(some)), calls: some.map(row) })) });
