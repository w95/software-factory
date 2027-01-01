import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { loadDefinition } from "../engine/definition.ts";
import { hashOf } from "../engine/hash.ts";
import type { Event, Store, Trial, TrialRow } from "../engine/store.ts";
import type { Arm, Definition } from "../engine/types.ts";
import { FactoryError } from "../quality/util.mjs";
import { PRICED } from "../runner/gateway.ts";
import { printOf } from "./accepted.ts";
import { definitionOf, measurable, mostOf, notMeasurable, taskOf, type Old, type Task } from "./tasks.ts";
import { bestChance, resultOf, ruleFor, verdictOf, type Side, type Verdict } from "./verdict.ts";

export interface Wish { root: string; role: string; /** The file with the new version. */ file: string; product: string; max_usd: number; times: number; /** Empty: every run that fits. */ tasks: string[]; }
export interface Prepared { trial: Trial; runs: Parameters<Store["createTrial"]>[1]; left: { run: string; why: string }[]; most: number; /** Too few runs for the rule to ever say yes. */ hopeless: boolean; /** Read this before you start it. */ notes: string[]; }
const usd = (n: number) => `$${n.toFixed(2)}`;
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Works out a whole trial from the log and the factory folder. Nothing is saved and nothing starts here. */
export async function prepare(store: Store, w: Wish): Promise<Prepared> {
  const text = readFileSync(w.file, "utf8"), now = loadDefinition(w.root).definition, m = measurable(now).get(w.role);
  if (!m) throw new FactoryError(`${notMeasurable(now, w.role)}.`);
  const next = loadDefinition(w.root, { [`roles/${w.role}.md`]: text }).definition, prints = { now: printOf(now.roles[w.role]!), new: printOf(next.roles[w.role]!) };
  if (prints.now === prints.new) throw new FactoryError(`${w.file} says the same as the role ${w.role} of now, so there is nothing to compare`);
  if (!Object.hasOwn(now.products, w.product)) throw new FactoryError(`No product "${w.product}"`);
  if (now.products[w.product]!.survey) throw new FactoryError(`Nobody has mapped "${w.product}" yet, so it has no finished work that a trial could repeat`);
  for (const d of [now, next]) for (const s of m.stages) if (!PRICED.includes(d.roles[s.role!]!.model)) throw new FactoryError(`infra/prices.json has no price for ${d.roles[s.role!]!.model}, so its budget could not be enforced`);

  const runs = (await store.runs()).filter((r) => r.product === w.product), fit: Task[] = [], left: Prepared["left"] = [], old = new Map<string, Definition>();
  for (const run of runs) {
    let d = old.get(run.definition); if (!d) old.set(run.definition, (d = await store.definition(run.definition)));
    const x = taskOf(m, { run, d, events: await store.events(run.id) } satisfies Old); if (!x) continue;
    if ("why" in x) left.push({ run: run.id, why: x.why }); else fit.push(x.task);
  }
  for (const id of w.tasks) if (!fit.some((t) => t.run === id)) throw new FactoryError(`${id} cannot be a task: ${left.find((x) => x.run === id)?.why ?? (runs.some((r) => r.id === id) ? "it did not end with a merge" : `${w.product} has no run of this name`)}`);
  const tasks = w.tasks.length ? fit.filter((t) => w.tasks.includes(t.run)) : fit;
  if (!tasks.length) throw new FactoryError(`No old run of ${w.product} can be repeated.${left.map((x) => `\n  ${x.run}: ${x.why}`).join("")}`);

  const id = `trial-${randomBytes(4).toString("hex")}`, rule = ruleFor(w.times, parseInt(hashOf(id).slice(0, 8), 16)), rows: Prepared["runs"] = [];
  for (let nr = 1; nr <= w.times; nr++) for (const [n, t] of tasks.entries()) {
    // Both sides of a task start next to each other, and each one is first half of the time. So a change in the outside world touches both alike.
    const arms: Arm[] = (nr + n) % 2 ? ["now", "new"] : ["new", "now"];
    for (const arm of arms) { const d = definitionOf(arm === "new" ? next : now, m, w.product, t, { id, role: w.role, arm, nr, max_usd: w.max_usd, rule }); rows.push({ row: { run: `${id}-${rows.length + 1}`, trial: id, task: t.run, arm, nr }, version: hashOf(d), d, feature: t.feature }); }
  }
  const u = await store.usage(), places = Math.min(u.limits.max_product_sandboxes ?? u.limits.max_sandboxes, u.limits.max_sandboxes), most = mostOf(m, [now, next], rows.length, w.max_usd, places), notes: string[] = [];
  const hopeless = bestChance(tasks.length, w.times) > rule.chance;
  if (hopeless) notes.push(`This is too small to ever be accepted. Even if the new version won every run, luck alone would give that with a chance of ${Math.round(100 * bestChance(tasks.length, w.times))}%, and at most ${100 * rule.chance}% is allowed. Use more tasks or a higher --times`);
  if (u.limits.max_month_usd && u.spent + most > u.limits.max_month_usd) notes.push(`It may use up the month: ${usd(u.spent)} of ${usd(u.limits.max_month_usd)} is spent. Then the trial ends without a verdict, and other work waits too`);
  for (const s of m.stages) { const tools = [...new Set([now, next].flatMap((d) => d.roles[s.role!]!.tools))]; if (tools.length) notes.push(`${s.role} can read with ${tools.join(", ")}. It may find the finished work of these old tasks there`); }
  return { trial: { id, role: w.role, product: w.product, gate: m.gate.id, tasks: tasks.map((t) => ({ run: t.run, title: t.title })), rule, max_usd: w.max_usd, ...prints, text }, runs: rows, left, most, hopeless, notes };
}
/** What a person reads before a trial starts. */
export const beforehand = (p: Prepared): string => [
  `Compares the role ${p.trial.role} as it is now with your new version, on ${p.trial.product}.`,
  `\nTasks (${p.trial.tasks.length}):`, ...p.trial.tasks.map((t) => `  ${t.run}  ${t.title}`),
  ...(p.left.length ? [`\nLeft out (${p.left.length}):`, ...p.left.map((x) => `  ${x.run}  ${x.why}`)] : []),
  `\nRepeats: ${p.trial.rule.times} for each task and side. That is ${many(p.runs.length, "run")}.`, `Highest possible cost: ${usd(p.most)}. Your limit for the trial is ${usd(p.trial.max_usd)}; attempts that are going on when it is reached are finished.`,
  `The rule: accepted if the new version completes more runs, or as many for at least ${100 * p.trial.rule.cheaper}% less money, and luck alone gives that with a chance of at most ${100 * p.trial.rule.chance}%.`, "The runs merge nothing, ask nobody and wait while other work needs the places. They open only the internet addresses that were approved for the old run.",
  ...p.notes.map((n) => `\nNote: ${n}.`),
].join("\n");

