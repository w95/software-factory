import type { Event } from "./store.ts";
import type { GateResult, Remark } from "./types.ts";

export interface Waiting { topic: string; workflow: string; why: string; reason: string; artifact: string; allowed: string[]; since: Date; }
export interface Status { state: "queued" | "working" | "waiting" | "finished" | "stopped" | "failed"; waiting: Waiting[]; /** What it waits for outside, such as a CI system. */ outside: string[]; cost_usd: number; detail: string; }

/** What the checks said about one version, without those that simply passed. This is what a person should read before deciding. */
export function toRead(events: Event[], artifact: string): { warnings: GateResult[]; remarks: ({ gate: string } & Remark)[]; passed: GateResult[] } {
  const results = (events.findLast((e) => e.type === "gates.finished" && e.data.artifact === artifact)?.data.results ?? []) as unknown as GateResult[];
  return { warnings: results.filter((r) => r.outcome === "fail" || r.outcome === "error"), remarks: results.flatMap((r) => (r.remarks ?? []).map((x) => ({ gate: r.id, ...x }))), passed: results.filter((r) => r.outcome === "pass") };
}

/** State is always worked out from the log, so nothing can report a state that did not happen. */
export function statusOf(events: Event[]): Status {
  const waiting = new Map<string, Waiting>(), outside = new Map<string, string>();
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
    if (e.type === "agent.finished" || e.type === "gate.result") cost += d.cost_usd ?? 0;
    if (e.type === "run.ended") ended = d;
  }
  return { state: ended ? ended.result : events.length === 0 ? "queued" : waiting.size ? "waiting" : "working", waiting: ended ? [] : [...waiting.values()], outside: ended ? [] : [...outside.values()], cost_usd: Math.round(cost * 100) / 100, detail: ended?.detail ?? "" };
}
