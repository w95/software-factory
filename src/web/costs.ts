import { statusOf } from "../engine/status.ts";
import type { Known } from "../costs/ledger.ts";
import type { Event } from "../engine/store.ts";
import { modelName, type Cost } from "../runner/gateway.ts";
import { readPatch } from "./diff.ts";
import { viewOf } from "./view.ts";

export interface Tokens { usd: number; input: number; output: number; cache_read: number; }
export interface RunCost { id: string; title: string; product: string; state: string; /** Null: the gateway has no line for this run, which is not the same as free. */ cost: Tokens | null; merged: { url: string; at: Date; /** Its key in the log. */ key: string }[]; /** Attempts after the first one, whoever asked for them. */ extra: number; lines: number; waited: number; took: number | null; }
export interface ProductCost { id: string; title: string; cost: Tokens; merged: number; /** Merges of runs whose cost the gateway does not know. They must not make the others look cheaper. */ unknown: number; ended: number; ended_merged: number; without: number; waited: number; /** Paid for trials of a role on this product. In none of the other numbers. */ trials: number; }
export interface Month { month: string; months: string[]; cost: Tokens; merged: number; unknown: number; products: ProductCost[]; runs: RunCost[]; roles: { stage: string; role: string; model: string; cost: Tokens }[]; /** Paid for something that is not a run, such as a comparison of models. */ other: number; /** Paid for runs that measure a role. They build nothing, so they are not in "runs" and make no merge look dearer. */ trials: number; }

const sum = (all: Cost[]): Tokens => all.reduce((a, c) => ({ usd: a.usd + c.usd, input: a.input + c.input, output: a.output + c.output, cache_read: a.cache_read + c.cache_read }), { usd: 0, input: 0, output: 0, cache_read: 0 });
const group = <T,>(all: T[], by: (x: T) => string) => { const m = new Map<string, T[]>(); for (const x of all) m.set(by(x), [...(m.get(by(x)) ?? []), x]); return m; };
/** What one merge cost. Null: nothing was merged, or nobody knows. Merges without a known cost do not make the others look cheaper. */
export const each = (x: { cost: Tokens; merged: number; unknown: number }, /** Paid, but for no merge. */ not = 0): number | null => (x.merged > x.unknown ? (x.cost.usd - not) / (x.merged - x.unknown) : null);
export const monthOf = (d: Date) => d.toISOString().slice(0, 7);

/** The times in which a person had to answer. Two questions at the same moment count once. */
export function waits(events: Event[]): { from: number; to: number }[] {
  const asked = new Map<string, number>(), all: { from: number; to: number }[] = [];
  for (const e of events) {
    const topic = String(e.data.topic ?? "");
    if (e.type === "waiting") asked.set(topic, +e.at);
    if ((e.type === "decision.made" || e.type === "withdrawn") && asked.has(topic)) { all.push({ from: asked.get(topic)!, to: +e.at }); asked.delete(topic); }
  }
  const joined: typeof all = [];
  for (const w of all.sort((a, b) => a.from - b.from)) { const last = joined.at(-1); if (last && w.from <= last.to) last.to = Math.max(last.to, w.to); else joined.push({ ...w }); }
  return joined;
}
const seconds = (all: { from: number; to: number }[]) => all.reduce((n, w) => n + (w.to - w.from) / 1000, 0);

