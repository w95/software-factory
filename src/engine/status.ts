import type { Event, Usage } from "./store.ts";
import type { GateResult, Remark } from "./types.ts";

export interface Waiting { topic: string; workflow: string; why: string; reason: string; artifact: string; allowed: string[]; /** For "pick": what can be chosen. */ choices?: string[]; since: Date; }
export interface Status { state: "queued" | "working" | "waiting" | "finished" | "stopped" | "failed"; waiting: Waiting[]; /** What it waits for outside, such as a CI system. */ outside: string[]; cost_usd: number; detail: string; }

/** What the checks said about one version, without those that simply passed. This is what a person should read before deciding. */
export function toRead(events: Event[], artifact: string): { warnings: GateResult[]; remarks: ({ gate: string } & Remark)[]; passed: GateResult[] } {
  const results = (events.findLast((e) => e.type === "gates.finished" && e.data.artifact === artifact)?.data.results ?? []) as unknown as GateResult[];
  return { warnings: results.filter((r) => r.outcome === "fail" || r.outcome === "error"), remarks: results.flatMap((r) => (r.remarks ?? []).map((x) => ({ gate: r.id, ...x }))), passed: results.filter((r) => r.outcome === "pass") };
}

/** State is always worked out from the log, so nothing can report a state that did not happen. */
export function statusOf(events: Event[]): Status {
  const waiting = new Map<string, Waiting>(), outside = new Map<string, string>(), queue = new Set<string>(), active = new Set<string>();
  let cost = 0, ended: any = null;
  for (const e of events) {
    const d = e.data as any;
    if (e.type === "waiting") waiting.set(d.topic, { ...d, since: e.at });
    if (e.type === "decision.made" || e.type === "withdrawn") waiting.delete(d.topic);
    const place = `${d.component ?? ""}/${d.effect ?? ""}`;
    if (e.type === "gate.waiting") outside.set(`gates ${d.stage}/${d.component ?? ""}`, d.detail);
    if (e.type === "gates.finished") outside.delete(`gates ${d.stage}/${d.component ?? ""}`);
    if (e.type === "agent.waiting") outside.set(`agent ${d.stage}/${d.component ?? ""}`, d.detail);
    if (e.type === "agent.finished") outside.delete(`agent ${d.stage}/${d.component ?? ""}`);
    if (e.type === "effect.waiting") outside.set(place, d.detail);
    if (["effect.applied", "effect.failed", "effect.outdated"].includes(e.type)) outside.delete(place);
    if (e.type === "release.waiting") outside.set(`release ${d.topic}`, d.detail); else if (e.type.startsWith("release.")) { outside.delete(`release ${d.topic}`); outside.delete(`gates ${d.stage}/`); }
    if (e.type === "agent.finished" || e.type === "gate.result") cost += d.cost_usd ?? 0;
    if (e.type === "work.queued") queue.add(d.topic);
    if (e.type === "work.unpaid") { if (d.ask) outside.delete(d.topic); else outside.set(d.topic, d.detail); }
    if (e.type === "work.started") { queue.delete(d.topic); active.add(d.topic); outside.delete(d.topic); }
    if (e.type === "agent.finished" || e.type === "gates.finished") { active.delete(e.key); outside.delete(e.key); }
    if (e.type === "run.ended") ended = d;
  }
  return { state: ended ? ended.result : events.length === 0 ? "queued" : waiting.size ? "waiting" : queue.size && !active.size ? "queued" : "working", waiting: ended ? [] : [...waiting.values()], outside: ended ? [] : [...outside.values()], cost_usd: Math.round(cost * 100) / 100, detail: ended?.detail ?? "" };
}

const usd = (n: number) => `$${n.toFixed(2)}`;
/** One line about all runs together. */
export const inUse = (u: Usage): string => `${u.working} of ${u.limits.max_sandboxes} places in use. This month: ${usd(u.spent)} spent${u.limits.max_month_usd ? ` of ${usd(u.limits.max_month_usd)}` : ", no limit set"}${u.held ? `, up to ${usd(u.held)} more set aside for work that is going on` : ""}.`;
