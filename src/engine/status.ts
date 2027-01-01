import type { Event, Usage } from "./store.ts";
import { STAYS_OPEN, type GateResult, type ReleasePart, type Remark } from "./types.ts";

export interface Waiting { topic: string; workflow: string; why: string; reason: string; artifact: string; allowed: string[]; /** For "pick": what can be chosen. */ choices?: string[]; since: Date; }
export interface Status { state: "queued" | "working" | "waiting" | "finished" | "stopped" | "failed"; waiting: Waiting[]; /** What it waits for outside, such as a CI system. */ outside: string[]; cost_usd: number; /** A part of the cost is not known yet. */ cost_open: boolean; detail: string; /** A person stopped it, and it has not ended yet. */ stopping: boolean; }

/** What the checks said about one version, without those that simply passed. This is what a person should read before deciding. */
export function toRead(events: Event[], artifact: string): { warnings: GateResult[]; remarks: ({ gate: string } & Remark)[]; passed: GateResult[] } {
  const results = (events.findLast((e) => e.type === "gates.finished" && e.data.artifact === artifact)?.data.results ?? []) as unknown as GateResult[];
  return { warnings: results.filter((r) => r.outcome === "fail" || r.outcome === "error"), remarks: results.flatMap((r) => (r.remarks ?? []).map((x) => ({ gate: r.id, ...x }))), passed: results.filter((r) => r.outcome === "pass") };
}

const held = (d: any): string => (d.fault ? `Something of the factory did not work, and it tries again by itself: ${d.detail}` : d.detail);
/** What the gateway counted for a run: for each attempt under its label, and when all of it was read last. */
export interface Counted { attempts: Map<string, number>; read: Date | null; }
export const NOT_COUNTED: Counted = { attempts: new Map(), read: null };
/** Nobody could say what this work cost when it ended, and the gateway's calls were not read since. */
export const unsure = (e: Event, x: { cost_unknown?: unknown }, counted: Counted) => x.cost_unknown === true && !(counted.read && counted.read > e.at);
/** State is always worked out from the log, so nothing can report a state that did not happen. Only the cost is the higher one of the log and the gateway, as for the limits. */
export function statusOf(events: Event[], counted: Counted = NOT_COUNTED): Status {
  const waiting = new Map<string, Waiting>(), outside = new Map<string, string>(), queue = new Set<string>(), active = new Set<string>();
  let cost = 0, open = false, ended: any = null, stop = false;
  for (const e of events) {
    const d = e.data as any;
    if (e.type === "waiting") waiting.set(d.topic, { ...d, since: e.at });
    if (e.type === "decision.made" || e.type === "withdrawn") waiting.delete(d.topic);
    const place = `${d.component ?? ""}/${d.effect ?? ""}`;
    if (e.type === "gate.waiting") outside.set(`gates ${d.stage}/${d.component ?? ""}`, held(d));
    if (e.type === "gates.finished") outside.delete(`gates ${d.stage}/${d.component ?? ""}`);
    if (e.type === "agent.waiting") outside.set(`agent ${d.stage}/${d.component ?? ""}`, held(d));
    if (e.type === "agent.finished") outside.delete(`agent ${d.stage}/${d.component ?? ""}`);
    if (e.type === "effect.waiting") outside.set(place, d.detail);
    if (["effect.applied", "effect.failed", "effect.outdated"].includes(e.type)) outside.delete(place);
    if (e.type === "release.waiting") outside.set(`release ${d.topic}`, d.detail); else if (e.type.startsWith("release.")) { outside.delete(`release ${d.topic}`); outside.delete(`gates ${d.stage}/`); }
    if (e.type === "agent.finished" || e.type === "gate.result") { cost += d.cost_usd ?? 0; open ||= unsure(e, d, counted); }
    if (e.type === "work.queued") queue.add(d.topic);
    if (e.type === "work.unpaid") { if (d.ask) outside.delete(d.topic); else outside.set(d.topic, d.detail); }
    if (e.type === "work.started") { queue.delete(d.topic); active.add(d.topic); outside.delete(d.topic); }
    if (e.type === "agent.finished" || e.type === "gates.finished") { active.delete(e.key); outside.delete(e.key); }
    if (e.type === "stop.asked") stop = true;
    if (e.type === "run.ended") ended = d;
  }
  // The others are answered by the engine. And nothing of a stopped run is tried again. Only looking again is possible, because it puts nothing live.
  if (stop) for (const [topic, w] of waiting) if (STAYS_OPEN.includes(w.why)) waiting.set(topic, { ...w, allowed: w.allowed.filter((a) => a !== "retry" || w.why === "release unclear") }); else waiting.delete(topic);
  return { state: ended ? ended.result : events.length === 0 ? "queued" : waiting.size ? "waiting" : queue.size && !active.size ? "queued" : "working", waiting: ended ? [] : [...waiting.values()], outside: ended ? [] : [...outside.values()], cost_usd: Math.round(Math.max(cost, [...counted.attempts.values()].reduce((a, b) => a + b, 0)) * 100) / 100, cost_open: open, detail: ended?.detail ?? "", stopping: stop && !ended };
}

