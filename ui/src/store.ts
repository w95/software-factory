import { useSyncExternalStore } from "react";
import { reply } from "./answers.ts";
import { CHATS } from "./chats.ts";
import { LESSONS, LIMITS, NOTES, NOW, PRODUCTS, RUNS, setNow } from "./data.ts";
import { FLOWS, stagesOf } from "./flows.ts";
import { STAGE_NAME, type Chat, type Decision, type Entry, type Feature, type Flow, type Lesson, type Live, type Message, type Note, type Product, type Run, type Stage } from "./types.ts";

/**
 * In the preview, this takes the place of the engine: answers change what is on the screen, and a reload brings everything back.
 * In front of a real factory, "live" holds what the factory said. Then answers and new runs go to the factory, and what it does not know stays an example.
 */
export interface World { live: Live | null; runs: Run[]; lessons: Lesson[]; notes: Note[]; projects: Product[]; flows: Flow[]; chats: Chat[]; said: { text: string; n: number; undo?: World } | null }
const MADE: World = { live: null, runs: RUNS, lessons: LESSONS, notes: NOTES, projects: PRODUCTS, flows: FLOWS, chats: CHATS, said: null };
let world = MADE;
/** The made-up world, for the parts that the real factory has no data for. */
export const sample = (w: World) => (w.live ? MADE : w);
const listeners = new Set<() => void>();
const set = (next: World) => { world = next; listeners.forEach((l) => l()); };
const say = (next: World, text: string, undo?: World) => set({ ...next, said: { text, n: (world.said?.n ?? 0) + 1, undo } });

/** The factory put its mark on the page, so an example must never stand in for it silently. */
/** All stages of several paths, in an order that fits each of them. */
export function inOrder(paths: string[][]): string[] {
  const out: string[] = [];
  for (const path of [...paths].sort((a, b) => b.length - a.length)) path.forEach((s, i) => { if (out.includes(s)) return; const next = path.slice(i + 1).find((x) => out.includes(x)); out.splice(next ? out.indexOf(next) : out.length, 0, s); });
  return out;
}
export const REAL = typeof document !== "undefined" && document.documentElement.hasAttribute("data-factory");
export async function ask<T>(at: string): Promise<T> { const r = await fetch(at, { credentials: "same-origin", headers: { accept: "application/json" } }); if (!r.ok) throw new Error(r.status === 401 ? "key" : "away"); return r.json() as Promise<T>; }
export async function post(at: string, form: Record<string, string>): Promise<{ id: string }> {
  const r = await fetch(at, { method: "POST", credentials: "same-origin", headers: { accept: "application/json" }, body: new URLSearchParams(form) }).catch(() => { throw new Error("The factory does not answer. Look at the run before you try again, because your answer may have arrived."); });
  const said = await r.json().catch(() => ({})) as { id?: string; problem?: string };
  if (!r.ok || !said.id) throw new Error(said.problem ?? "The factory did not accept this."); return { id: said.id };
}
/** Sends an answer about exactly the version that was on the screen. The factory refuses it if another one waits by now. */
export async function answer(run: Run, decision: string, note: string, show: (ok: boolean) => Promise<void>, choice?: string): Promise<boolean> {
  let ok = true, text = `${{ ...RESULT, continue: "More budget allowed" }[decision as Decision] ?? "Saved"}: ${run.title}`;
  try { await post(`runs/${run.id}/decide`, { topic: run.question!.topic!, artifact: run.question!.artifact!, decision, note, ...(choice ? { choice } : {}) }); } catch (e) { ok = false; text = (e as Error).message; }
  await show(ok).catch(() => {}); await load().catch(() => {}); tell(text); return ok;
}
/** Asks for a running copy of the change on the screen. The engine opens it in a moment. */
export async function reopen(run: Run) { try { await post(`runs/${run.id}/preview`, { topic: run.question!.topic!, artifact: run.question!.artifact! }); } catch (e) { tell((e as Error).message); } }
/** Starts a real run. It costs money from here on. Throws with the reason when the factory refuses. */
export async function begin(request: string, target: string, from: Record<string, string> = {}): Promise<string> { const { id } = await post("runs", { request, target, ...from }); await load().catch(() => {}); return id; }
/** Starts the run that looks for the cause of a live fault. It costs money from here on. */
export async function findCause(fault: string): Promise<string> { const { id } = await post(`faults/${fault}/start`, {}); await load().catch(() => {}); return id; }
/** Reads everything again. Goals, instructions and the like are not in the factory yet, so they are filled with examples and marked. */
export async function load() {
  const live = await ask<Live>("data"), like = PRODUCTS[0]!;
  setNow(live.at);
  set({ ...world, live, runs: live.runs, lessons: live.lessons, notes: live.notes, flows: live.flows, chats: world.live ? world.chats : CHATS.map((c) => ({ ...c, made: true })), projects: live.projects.map((p) => ({ ...p, goal: like.goal, instructions: like.instructions, files: like.files, features: like.features.map(({ run: _, ...f }) => f) })) });
}
/** Keeps "12 min ago" true between two readings. */
export const tick = () => { if (world.live) { setNow(new Date().toISOString()); set({ ...world }); } };
const idle = () => { if (world.live) tell("This part is not connected yet. Nothing was changed or saved."); return !!world.live; };

