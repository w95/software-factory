import { useSyncExternalStore } from "react";
import { reply } from "./answers.ts";
import { CHATS } from "./chats.ts";
import { LESSONS, LIMITS, NOTES, NOW, PRODUCTS, RUNS } from "./data.ts";
import { FLOWS, stagesOf } from "./flows.ts";
import { STAGE_NAME, type Chat, type Decision, type Entry, type Feature, type Flow, type Lesson, type Message, type Note, type Product, type Run, type Stage } from "./types.ts";

/** Takes the place of the engine: answers change what is on the screen, and a reload brings everything back. */
export interface World { runs: Run[]; lessons: Lesson[]; notes: Note[]; projects: Product[]; flows: Flow[]; chats: Chat[]; said: { text: string; n: number; undo?: World } | null }
let world: World = { runs: RUNS, lessons: LESSONS, notes: NOTES, projects: PRODUCTS, flows: FLOWS, chats: CHATS, said: null };
const listeners = new Set<() => void>();
const set = (next: World) => { world = next; listeners.forEach((l) => l()); };
const say = (next: World, text: string, undo?: World) => set({ ...next, said: { text, n: (world.said?.n ?? 0) + 1, undo } });

/** A short message at the bottom, for things that change nothing on the screen. */
export const tell = (text: string) => say(world, text);
export const useWorld = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => world);
export const hush = () => set({ ...world, said: null });
export const undo = () => { const before = world.said?.undo; if (before) set({ ...before, said: null }); };

export const costOf = (r: Run) => Object.values(r.costs).reduce((a, b) => a + b, 0);
export const productOf = (id: string) => world.projects.find((p) => p.id === id)!;
export const flowNamed = (id = "change") => world.flows.find((f) => f.id === id)!;
export const spentIn = (runs: Run[], month: string) => runs.filter((r) => r.started.startsWith(month)).reduce((n, r) => n + costOf(r), 0);
/** What all runs cost, the failed ones too, for each change that was merged. */
export const each = (runs: Run[]) => { const m = runs.filter((r) => r.merged).length; return m ? runs.filter((r) => r.ended || r.merged).reduce((n, r) => n + costOf(r), 0) / m : 0; };
export const placesUsed = (runs: Run[]) => runs.filter((r) => r.state === "working").reduce((n, r) => n + Math.max(1, r.workers?.length ?? 1), 0);

const WORK: Record<Stage, string> = { research: "The researcher reads what people said and did.", define: "The analyst reads the code and writes the requirements.", design: "The designer draws every screen in every state.", plan: "The planner reads the code and writes a plan.", build: "The builders start with the first phase.", verify: "The change goes to a pull request, and you decide about it there.", release: "One in ten people get it first. Then everyone, if nothing breaks.", operate: "The watcher repeats the fault in a test.", learn: "The factory compares real use with the goal on the review date." };
const DONE: Partial<Record<Decision, string>> = { keep: "You kept the feature", rework: "You asked for one more round", remove: "You decided to remove it" };
/** What an answer leads to, in the same order as in the engine. */
function answered(r: Run, d: Decision, note: string): Run {
  const kind = r.question!.kind, path = stagesOf(r.flow), next = path[path.indexOf(r.stage) + 1] ?? r.stage, add = (...entries: Omit<Entry, "at" | "stage">[]) => [...r.log, ...entries.map((e) => ({ ...e, at: NOW, stage: r.stage }))];
  const said = note ? { detail: `“${note}”` } : {}, go = (stage: Stage, text = WORK[stage]): Partial<Run> => ({ stage, state: "working", question: undefined, outside: text });
  if (d === "stop") return { ...r, state: "stopped", ended: NOW, question: undefined, end: "You stopped the run", log: add({ tone: "person", text: "You stopped the run" }) };
  if (d === "keep" || d === "remove" || d === "rework") return { ...r, state: "finished", ended: NOW, question: undefined, log: add({ tone: "person", text: DONE[d]! }, ...(d === "keep" ? [] : [{ tone: "effect" as const, text: d === "remove" ? "A new run removes it" : "The next round is on the roadmap" }])) };
  if (d === "changes" || d === "retry") return { ...r, ...go(kind === "change" ? "build" : r.stage, d === "changes" ? "The agent works on what you asked for. You will be asked again about the new version." : "The agent tries again with your hint."), log: add({ tone: "person", text: d === "changes" ? "You asked for changes" : "You gave a hint", ...said }) };
  if (d === "override") return { ...r, ...go("verify"), pull: r.pull ?? 59, log: add({ tone: "person", text: "You accepted it although a check failed" }, { tone: "effect", text: "Pull request 59 opened" }) };
  if (d === "pick") return { ...r, ...go(next), log: add({ tone: "person", text: "You chose the problem", ...said }) };
  if (kind === "change") return { ...r, ...go(next), merged: true, log: add({ tone: "person", text: `You approved version ${r.question!.version}` }, { tone: "effect", text: `Merged as pull request ${r.pull}` }) };
  return { ...r, ...go(next), log: add({ tone: "person", text: `You approved the ${kind}` }) };
}
const RESULT: Record<Decision, string> = { pick: "Chosen", keep: "Kept", rework: "One more round", remove: "To be removed", approve: "Approved", changes: "Sent back with your comment", override: "Accepted although a check failed", retry: "The agent tries again", stop: "The run was stopped" };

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
export function start(request: string, product: string, flow = "change"): string {
  const id = `run-${Math.max(...world.runs.map((r) => Number(r.id.slice(4)))) + 1}`, first = request.trim().split(/\n|(?<=[.?!])\s/)[0]!.replace(/[.?!]$/, "");
  const free = placesUsed(world.runs) < LIMITS.places;
  const run: Run = { id, title: first.length > 70 ? `${first.slice(0, 68)}…` : first, request: request.trim(), product, flow, state: free ? "working" : "queued", stage: stagesOf(flow)[0]!, started: NOW, costs: {}, outside: free ? WORK[stagesOf(flow)[0]!] : "All places are taken. It starts by itself when one is free.", log: [{ at: NOW, stage: stagesOf(flow)[0]!, tone: "person", text: "You started the run" }] };
  say({ ...world, runs: [run, ...world.runs] }, `${free ? "Started" : "In the queue"}: ${run.title}`);
  return id;
}
export function judge(id: string, accept: boolean, text: string) {
  const l = world.lessons.find((x) => x.id === id)!, before = world;
  say({ ...world, lessons: world.lessons.filter((x) => x.id !== id), notes: accept ? [{ id: `from-${l.id}`, product: l.product, title: text, text: "", source: l.from }, ...world.notes] : world.notes }, accept ? "Accepted. Agents get this from the next run on." : "Rejected. No agent will see it.", before);
}

