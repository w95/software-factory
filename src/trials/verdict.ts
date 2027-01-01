import type { Event, Trial, TrialRow } from "../engine/store.ts";
import type { Arm, GateResult, Rule } from "../engine/types.ts";

/** What one run of a trial showed. "unknown" means that nobody can tell, which is never the same as "no". */
export interface RunResult { state: "going" | "done" | "not done" | "unknown"; usd: number; attempts: number; /** Of agents and checks, without the time in the queue. */ minutes: number; why: string; /** It only stopped because another run could not be measured. */ follows?: boolean; /** Addresses that its plan asked for and that stayed closed. */ closed?: string[]; }
export interface Side { /** Runs that completed the task, out of "of". */ done: number; of: number; /** For one run, over the runs with a result. Null: there is none yet. */ usd: number | null; attempts: number | null; minutes: number | null; }
export interface TaskResult { run: string; title: string; now: Side; new: Side; }
export interface Verdict { result: "going" | "not measured" | "accepted" | "refused"; reason: string; /** How likely luck alone gives such a gain, if there is one. */ luck: number | null; /** A word of warning about few tasks. */ small: string | null; /** What the plans asked for and did not get. */ closed: string | null; sides: Record<Arm, Side>; tasks: TaskResult[]; }

/** The rule for new trials. A trial keeps the one that it was started with. */
export const ruleFor = (times: number, seed: number): Rule => ({ times, cheaper: 0.1, chance: 0.1, exact: 200_000, draws: 20_000, seed });
export const FEW = 10;

/** Worked out from the log alone. The hidden tests decide, and only the last round of checks counts. */
export function resultOf(events: Event[], gate: string): RunResult {
  let usd = 0, attempts = 0, ms = 0; const begun = new Map<string, number>();
  for (const e of events) {
    if (e.type === "agent.finished" || e.type === "gate.result") usd += Number(e.data.cost_usd ?? 0);
    if (e.type === "agent.finished") attempts++;
    if (e.type === "work.started") begun.set(String(e.data.topic), +e.at);
    if (begun.has(e.key)) { ms += +e.at - begun.get(e.key)!; begun.delete(e.key); }
  }
  const closed = events.find((e) => e.type === "trial.closed")?.data.hosts as string[] | undefined, all = { usd, attempts, minutes: ms / 60_000, ...(closed ? { closed } : {}) };
  const end = events.find((e) => e.type === "run.ended"), over = events.find((e) => e.type === "trial.over")?.data;
  if (over && !over.measured) return { ...all, state: "unknown", why: String(over.reason), follows: over.why === "trial" };
  if (!end) return { ...all, state: "going", why: "" };
  if (end.data.result === "stopped" && over) return { ...all, state: "not done", why: String(over.reason) };
  if (end.data.result !== "finished") return { ...all, state: "unknown", why: String(end.data.detail || `it ${end.data.result}`) };
  const last = events.findLast((e) => e.type === "gates.finished" && (e.data.results as unknown as GateResult[]).some((r) => r.id === gate)), hidden = (last?.data.results as unknown as GateResult[] | undefined)?.find((r) => r.id === gate);
  return hidden?.outcome === "pass" ? { ...all, state: "done", why: "" } : { ...all, state: "unknown", why: "its hidden tests did not run" };
}

/** In how many ways "k" of "n" can be chosen. */
const choose = (n: number, k: number): number => { let r = 1; for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i; return Math.round(r); };
/** The smallest chance that a trial of this size can ever show. Above the rule's limit it can never be accepted. */
export const bestChance = (tasks: number, times: number): number => choose(2 * times, times) ** -tasks;