/** A short message at the bottom, for things that change nothing on the screen. */
export const tell = (text: string) => say(world, text);
export const useWorld = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => world);
export const hush = () => set({ ...world, said: null });
export const undo = () => { const before = world.said?.undo; if (before) set({ ...before, said: null }); };

export const costOf = (r: Run) => r.paid ?? Object.values(r.costs).reduce((a, b) => a + b, 0);
/** The same in words. What nobody could count yet must not look as if it was free. */
export const costIn = (r: Run) => (!r.open ? usd(costOf(r)) : costOf(r) ? `${usd(costOf(r))} or more` : "Cost not known yet");
/** The run that an address begins with. What follows names a part of it. */
export const runWith = (at: string) => runNamed(at.split("/")[0]!);
const runNamed = (id: string) => world.runs.find((r) => r.id === id) ?? (world.live ? RUNS.find((r) => r.id === id) : undefined);
export const productOf = (id: string): Product => world.projects.find((p) => p.id === id) ?? PRODUCTS.find((p) => p.id === id) ?? { ...PRODUCTS[0]!, id, title: id };
export const flowNamed = (id = "change"): Flow => world.flows.find((f) => f.id === id) ?? FLOWS.find((f) => f.id === id) ?? { ...FLOWS[0]!, id, title: id };
/** What a month cost, for everything or for one project. There are two counts of this month, the factory's and the gateway's, and each has a limit that stops work. So the higher one is shown. */
export function spent(month: string, product?: string): number {
  const m = world.live?.costsRead ? world.live.months.find((x) => x.month === month) : undefined;
  const gateway = product ? ((p) => (p ? p.usd + p.trials : 0))(m?.products.find((x) => x.id === product)) : (m?.usd ?? 0);
  if (world.live && month === NOW.slice(0, 7)) return Math.max(gateway, product ? (world.live.spentBy[product] ?? 0) : world.live.spent);
  if (world.live?.costsRead) return gateway;
  return spentIn(world.runs.filter((r) => !product || r.product === product), month);
}
export const limits = () => (world.live ? { month: world.live.month, places: world.live.places } : { month: LIMITS.month as number | null, places: LIMITS.places });
export const spentIn = (runs: Run[], month: string) => runs.filter((r) => r.started.startsWith(month)).reduce((n, r) => n + costOf(r), 0);
/** What all runs cost, the failed ones too, for each change that was merged. */
export const each = (runs: Run[]) => { const m = runs.filter((r) => r.merged).length; return m ? runs.filter((r) => r.ended || r.merged).reduce((n, r) => n + costOf(r), 0) / m : 0; };
export const placesUsed = (runs: Run[]) => runs.filter((r) => r.state === "working").reduce((n, r) => n + Math.max(1, r.workers?.length ?? 1), 0);

const WORK: Record<string, string> = { research: "The researcher reads what people said and did.", define: "The analyst reads the code and writes the requirements.", design: "The designer draws every screen in every state.", plan: "The planner reads the code and writes a plan.", build: "The builders start with the first phase.", verify: "The change goes to a pull request, and you decide about it there.", release: "One in ten people get it first. Then everyone, if nothing breaks.", operate: "The watcher repeats the fault in a test.", learn: "The factory compares real use with the goal on the review date." };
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
const RESULT: Record<Decision, string> = { pick: "Chosen", keep: "Kept", rework: "One more round", remove: "To be removed", approve: "Approved", changes: "Sent back with your comment", override: "Accepted although a check failed", retry: "The agent tries again", rollback: "Going back to the version from before", stop: "The run was stopped" };

export function decide(id: string, d: Decision, note = "") {
  if (idle()) return;
  const run = world.runs.find((r) => r.id === id);
  if (!run?.question) return;
  say({ ...world, runs: world.runs.map((r) => (r.id === id ? answered(r, d, note) : r)) }, `${RESULT[d]}: ${run.title}`);
}
export async function halt(id: string) {
  const run = world.runs.find((r) => r.id === id);
  if (!run || run.ended) return;
  if (world.live) {
    let text = `The run is being stopped: ${run.title}`;
    try { await post(`runs/${id}/stop`, {}); } catch (e) { text = (e as Error).message; }
    await load().catch(() => {}); return tell(text);
  }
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
  if (idle()) return;
  const l = world.lessons.find((x) => x.id === id)!, before = world;
  say({ ...world, lessons: world.lessons.filter((x) => x.id !== id), notes: accept ? [{ id: `from-${l.id}`, product: l.product, title: text, text: "", source: l.from }, ...world.notes] : world.notes }, accept ? "Accepted. Agents get this from the next run on." : "Rejected. No agent will see it.", before);
}

