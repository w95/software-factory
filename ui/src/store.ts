import { useSyncExternalStore } from "react";
import { LESSONS, LIMITS, NOTES, NOW, PRODUCTS, RUNS } from "./data.ts";
import { STAGE_NAME, type Decision, type Entry, type Lesson, type Note, type Run, type Stage } from "./types.ts";

/** Takes the place of the engine: answers change what is on the screen, and a reload brings everything back. */
export interface World { runs: Run[]; lessons: Lesson[]; notes: Note[]; said: { text: string; n: number; undo?: World } | null }
let world: World = { runs: RUNS, lessons: LESSONS, notes: NOTES, said: null };
const listeners = new Set<() => void>();
const set = (next: World) => { world = next; listeners.forEach((l) => l()); };
const say = (next: World, text: string, undo?: World) => set({ ...next, said: { text, n: (world.said?.n ?? 0) + 1, undo } });

/** A short message at the bottom, for things that change nothing on the screen. */
export const tell = (text: string) => say(world, text);
export const useWorld = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => world);
export const hush = () => set({ ...world, said: null });
export const undo = () => { const before = world.said?.undo; if (before) set({ ...before, said: null }); };

export const costOf = (r: Run) => Object.values(r.costs).reduce((a, b) => a + b, 0);
export const productOf = (id: string) => PRODUCTS.find((p) => p.id === id)!;
export const spentIn = (runs: Run[], month: string) => runs.filter((r) => r.started.startsWith(month)).reduce((n, r) => n + costOf(r), 0);
export const placesUsed = (runs: Run[]) => runs.filter((r) => r.state === "working").reduce((n, r) => n + Math.max(1, r.workers?.length ?? 1), 0);

/** What an answer leads to, in the same order as in the engine. */
function answered(r: Run, d: Decision, note: string): Run {
  const kind = r.question!.kind, add = (...entries: Omit<Entry, "at" | "stage">[]) => [...r.log, ...entries.map((e) => ({ ...e, at: NOW, stage: r.stage }))];
  const said = note ? { detail: `“${note}”` } : {}, go = (stage: Stage, text: string): Partial<Run> => ({ stage, state: "working", question: undefined, outside: text });
  if (d === "stop") return { ...r, state: "stopped", ended: NOW, question: undefined, end: "You stopped the run", log: add({ tone: "person", text: "You stopped the run" }) };
  if (d === "changes" || d === "retry") return { ...r, ...go(kind === "change" ? "build" : r.stage, d === "changes" ? "The agent works on what you asked for. You will be asked again about the new version." : "The agent tries again with your hint."), log: add({ tone: "person", text: d === "changes" ? "You asked for changes" : "You gave a hint", ...said }) };
  if (d === "override") return { ...r, ...go("ship", "The change goes to a pull request, and you decide about it there."), pull: r.pull ?? 59, log: add({ tone: "person", text: "You accepted it although a check failed" }, { tone: "effect", text: "Pull request 59 opened" }) };
  if (kind === "requirements") return { ...r, ...go("plan", "The planner reads the code and writes a plan."), log: add({ tone: "person", text: "You approved the requirements" }) };
  if (kind === "plan") return { ...r, ...go("build", "The builders start with the first phase."), log: add({ tone: "person", text: "You approved the plan" }) };
  return { ...r, ...go("after-merge", "The main branch is tested once more."), merged: true, log: add({ tone: "person", text: `You approved version ${r.question!.version}` }, { tone: "effect", text: `Merged as pull request ${r.pull}` }) };
}
const RESULT: Record<Decision, string> = { approve: "Approved", changes: "Sent back with your comment", override: "Accepted although a check failed", retry: "The agent tries again", stop: "The run was stopped" };

export function decide(id: string, d: Decision, note = "") {
  const run = world.runs.find((r) => r.id === id);
  if (!run?.question) return;
  say({ ...world, runs: world.runs.map((r) => (r.id === id ? answered(r, d, note) : r)) }, `${RESULT[d]}: ${run.title}`);
}
export function halt(id: string) {
  const run = world.runs.find((r) => r.id === id);
  if (!run || run.ended) return;
  say({ ...world, runs: world.runs.map((r) => (r.id === id ? { ...r, state: "stopped", ended: NOW, question: undefined, outside: undefined, workers: undefined, end: "You stopped the run", log: [...r.log, { at: NOW, stage: r.stage, tone: "person", text: "You stopped the run" }] } : r)) }, `${RESULT.stop}: ${run.title}`);
}
export function start(request: string, product: string): string {
  const id = `run-${Math.max(...world.runs.map((r) => Number(r.id.slice(4)))) + 1}`, first = request.trim().split(/\n|(?<=[.?!])\s/)[0]!.replace(/[.?!]$/, "");
  const free = placesUsed(world.runs) < LIMITS.places;
  const run: Run = { id, title: first.length > 70 ? `${first.slice(0, 68)}…` : first, request: request.trim(), product, state: free ? "working" : "queued", stage: "define", started: NOW, costs: {}, outside: free ? "The analyst reads the code and writes the requirements." : "All places are taken. It starts by itself when one is free.", log: [{ at: NOW, stage: "define", tone: "person", text: "You started the run" }] };
  say({ ...world, runs: [run, ...world.runs] }, `${free ? "Started" : "In the queue"}: ${run.title}`);
  return id;
}
export function judge(id: string, accept: boolean, text: string) {
  const l = world.lessons.find((x) => x.id === id)!, before = world;
  say({ ...world, lessons: world.lessons.filter((x) => x.id !== id), notes: accept ? [{ id: `from-${l.id}`, product: l.product, title: text, text: "", source: l.from }, ...world.notes] : world.notes }, accept ? "Accepted. Agents get this from the next run on." : "Rejected. No agent will see it.", before);
}

export const usd = (n: number) => `$${n.toFixed(2)}`;
export const minutes = (m: number) => (m < 60 ? `${Math.max(0, Math.round(m))} min` : m < 1440 ? `${Math.floor(m / 60)} h ${Math.round(m % 60)} min` : `${Math.round(m / 1440)} days`);
export const between = (a: string, b: string) => (+new Date(b) - +new Date(a)) / 60_000;
export const since = (at: string) => minutes(between(at, NOW));
export const ago = (at: string) => { const m = between(at, NOW); return m < 1 ? "just now" : `${m >= 600 && m < 1440 ? `${Math.floor(m / 60)} h` : since(at)} ago`; };
export const clock = (at: string) => at.slice(11, 16);
export const day = (at: string) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
export const stageName = (s: Stage) => STAGE_NAME[s];