/** The same numbers on every machine and every time, from one seed. */
function numbers(seed: number): () => number { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/**
 * A randomisation test with one side. If both versions of the role were equal, the names "now" and "new" could be swapped among the runs of
 * one task. This is the part of all such swaps in which "new" does at least as well as it really did. "better" are whole numbers, and more is better.
 */
export function luckOf(tasks: { now: number[]; new: number[] }[], rule: Rule): number {
  const real = tasks.reduce((n, t) => n + t.new.reduce((a, b) => a + b, 0), 0), ways = tasks.reduce((n, t) => n * choose(t.now.length + t.new.length, t.new.length), 1);
  if (ways <= rule.exact) {
    let sums = new Map<number, number>([[0, 1]]);
    for (const t of tasks) {
      // How often each sum comes up when as many runs of this task as there are are called "new".
      const all = [...t.now, ...t.new], by: Map<number, number>[] = Array.from({ length: t.new.length + 1 }, () => new Map()); by[0]!.set(0, 1);
      for (const x of all) for (let k = by.length - 1; k > 0; k--) for (const [s, n] of by[k - 1]!) by[k]!.set(s + x, (by[k]!.get(s + x) ?? 0) + n);
      const next = new Map<number, number>(); for (const [a, n] of sums) for (const [b, m] of by.at(-1)!) next.set(a + b, (next.get(a + b) ?? 0) + n * m); sums = next;
    }
    let good = 0; for (const [s, n] of sums) if (s >= real) good += n;
    return good / ways;
  }
  const random = numbers(rule.seed); let good = 0;
  for (let d = 0; d < rule.draws; d++) {
    let sum = 0;
    for (const t of tasks) { const all = [...t.now, ...t.new]; for (let k = 0; k < t.new.length; k++) { const at = k + Math.floor(random() * (all.length - k)), x = all[at]!; all[at] = all[k]!; sum += x; } }
    if (sum >= real) good++;
  }
  // The real result is one of the ways too, so the answer is never zero.
  return (good + 1) / (rule.draws + 1);
}

const mean = (all: number[]) => (all.length ? all.reduce((a, b) => a + b, 0) / all.length : null);
const sideOf = (all: RunResult[], of: number): Side => { const known = all.filter((r) => r.state === "done" || r.state === "not done"); return { done: known.filter((r) => r.state === "done").length, of, usd: mean(known.map((r) => r.usd)), attempts: mean(known.map((r) => r.attempts)), minutes: mean(known.map((r) => r.minutes)) }; };
const usd = (n: number) => `$${n.toFixed(2)}`;
const percent = (p: number) => (p < 0.01 ? "under 1%" : `${Number((100 * p).toFixed(p < 0.1 ? 1 : 0))}%`);

/** Judges a trial by the rule that was stored with it. The same logs always give the same answer, in whatever order they come. */
export function verdictOf(t: Trial, rows: TrialRow[], results: Map<string, RunResult>): Verdict {
  const { rule } = t, ids = t.tasks.map((x) => x.run).sort();
  const of = (task: string, arm: Arm) => Array.from({ length: rule.times }, (_, n) => { const row = rows.find((r) => r.trial === t.id && r.task === task && r.arm === arm && r.nr === n + 1); return row && results.get(row.run); });
  const some = (task: string, arm: Arm) => of(task, arm).filter((r) => r !== undefined), every = (arm: Arm) => ids.flatMap((id) => some(id, arm));
  const sides = { now: sideOf(every("now"), ids.length * rule.times), new: sideOf(every("new"), ids.length * rule.times) };
  const shut = new Map<string, number>(); for (const r of [...every("now"), ...every("new")]) for (const h of r.closed ?? []) shut.set(h, (shut.get(h) ?? 0) + 1);
  const closed = shut.size ? `Plans asked for addresses that nobody approved for the old runs, so these stayed closed: ${[...shut].sort(([a], [b]) => (a < b ? -1 : 1)).map(([h, n]) => `${h} (in ${n} ${n === 1 ? "run" : "runs"})`).join(", ")}` : null;
  const base = { luck: null, closed, small: ids.length < FEW ? `Only ${ids.length === 1 ? "one task was" : `${ids.length} tasks were`} tried, so this says little about other kinds of work` : null, sides, tasks: t.tasks.map((x): TaskResult => ({ run: x.run, title: x.title, now: sideOf(some(x.run, "now"), rule.times), new: sideOf(some(x.run, "new"), rule.times) })) };
  const say = (result: Verdict["result"], reason: string, luck: number | null = null): Verdict => ({ ...base, result, reason, luck });

  const all = ids.flatMap((id) => [...of(id, "now"), ...of(id, "new")]), lost = all.filter((r) => !r || r.state === "unknown"), going = all.filter((r) => r?.state === "going").length;
  if (lost.length) return say("not measured", `${lost.length} of ${all.length} runs ${lost.length === 1 ? "has" : "have"} no result, so the two sides cannot be compared. ${(lost.find((r) => !r?.follows) ?? lost[0])?.why ?? "A run is missing"}`.trim());
  if (going) return say("going", `${all.length - going} of ${all.length} runs are done`);

  const total = (arm: Arm) => every(arm).reduce((n, r) => n + r.usd, 0), paid = { now: total("now"), new: total("new") }, a = sides.now.done, b = sides.new.done, n = sides.new.of;
  if (!a && !b) return say("refused", "Neither version completed a single run, so nothing can be compared");
  if (b < a) return say("refused", `The new version completed fewer runs: ${b} of ${n}, and the role as it was ${a} of ${n}`);
  const more = b > a, saved = paid.now > 0 ? 1 - paid.new / paid.now : 0;
  // A rounding in the last digit must not decide.
  if (!more && !(paid.now > 0 && saved >= rule.cheaper - 1e-9)) return say("refused", `No measured gain. Both versions completed ${a} of ${n} runs, and the new one cost ${usd(paid.new)} where the old one cost ${usd(paid.now)}. It would have to cost at least ${percent(rule.cheaper)} less`);
  // Money in millionths of a dollar, and less is better.
  const points = (r: RunResult) => (more ? (r.state === "done" ? 1 : 0) : -Math.round(r.usd * 1e6));
  const luck = luckOf(ids.map((id) => ({ now: some(id, "now").map(points), new: some(id, "new").map(points) })), rule);
  const gain = more ? `The new version completed more runs: ${b} of ${n}, where the role as it was completed ${a}` : `Both versions completed ${a} of ${n} runs, and the new one cost ${percent(saved)} less: ${usd(paid.new)} instead of ${usd(paid.now)}`;
  return luck <= rule.chance + 1e-12 ? say("accepted", `${gain}. Luck alone gives such a result with a chance of ${percent(luck)}`, luck)
    : say("refused", `${gain}. But luck alone gives such a result with a chance of ${percent(luck)}, and at most ${percent(rule.chance)} is allowed. A new trial with more repeats or more tasks could settle it`, luck);
}