export const setProject = (id: string, part: Partial<Product>) => idle() || set({ ...world, projects: world.projects.map((p) => (p.id === id ? { ...p, ...part } : p)) });
export const addFeature = (id: string, f: Omit<Feature, "id">) => setProject(id, { features: [...productOf(id).features, { ...f, id: `new-${productOf(id).features.length}` }] });
export function addProject(p: Product) { if (!idle()) say({ ...world, projects: [...world.projects, p] }, `The analyst reads ${p.title} now`); }
/** A chat that belongs to no project can be put into one. */
export const moveChat = (id: string, product: string) => idle() || say({ ...world, chats: world.chats.map((c) => (c.id === id ? { ...c, product } : c)) }, `Moved to ${productOf(product).title}`);
export const setFlow = (flow: Flow) => idle() || set({ ...world, flows: world.flows.map((f) => (f.id === flow.id ? flow : f)) });

const inChat = (id: string, change: (c: Chat) => Chat) => set({ ...world, chats: world.chats.map((c) => (c.id === id ? change(c) : c)) });
export interface Choice { product?: string; flow: string | null }
/** Adds what you wrote. The answer comes a moment later, from a few fixed rules instead of a model. */
export function send(chat: string | null, text: string, choice: Choice): string {
  const id = chat ?? `chat-${Math.max(...world.chats.map((c) => Number(c.id.slice(5)))) + 1}`, mine: Message = { from: "me", text };
  if (!chat) set({ ...world, chats: [{ id, title: text.length > 42 ? `${text.slice(0, 40).trimEnd()}…` : text, product: choice.product, at: NOW, messages: [mine], busy: true, ...(world.live ? { made: true } : {}) }, ...world.chats] });
  else inChat(id, (c) => ({ ...c, at: NOW, busy: true, messages: [...c.messages.map((m) => ({ ...m, fresh: false })), mine] }));
  setTimeout(() => inChat(id, (c) => ({ ...c, busy: false, messages: [...c.messages, { ...(world.live ? NOBODY : reply(text, choice, world)), from: "factory", fresh: true }] })), 1500);
  return id;
}
const NOBODY = { text: "I cannot answer yet, because no model is connected to this chat. If you want something built, start it as a run.", parts: [{ kind: "link" as const, to: "new", title: "Start a run", text: "Say what should be built, and choose the project" }] };
/** Starts what an answer offered, and ties the run to that answer. */
export function accept(chat: string, at: number, other?: { flow?: string; product?: string }) {
  if (idle()) return;
  const offer = world.chats.find((c) => c.id === chat)!.messages[at]!.parts!.find((p) => p.kind === "offer")!;
  const run = other ? undefined : start(offer.request, offer.product, offer.flow);
  inChat(chat, (c) => ({ ...c, product: c.product ?? (run ? offer.product : undefined), messages: c.messages.map((m, i) => (i === at ? { ...m, fresh: false, parts: m.parts!.map((p) => (p.kind === "offer" ? { ...p, run, ...other } : p)) } : m)) }));
}

export const usd = (n: number) => `$${n.toFixed(2)}`;
export const minutes = (m: number) => (m < 60 ? `${Math.max(0, Math.round(m))} min` : m < 1440 ? `${Math.floor(m / 60)} h ${Math.round(m % 60)} min` : `${Math.round(m / 1440)} days`);
export const between = (a: string, b: string) => (+new Date(b) - +new Date(a)) / 60_000;
export const since = (at: string) => minutes(between(at, NOW));
export const ago = (at: string) => { const m = between(at, NOW); return m < 1 ? "just now" : `${m >= 600 && m < 1440 ? `${Math.floor(m / 60)} h` : since(at)} ago`; };
/** The preview shows its own fixed time. The real factory shows the time where you are. */
export const clock = (at: string) => (world.live ? new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : at.slice(11, 16));
export const day = (at: string) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(world.live && at.length > 10 ? {} : { timeZone: "UTC" }) });
export const monthName = (m = NOW) => new Date(`${m.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" });
/** "$1.20 of $20", or only the first part when no limit is set. */
export const ofLimit = (n: number, limit: number | null) => `${usd(n)}${limit === null ? "" : ` of $${limit}`}`;
export const stageName = (s: Stage) => STAGE_NAME[s] ?? s.replaceAll("-", " ").replace(/^./, (c) => c.toUpperCase());