export const setProject = (id: string, part: Partial<Product>) => set({ ...world, projects: world.projects.map((p) => (p.id === id ? { ...p, ...part } : p)) });
export const addFeature = (id: string, f: Omit<Feature, "id">) => setProject(id, { features: [...productOf(id).features, { ...f, id: `new-${productOf(id).features.length}` }] });
export function addProject(p: Product) { say({ ...world, projects: [...world.projects, p] }, `The analyst reads ${p.title} now`); }
/** A chat that belongs to no project can be put into one. */
export const moveChat = (id: string, product: string) => say({ ...world, chats: world.chats.map((c) => (c.id === id ? { ...c, product } : c)) }, `Moved to ${productOf(product).title}`);
export const setFlow = (flow: Flow) => set({ ...world, flows: world.flows.map((f) => (f.id === flow.id ? flow : f)) });

const inChat = (id: string, change: (c: Chat) => Chat) => set({ ...world, chats: world.chats.map((c) => (c.id === id ? change(c) : c)) });
export interface Choice { product?: string; flow: string | null }
/** Adds what you wrote. The answer comes a moment later, from a few fixed rules instead of a model. */
export function send(chat: string | null, text: string, choice: Choice): string {
  const id = chat ?? `chat-${Math.max(...world.chats.map((c) => Number(c.id.slice(5)))) + 1}`, mine: Message = { from: "me", text };
  if (!chat) set({ ...world, chats: [{ id, title: text.length > 42 ? `${text.slice(0, 40).trimEnd()}…` : text, product: choice.product, at: NOW, messages: [mine], busy: true }, ...world.chats] });
  else inChat(id, (c) => ({ ...c, at: NOW, busy: true, messages: [...c.messages.map((m) => ({ ...m, fresh: false })), mine] }));
  setTimeout(() => inChat(id, (c) => ({ ...c, busy: false, messages: [...c.messages, { ...reply(text, choice, world), from: "factory", fresh: true }] })), 1500);
  return id;
}
/** Starts what an answer offered, and ties the run to that answer. */
export function accept(chat: string, at: number, other?: { flow?: string; product?: string }) {
  const offer = world.chats.find((c) => c.id === chat)!.messages[at]!.parts!.find((p) => p.kind === "offer")!;
  const run = other ? undefined : start(offer.request, offer.product, offer.flow);
  inChat(chat, (c) => ({ ...c, product: c.product ?? (run ? offer.product : undefined), messages: c.messages.map((m, i) => (i === at ? { ...m, fresh: false, parts: m.parts!.map((p) => (p.kind === "offer" ? { ...p, run, ...other } : p)) } : m)) }));
}

export const usd = (n: number) => `$${n.toFixed(2)}`;
export const minutes = (m: number) => (m < 60 ? `${Math.max(0, Math.round(m))} min` : m < 1440 ? `${Math.floor(m / 60)} h ${Math.round(m % 60)} min` : `${Math.round(m / 1440)} days`);
export const between = (a: string, b: string) => (+new Date(b) - +new Date(a)) / 60_000;
export const since = (at: string) => minutes(between(at, NOW));
export const ago = (at: string) => { const m = between(at, NOW); return m < 1 ? "just now" : `${m >= 600 && m < 1440 ? `${Math.floor(m / 60)} h` : since(at)} ago`; };
export const clock = (at: string) => at.slice(11, 16);
export const day = (at: string) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
export const stageName = (s: Stage) => STAGE_NAME[s];