function runCost({ run, d, events }: Known, costs: Cost[]): RunCost {
  const v = viewOf(run, d, events), attempts = group(events.filter((e) => e.type === "agent.finished"), (e) => `${e.key.split("#")[0]} ${e.data.component ?? ""}`);
  const merged = new Map<string, { at: Date; key: string }>();
  for (const e of events) if (e.type === "effect.applied" && e.data.effect === "merge") { const url = String((e.data.result as any)?.url ?? ""), id = url || e.key; if (!merged.has(id)) merged.set(id, { at: e.at, key: e.key }); }
  const last = [...new Map(v.versions.map((x) => [`${x.component} ${x.stage}`, x])).values()];
  return {
    id: run.id, title: v.title, product: run.product, state: v.status.state, cost: costs.length ? sum(costs) : null, merged: [...merged].map(([url, m]) => ({ url: /^https?:/.test(url) ? url : "", ...m })),
    extra: [...attempts.values()].reduce((n, a) => n + a.length - 1, 0), lines: last.flatMap((x) => readPatch(x.patch)).reduce((n, f) => n + f.added + f.removed, 0),
    waited: seconds(waits(events)), took: v.ended && v.started ? (+v.ended - +v.started) / 1000 : null,
  };
}

/** Puts the gateway's costs next to what only the factory knows: what was merged, repaired and waited for. */
export function monthCosts(month: string, costs: Cost[], everything: Known[], now: Date): Month {
  const known = everything.filter((k) => !k.d.trial), tried = new Map(everything.filter((k) => k.d.trial).map((k) => [k.run.id, k.run.product]));
  const runs = new Map(known.map((k) => [k.run.id, k])), mine = costs.filter((c) => c.day.startsWith(month)), inRun = mine.filter((c) => runs.has(c.run)), byRun = group(costs, (c) => c.run);
  const paid = new Set(inRun.map((c) => c.run)), all = known.map((k) => ({ k, r: runCost(k, byRun.get(k.run.id) ?? []), end: statusEnd(k.events) }));
  const inMonth = (d: Date) => monthOf(d) === month;
  const merges = (xs: typeof all) => xs.reduce((n, x) => n + x.r.merged.filter((m) => inMonth(m.at)).length, 0);
  const trials = mine.filter((c) => tried.has(c.run)), products = [...group(all, (x) => x.k.run.product)].map(([id, xs]): ProductCost => {
    const ended = xs.filter((x) => x.end && inMonth(x.end));
    return {
      id, title: xs.at(-1)!.k.d.products[id]?.title ?? id, cost: sum(inRun.filter((c) => runs.get(c.run)!.run.product === id)),
      merged: merges(xs), unknown: merges(xs.filter((x) => !x.r.cost)), ended: ended.length, ended_merged: ended.filter((x) => x.r.merged.length).length,
      without: sum(inRun.filter((c) => xs.some((x) => x.k.run.id === c.run && x.end && !x.r.merged.length))).usd,
      waited: seconds(xs.flatMap((x) => waits(x.k.events)).filter((w) => inMonth(new Date(w.to)))), trials: sum(trials.filter((c) => tried.get(c.run) === id)).usd,
    };
  }).filter((p) => p.cost.usd || p.merged || p.ended || p.trials).sort((a, b) => b.cost.usd - a.cost.usd);
  return {
    month, months: [...new Set([monthOf(now), month, ...costs.map((c) => c.day.slice(0, 7)), ...known.flatMap((k) => k.events.slice(0, 1).map((e) => monthOf(e.at)))])].sort().reverse(),
    cost: sum(mine), merged: products.reduce((n, p) => n + p.merged, 0), unknown: products.reduce((n, p) => n + p.unknown, 0), products, other: sum(mine.filter((c) => !runs.has(c.run) && !tried.has(c.run))).usd, trials: sum(trials).usd,
    runs: all.filter((x) => paid.has(x.k.run.id) || (x.end && inMonth(x.end)) || x.r.merged.some((m) => inMonth(m.at))).map((x) => x.r).reverse(),
    roles: [...group(inRun, (c) => `${c.stage}\n${c.role}\n${modelName(c.model)}`).values()].map((xs) => ({ stage: xs[0]!.stage, role: xs[0]!.role, model: modelName(xs[0]!.model), cost: sum(xs) })).sort((a, b) => b.cost.usd - a.cost.usd),
  };
}
const statusEnd = (events: Event[]): Date | null => (["finished", "stopped", "failed"].includes(statusOf(events).state) ? events.at(-1)!.at : null);