const LANDED: Record<string, string> = { "pull-request": "its pull request stays open", merge: "the change is merged", branch: "the change is on a branch" };
const RELEASED: Record<string, string> = { live: "The change is live.", included: "The change is live.", rolled_back: "The change was put live and taken back, so the version from before is live.", dropped: "The change was not put live.", failed: "Nobody knows for sure what is live now, so please look yourself." };
/** Which version is live after a release, as far as the log knows it. */
function liveNow(d: any): string {
  const name = (c: string, commit: string) => `${c} ${commit.slice(0, 12)}`, of = (which: (p: ReleasePart) => string | null) => ((d.parts ?? []) as ReleasePart[]).flatMap((p) => { const c = which(p); return c ? [name(p.component, c)] : []; }).join(", ");
  if (d.state === "failed") return d.now ? ` When the run ended: ${d.now}` : "";
  const now = d.state === "live" || d.state === "included" ? of((p) => (p.included ? p.previous : p.commit)) : of((p) => p.previous) || Object.entries((d.last ?? {}) as Record<string, string>).map(([c, commit]) => name(c, commit)).join(", ");
  return now ? d.state === "dropped" ? ` The last version that was proven live: ${now}.` : ` Live now: ${now}.` : "";
}
/** What a person has to know about a run that they stopped. Empty if nobody pressed "stop": then the answer to a question says it. */
export function leftBehind(events: Event[]): string {
  const stop = events.find((e) => e.type === "stop.asked"); if (!stop) return "";
  const all = events.filter((e) => e.type === "effect.applied").map((e) => e.data as any).filter((x) => x.effect !== "deploy" && x.effect !== "rollback"), at = (x: any) => `${x.component} ${x.result?.url ?? ""}`, merged = new Set(all.filter((x) => x.effect === "merge").map(at)), many = new Set(all.map((x) => x.component).filter(Boolean)).size > 1;
  const done = [...new Set(all.filter((x) => x.effect !== "pull-request" || !merged.has(at(x))).map((x) => `${many && x.component ? `${x.component}: ` : ""}${LANDED[x.effect] ?? `"${x.effect}" is done`}`))];
  const unsure = events.filter((e) => e.type === "effect.failed" && e.data.stopped).map((e) => `Whether "${e.data.effect}" was done could not be checked, so please look yourself.`);
  const end = events.findLast((e) => e.type === "release.ended")?.data, live = end && RELEASED[String(end.state)];
  return [`${stop.data.by} stopped the run.`, ...(done.length ? [`Stopping does not undo what was done before: ${done.join(", ")}.`] : []), ...(live ? [`${live}${liveNow(end)}`] : []), ...unsure].join(" ");
}

const usd = (n: number) => `$${n.toFixed(2)}`;
/** One line about all runs together. */
export const inUse = (u: Usage): string => `${u.working} of ${u.limits.max_sandboxes} places in use. This month: ${usd(u.spent)} spent${u.limits.max_month_usd ? ` of ${usd(u.limits.max_month_usd)}` : ", no limit set"}${u.held ? `, up to ${usd(u.held)} more set aside for work that is going on` : ""}.`;