/** All trials with what their logs say now. "log" gives the events of a run, if somebody has read them already. */
export async function judged(store: Store, id?: string, log: (run: string) => Event[] | Promise<Event[]> = (run) => store.events(run)): Promise<{ trial: Trial; verdict: Verdict; usd: number; runs: TrialRow[] }[]> {
  const trials = (await store.trials()).filter((t) => !id || t.id === id), rows = trials.length ? await store.trialRuns() : [], paid = trials.length ? await store.paid() : new Map<string, Map<string, number>>();
  return Promise.all(trials.map(async (trial) => {
    const runs = rows.filter((r) => r.trial === trial.id), results = new Map(await Promise.all(runs.map(async (r) => [r.run, resultOf(await log(r.run), trial.gate)] as const)));
    return { trial, runs, verdict: verdictOf(trial, runs, results), /* The same as its limit sees. The comparison itself only takes what the logs say, because the calls come later. */ usd: [...results].reduce((n, [run, r]) => n + Math.max(r.usd, [...paid.get(run)?.values() ?? []].reduce((a, b) => a + b, 0)), 0) };
  }));
}
export const RESULT: Record<Verdict["result"], string> = { going: "Still going", "not measured": "Not measured", accepted: "Accepted", refused: "Refused" };
/** The same for the page. Nothing that nobody knows becomes a number. */
const shown = (s: Side) => ({ done: `${s.done} of ${s.of}`, cost: s.usd === null ? "not known" : usd(s.usd), attempts: s.attempts === null ? "not known" : s.attempts.toFixed(1) });
export const forPage = ({ trial: t, verdict: v, usd: cost }: Awaited<ReturnType<typeof judged>>[number]) => ({
  id: t.id, role: t.role, product: t.product, at: t.at!.toISOString(), times: t.rule.times, result: v.result, reason: `${v.reason}.${v.small ? ` ${v.small}.` : ""}${v.closed ? ` ${v.closed}.` : ""}`, cost: usd(cost), limit: usd(t.max_usd),
  tasks: v.tasks.map((x) => ({ run: x.run, title: x.title, now: shown(x.now), new: shown(x.new) })), all: { now: shown(v.sides.now), new: shown(v.sides.new) },
});
const side = (s: Side) => `${s.done} of ${s.of}`.padEnd(10) + (s.usd === null ? "not known" : usd(s.usd)).padEnd(11) + (s.attempts === null ? "not known" : s.attempts.toFixed(1)).padEnd(11);
/** One trial for the terminal. */
export function inWords({ trial: t, verdict: v, usd: cost }: Awaited<ReturnType<typeof judged>>[number]): string {
  const width = Math.max(4, ...v.tasks.map((x) => x.run.length)) + 2, head = `${"completed".padEnd(10)}${"cost".padEnd(11)}${"attempts".padEnd(11)}`;
  return [`${t.id}  ${RESULT[v.result]}  ${t.role} on ${t.product}, ${many(t.tasks.length, "task")}, ${t.rule.times} times each`, `${v.reason}.${v.small ? ` ${v.small}.` : ""}${v.closed ? ` ${v.closed}.` : ""}`, `Cost so far: ${usd(cost)} of ${usd(t.max_usd)}. Cost and attempts below are averages of one run.`, "",
    `${"".padEnd(width)}${"now".padEnd(32)}new`, `${"task".padEnd(width)}${head}${head}`, ...v.tasks.map((x) => `${x.run.padEnd(width)}${side(x.now)}${side(x.new)}${x.title}`), `${"all".padEnd(width)}${side(v.sides.now)}${side(v.sides.new)}`].map((l) => l.trimEnd()).join("\n");
}
