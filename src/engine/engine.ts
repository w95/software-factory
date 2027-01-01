import { DBOS } from "@dbos-inc/dbos-sdk";
import pg from "pg";
import { chosenProblem } from "../quality/problems.mjs";
import { openPart } from "../quality/requirements.mjs";
import { PLAN_CHECKS, PROBLEM_CHECKS, readPlan, REQUIREMENT_CHECKS } from "./checks.ts";
import { buildContext } from "./context.ts";
import { IN_SANDBOX } from "./definition.ts";
import { hashOf } from "./hash.ts";
import { leftBehind } from "./status.ts";
import { Store } from "./store.ts";
import type { NoRoom, Run } from "./store.ts";
import { isRisky, waves } from "./system.ts";
import { AgentError, AskPerson, Fault, NeedsRepair, NotYet, STOPPED } from "./types.ts";
import type { Agent, Artifact, Body, Check, Decision, Definition, Effector, GateRef, GateResult, Json, Phase, Product, SourceCheck, Stage } from "./types.ts";

export interface Services {
  store: Store; agent: Agent; effector: Effector; checks: Record<string, Check>; sourceCheck: SourceCheck;
  today: () => string;
  /** How long to wait before looking again at something outside. Grows from 15 seconds to 2 minutes. */
  pauseMs?: (n: number) => number;
  /** How long something of the factory may be broken before a person is asked. Ten minutes. */
  faultMs?: number;
  /** Test hook: called at every point where a crash would be hardest to recover from. */
  crash?: (point: string) => void;
}
/** Change this when the workflow code changes shape, so old runs are not replayed on new steps. */
export const ENGINE_VERSION = "engine-3";

/** Named after the version, so unfinished work of an older engine does not take a place here. */
const QUEUE = `work-${ENGINE_VERSION}`;

/** DBOS gives up on a workflow after 100 restarts by default. A run may wait for a person through many more. */
const NEVER_GIVE_UP = { maxRecoveryAttempts: 1_000_000 };

let services: Services;
/** How often the engine looks for new work and for results. */
let tick = 250;
const crash = (point: string) => services.crash?.(point);
/** Every step may run more than once, so each one first looks at what the log already holds. The retries ride out a short database outage. */
const step = <T>(name: string, fn: () => Promise<T>): Promise<T> => DBOS.runStep(fn, { name, retriesAllowed: true, maxAttempts: 8, intervalSeconds: 0.5, maxIntervalSeconds: 30 });

interface Ctx { run: Run; d: Definition; product: Product; }
type Outcome = { kind: "done"; artifact: Artifact } | { kind: "stopped" } | { kind: "back"; feedback: string; components: string[] };
/** Where a piece of work happens. The key is the same on every replay, so facts are never doubled. */
interface Place { key: string; phase: Phase | null; component: string | null; earlier: Record<string, Artifact>; set: Artifact | null; /** What each component built in this phase. */ built: Record<string, Artifact>; previous: Artifact | null; }
/**
 * Hidden tests stop here: agents and ordinary checks get the open part of the requirements only.
 * So does the chosen problem, which holds words of strangers. Only whoever writes the requirements reads it, and a person approves those.
 */
const open = (earlier: Record<string, Artifact>, output = ""): Record<string, Artifact> => Object.fromEntries(Object.entries(earlier).filter(([, a]) => a.type !== CHOSEN || output === "requirements").map(([name, a]) => [name, a.type === "requirements" ? { ...a, body: openPart(a.body) as Body } : a]));
/** The type of the one problem that a person chose out of an artifact of the type "problems". */
const CHOSEN = "problem";
/** What was asked for. After research that is the chosen problem, and then the approved requirements, but no longer the question that started the research. */
function asked(ctx: Ctx, earlier: Record<string, Artifact>): Body {
  const f = ctx.d.features[ctx.run.feature] ?? {};
  if (!Object.values(earlier).some((a) => a.type === CHOSEN)) return f;
  const title = earlier.requirements?.body.title;
  return { id: f.id ?? "", product: f.product ?? "", ...(title ? { title } : {}) };
}
/** What people say about hidden tests must not become knowledge, because every agent reads knowledge. Neither must words from outside, which research brings in. */
const secret = (ctx: Ctx, key: string) => ["requirements", "problems"].includes(ctx.d.stages[key.split(/[@#/]/)[0]!]?.output ?? "");
interface Rounds { used: number; last: string; }
/** One version after a person accepted failures of it: what the checks said so far, and the failures that count no more. */
interface Held { artifact: Artifact; results: GateResult[]; accepted: string[]; }

async function loadCtx(runId: string): Promise<Ctx> {
  return step("load", async () => {
    const run = (await services.store.run(runId))!;
    const d = await services.store.definition(run.definition);
    return { run, d, product: d.products[run.product]! };
  });
}

/** Waits for a person. A decision about any other version of the work is refused and recorded. */
async function person(ctx: Ctx, key: string, why: string, reason: string, artifact: string, allowed: string[], watch?: () => Promise<string | null>, choices?: string[]): Promise<Decision> {
  const { store } = services, run = ctx.run.id, workflow = DBOS.workflowID!;
  await step("wait", () => store.append(run, `${key}:waiting`, "waiting", { topic: key, workflow, why, reason, artifact, allowed, ...(choices ? { choices } : {}) }));
  for (let n = 1; ; n++) {
    crash(`waiting ${key} ${n}`);
    const d = await DBOS.recv<Decision>(key, { timeoutSeconds: watch ? pauseMs(n) / 1000 : 86_400 });
    if (d === null && watch) {
      const news = await watch();
      if (news === null) continue;
      await step("withdraw", () => store.append(run, `${key}:withdrawn`, "withdrawn", { topic: key, reason: news }));
      return { id: "", decision: "withdrawn", artifact, by: "", note: news };
    }
    if (d === null) { await step("remind", () => store.append(run, `${key}:reminder:${n}`, "reminder", { topic: key, why })); continue; }
    const refused = !allowed.includes(d.decision) ? `"${d.decision}" is not possible here` : d.artifact !== artifact ? "it was made about a different version" : !d.by ? "it does not say who decided" : d.decision === "pick" && !choices?.includes(d.choice ?? "") ? "it does not say which one" : null;
    if (refused) { await step("refuse", () => store.append(run, `${key}:refused:${d.id}`, "decision.refused", { topic: key, id: d.id, by: d.by, reason: refused })); continue; }
    await step("decide", async () => {
      await store.append(run, `${key}:decided`, "decision.made", { topic: key, decision: d.decision, by: d.by, note: d.note, artifact, ...(d.decision === "pick" ? { choice: d.choice! } : {}) });
      crash(`decided ${key}`);
      if (d.decision === "changes" && d.note.trim() && !secret(ctx, key)) await propose(ctx, key, null, d.note);
    });
    return d;
  }
}
/** Between two looks at the outside world the workflow sleeps, so an engine that restarts goes on waiting. */
const pauseMs = (n: number) => (services.pauseMs ?? ((k) => Math.min(15_000 * 1.25 ** k, 120_000)))(n);
const pause = (n: number) => DBOS.sleep(pauseMs(n));
const propose = (ctx: Ctx, key: string, component: string | null, text: string) =>
  services.store.proposeLesson(hashOf([ctx.run.product, component, text]).slice(0, 12), ctx.run.product, component, text, { run: ctx.run.id, at: key });

/** Most of what breaks in the factory works again soon. It gets this many tries, and "faultMs" of time. */
const FAULT_TRIES = 3;
/** Is this the last try? "was" counts the ones before. */
const lastTry = (was: { n: number; seconds: number }) => was.n + 1 >= FAULT_TRIES && was.seconds * 1000 >= (services.faultMs ?? 600_000);
/** What a person reads. The change is not to blame, so nobody is asked to repair it. */
const faultText = (why: string, lost = 0) => `This is a fault of the factory and not of the change, so no repair round was used. ${why}${lost >= 3 ? `${/[.!?]$/.test(why) ? "" : "."} ${lost} sandboxes were lost here. The change may also use too much memory.` : ""}`;
/** An attempt that was paid for and brought nothing, through no fault of its own. */
interface Broke { fault: string; /** Another try cannot help. */ person: boolean; lost: boolean; }

/** "faults" counts the questions about a broken factory that a person has answered here. Each answer gives new tries. */
async function agentStep(ctx: Ctx, stage: Stage, place: Place, key: string, feedback: string | null, faults = 0): Promise<{ artifact: Artifact } | { error: string } | Broke | { wait: true } | { ask: string } | { stopped: true }> {
  const { store, agent } = services, run = ctx.run.id, stopped = () => store.stopAsked(run);
  return step(`agent ${stage.id}`, async () => {
    const before = await store.event(run, `${key}:agent`);
    const read = (d: Body) => (d.stopped ? { stopped: true as const } : d.fault ? { fault: d.error as string, person: d.person === true, lost: d.lost === true } : d.error ? { error: d.error as string } : { artifact: d.artifact as unknown as Artifact });
    if (before) return read(before);
    // What has begun is given to the runner once more, which ends it and counts what it cost.
    if (await stopped() && !(await store.event(run, `${key}:started`))) return { stopped: true };
    const components = place.component ? [place.component] : place.phase ? place.phase.changes.map((c) => c.component) : Object.keys(ctx.product.components);
    const context = await buildContext(ctx.d, ctx.product, { stage: stage.id, component: place.component, components }, services.today(), services.sourceCheck);
    await store.append(run, `${key}:started`, "agent.started", { stage: stage.id, component: place.component, knowledge: { hash: context.hash, used: context.notes.map((n) => n.id), left_out: context.left_out } });
    crash(`agent before ${key}`);
    const at = `${key}:fault:${faults}:`, was = await store.faults(run, at);
    let data: Body;
    try {
      const r = await agent.work({ run, key: `${run}/${key}`, stage: stage.id, output: stage.output, role: stage.role!, settings: ctx.d.roles[stage.role!]!, allow_hosts: ctx.d.allow_hosts, product: ctx.product, component: place.component, phase: place.phase, feature: asked(ctx, place.earlier), earlier: open(place.earlier, stage.output), previous: place.previous, feedback, context, stopped });
      const type = stage.output;
      if (stage.per === "component" && typeof r.body.version !== "string") throw new AgentError("the agent did not return a version", r.cost_usd, r.evidence);
      data = { stage: stage.id, component: place.component, cost_usd: r.cost_usd, evidence: r.evidence ?? [], artifact: { type, hash: hashOf({ type, body: r.body }), body: r.body } };
    } catch (e) {
      // Nothing was paid for yet: the code could not even be fetched. Failing here would only cost repair rounds.
      if (e instanceof NotYet) { if (await stopped()) return { stopped: true }; await store.append(run, `${key}:waits:${hashOf(e.message).slice(0, 8)}`, "agent.waiting", { stage: stage.id, component: place.component, detail: e.message }); return { wait: true }; }
      const error = (e as Error).message;
      // The sandbox, the key and the budget have the name of this attempt, so the same attempt finds them again.
      if (!(e instanceof AgentError) && !(e instanceof AskPerson)) {
        const lost = e instanceof Fault && e.lost;
        await store.append(run, `${at}${was.n + 1}`, "agent.waiting", { stage: stage.id, component: place.component, detail: error, fault: true, ...(lost ? { lost } : {}) });
        if (!lastTry(was)) return { wait: true };
        if (!(await stopped())) return { ask: faultText(error, was.lost + Number(lost)) };
        data = { stage: stage.id, component: place.component, cost_usd: 0, evidence: [], error: `${STOPPED}. What was open could not be closed or counted: ${error}`, stopped: true };
      } else {
      const blame = e instanceof AgentError ? e.fault : "person";
      data = { stage: stage.id, component: place.component, ...(e instanceof AgentError ? { cost_usd: e.cost_usd, evidence: e.evidence } : { cost_usd: 0, evidence: [] }), error, ...(blame === "stopped" ? { stopped: true } : blame ? { fault: true } : {}), ...(blame === "person" ? { person: true } : {}), ...(blame === "lost" ? { lost: true } : {}) };
      }
    }
    crash(`agent after ${key}`);
    await store.append(run, `${key}:agent`, "agent.finished", data);
    crash(`agent recorded ${key}`);
    return read(data);
  });
}

const blocks = (g: GateResult) => (g.outcome === "fail" || g.outcome === "error") && (g.level === "block" || g.level === "overridable");
/** A check that did not look because other checks had failed. It still owes an answer. */
const putOff = (g: GateResult) => g.outcome === "skipped" && !!g.skipped_for?.length;
const extras = (ctx: Ctx, stage: Stage, g: GateRef, place: Place, results: GateResult[], accepted: string[] = []) => ({
  author: stage.role ? { id: stage.role, settings: ctx.d.roles[stage.role]! } : null,
  reviewer: g.role ? { id: g.role, settings: ctx.d.roles[g.role]! } : null, failed: results.filter(blocks).map((r) => r.id).filter((id) => !accepted.includes(id)),
  task: place.phase?.changes.find((c) => c.component === place.component)?.task ?? "",
  requirements: g.check === "hidden-tests" ? place.earlier.requirements ?? null : null,
});

/** Runs every gate that has no result yet. After an acceptance, those are the ones that were put off. Null means that one of them has to wait. Between two checks it looks whether a person stopped the run. */
async function gatesOnce(ctx: Ctx, stage: Stage, place: Place, key: string, artifact: Artifact, held: Held | null = null): Promise<GateResult[] | null | "stopped"> {
  const { store, checks } = services, run = ctx.run.id, stopped = () => store.stopAsked(run);
  const own = stage.output === "plan" ? PLAN_CHECKS : stage.output === "requirements" ? REQUIREMENT_CHECKS : stage.output === "problems" ? PROBLEM_CHECKS : {}, builtIn: GateRef[] = Object.keys(own).map((id) => ({ id, check: id, run: null, level: "block", wait_minutes: 0, watch: false }));
  return step(`gates ${stage.id}`, async (): Promise<GateResult[] | null | "stopped"> => {
    const before = await store.event(run, `${key}:gates`);
    if (before) return before.stopped ? "stopped" : before.results as unknown as GateResult[];
    const results: GateResult[] = [], ran: string[] = [];
    let stop = false;
    for (const g of [...builtIn, ...stage.gates]) {
      const had = held?.results.find((r) => r.id === g.id && !putOff(r));
      if (had) { results.push(had); continue; }
      const kept = await store.event(run, `${key}:result:${g.id}`);
      if (kept) { ran.push(g.id); results.push(kept as unknown as GateResult); continue; }
      stop = await stopped();
      // Only these can have left something open, when the engine was killed in them. They close it, and begin nothing.
      if (stop && !IN_SANDBOX.includes(g.check)) break;
      let check: Check | undefined = own[g.check] ?? checks[g.check]; const more = extras(ctx, stage, g, place, results, held?.accepted);
      let r: GateResult = { id: g.id, level: g.level, outcome: "error", detail: `no check named "${g.check}"`, components: [], evidence: [] };
      const at = `${key}:fault:${g.id}:`, was = await store.faults(run, at), last = lastTry(was);
      // One retry when the work breaks the check. After that it counts as not passed.
      for (let n = 0; check && n < 2 && r.outcome === "error"; n++) {
        try { const o = await check({ artifact, stage, product: ctx.product, feature: asked(ctx, place.earlier), earlier: open(place.earlier), component: place.component, key: `${run}/${key}/${g.id}`, run: g.run, allow_hosts: ctx.d.allow_hosts, built: place.built, ...more, ...(last ? { last } : {}), ...(g.role ? { accepted_at: await store.overrides(run) } : {}), stopped }); r = { ...r, level: o.skipped ? "record" : o.warn && (r.level === "block" || r.level === "overridable") ? "warn" : r.level, outcome: o.skipped ? "skipped" : o.pass ? "pass" : "fail", detail: o.detail ?? "", components: o.components ?? [], evidence: o.evidence ?? [], ...(o.handled ? { handled: o.handled } : {}), ...(o.remarks?.length ? { remarks: o.remarks } : {}), ...(o.cost_usd ? { cost_usd: o.cost_usd } : {}), ...(o.skipped && !o.pass && more.failed.length ? { skipped_for: more.failed } : {}) }; }
        catch (e) {
          const text = (e as Error).message;
          if (e instanceof AgentError && e.fault === "stopped") { stop = true; check = undefined; break; }
          if (e instanceof NotYet) {
            await store.append(run, `${key}:waits:${g.id}`, "gate.waiting", { stage: stage.id, component: place.component, gate: g.id, detail: text });
            // The reason can change, for example from "GitHub is thinking" to "CI is working".
            await store.append(run, `${key}:waits:${g.id}:${hashOf(text).slice(0, 8)}`, "gate.waiting", { stage: stage.id, component: place.component, gate: g.id, detail: text });
            if ((await store.age(run, `${key}:waits:${g.id}`)) < (g.wait_minutes ?? 120) * 60) return null;
            r = { ...r, detail: `no result after ${g.wait_minutes ?? 120} minutes: ${text}`, ask: true, ...(stage.role ? { fault: true } : {}) }; break;
          }
          // Where an agent did the work, it would get this as something to repair.
          if (e instanceof AskPerson) { r = { ...r, detail: text, ask: true, ...(stage.role ? { fault: true } : {}) }; break; }
          // The engine's own checks only read, so what breaks them is the work.
          if (e instanceof AgentError || own[g.check]) { r = { ...r, detail: `the check broke: ${text}` }; continue; }
          const lost = e instanceof Fault && e.lost;
          await store.append(run, `${at}${was.n + 1}`, "gate.waiting", { stage: stage.id, component: place.component, gate: g.id, detail: text, fault: true, ...(lost ? { lost } : {}) });
          // After a real failure the work goes back anyway, and every check runs again on what comes then.
          if (!last && !more.failed.length) return null;
          r = { ...r, detail: `could not check: ${text}`, fault: true, ...(lost || was.lost ? { lost: was.lost + Number(lost) } : {}) }; break;
        }
      }
      if (stop && !check) break;
      ran.push(g.id);
      await store.append(run, `${key}:result:${g.id}`, "gate.result", r);
      results.push(r);
      if (stop) break;
    }
    crash(`gates after ${key}`);
    if (!stop) for (const r of results) if (ran.includes(r.id) && r.outcome !== "pass" && r.outcome !== "skipped") await store.append(run, `${key}:gate:${r.id}`, "gate.failed", { stage: stage.id, component: place.component, gate: r.id, level: r.level, outcome: r.outcome, detail: r.detail });
    await store.append(run, `${key}:gates`, "gates.finished", { stage: stage.id, component: place.component, artifact: artifact.hash, results: results as unknown as Json, ...(held ? { accepted: held.accepted, ran } : {}), ...(stop ? { stopped: true } : {}) });
    return stop ? "stopped" : results;
  });
}

interface WorkInput { run: string; stage: string; key: string; place: Place; feedback: string | null; /** What the gates look at. Null for the work of an agent. */ artifact: Artifact | null; /** Set after a person accepted failures of this version. */ held?: Held; id: string; faults?: number; }
/** "ask": something of the factory stays broken, and nothing was paid for. */
type Work<T> = { stopped: true } | { result: T } | { no: NoRoom } | { wait: true } | { ask: string };
/** The most that this work can cost: an agent's budget, or the budgets of the reviewers that have not answered yet. */
async function price(ctx: Ctx, stage: Stage, i: WorkInput): Promise<number> {
  if (!i.artifact) return ctx.d.roles[stage.role!]!.budget_usd;
  let sum = 0;
  for (const g of stage.gates) if (g.role && !i.held?.results.some((r) => r.id === g.id && !putOff(r)) && !(await services.store.event(i.run, `${i.key}:result:${g.id}`))) sum += ctx.d.roles[g.role]!.budget_usd;
  return sum;
}
/**
 * One piece of work in the queue: an attempt of an agent, or one round of checks. It holds one sandbox at a time.
 * It never waits for a person or for the outside world in here, because that would keep a place from others.
 */
async function workFn(i: WorkInput): Promise<Work<Artifact | string | Broke | GateResult[]>> {
  const ctx = await loadCtx(i.run), { store } = services, stage = ctx.d.stages[i.stage]!, topic = `${i.key}:${i.artifact ? "gates" : "agent"}`;
  const no = await step("reserve", async (): Promise<NoRoom | null | { stopped: true }> => {
    if (await store.stopAsked(i.run)) { await store.release(i.id); return { stopped: true }; }
    const no = await store.reserve(i.id, i.run, ctx.run.product, await price(ctx, stage, i), ENGINE_VERSION);
    if (no) await store.append(i.run, `${topic}:money:${hashOf(no.text).slice(0, 8)}`, "work.unpaid", { stage: stage.id, component: i.place.component, topic, ask: no.ask, detail: no.text });
    return no;
  });
  if (no && "stopped" in no) return tidy(ctx, stage, i);
  if (no) return { no };
  crash(`work reserved ${topic}`);
  try {
    await step("begin", () => store.append(i.run, `${topic}:begun`, "work.started", { stage: stage.id, component: i.place.component, topic }));
    if (i.artifact) { const r = await gatesOnce(ctx, stage, i.place, i.key, i.artifact, i.held); return r === "stopped" ? { stopped: true } : r ? { result: r } : { wait: true }; }
    const r = await agentStep(ctx, stage, i.place, i.key, i.feedback, i.faults);
    return "wait" in r || "ask" in r || "stopped" in r ? r : { result: "artifact" in r ? r.artifact : "error" in r ? r.error : r };
  } finally {
    // The cost is in the log by now, so for a moment it counts twice and never not at all.
    await step("release", () => store.release(i.id));
    crash(`work released ${topic}`);
  }
}
/** Ends what an earlier try of this work left open, such as a sandbox or a key. Nothing new begins, because a person stopped the run. */
async function tidy(ctx: Ctx, stage: Stage, i: WorkInput): Promise<{ stopped: true }> {
  for (let n = 0; ; n++) {
    const r = i.artifact ? await gatesOnce(ctx, stage, i.place, i.key, i.artifact, i.held) : await agentStep(ctx, stage, i.place, i.key, i.feedback, i.faults);
    if (r && !(typeof r === "object" && "wait" in r)) return { stopped: true };
    await pause(n);
  }
}
const workWorkflow = DBOS.registerWorkflow(workFn, { name: "work", ...NEVER_GIVE_UP });

/** Puts work in the queue and waits for its result. Null means that a person stopped the run. */
async function queued<T extends Artifact | string | Broke | GateResult[]>(ctx: Ctx, stage: Stage, place: Place, key: string, feedback: string | null, artifact: Artifact | null, held: Held | null = null): Promise<T | null> {
  const { store } = services, run = ctx.run.id, product = ctx.run.product, topic = `${key}:${artifact ? "gates" : "agent"}`;
  if (await step("queue", async () => { if (await store.stopAsked(run)) return true; await store.append(run, `${topic}:queued`, "work.queued", { stage: stage.id, component: place.component, topic }); })) return null;
  crash(`work queued ${topic}`);
  for (let n = 0, asked = 0, faults = 0; ; n++) {
    const id = `${run}/${topic}/${n}`, input: WorkInput = { run, stage: stage.id, key, place, feedback, artifact, ...(held ? { held } : {}), id, ...(faults ? { faults } : {}) };
    const work = await DBOS.startWorkflow(workWorkflow, { workflowID: id, queueName: QUEUE, enqueueOptions: { queuePartitionKey: product } })(input);
    let r: Work<T>;
    try { r = await work.getResult({ pollingIntervalMs: tick }) as Work<T>; }
    catch (e) {
      // It was cancelled while it waited for a place. This error has another class after a restart, so only the log says why.
      if (!(await step("halted", () => store.stopAsked(run)))) throw e;
      await tidy(ctx, stage, input); return null;
    }
    if ("stopped" in r) return null;
    if ("result" in r) return r.result;
    if ("no" in r && r.no.ask) {
      const need = await step("price", () => price(ctx, stage, input));
      const again = () => step("room", async () => ((await store.noRoom(product, need))?.ask ? null : "There is room in the monthly limit again"));
      const d = await person(ctx, `${key}/month/${artifact ? "gates" : "agent"}/${++asked}`, "month", r.no.text, "", ["retry", "stop"], again);
      if (d.decision === "stop") return null;
      continue;
    }
    if ("ask" in r) {
      const d = await person(ctx, `${key}/fault/${++faults}`, "fault", r.ask, "", ["retry", "stop"]);
      // The work may have begun, and then its sandbox, its key and its cost are still open.
      if (d.decision === "stop") { await step("stop", () => store.askStop(run, d.by)); await tidy(ctx, stage, input); return null; }
      continue;
    }
    await pause(n);
  }
}
async function gateStep(ctx: Ctx, stage: Stage, place: Place, key: string, artifact: Artifact, held: Held | null): Promise<GateResult[] | null> {
  if (stage.gates.some((g) => IN_SANDBOX.includes(g.check))) return queued<GateResult[]>(ctx, stage, place, key, null, artifact, held);
  // Asking GitHub needs no sandbox, and can take hours.
  for (let look = 0; ; look++) { const r = await gatesOnce(ctx, stage, place, key, artifact, held); if (r) return r === "stopped" ? null : r; await pause(look); }
}

/** While a person decides, the world goes on: a reviewer comments, a test breaks. Returns what went wrong, or null. */
async function watchStep(ctx: Ctx, stage: Stage, place: Place, artifact: Artifact): Promise<{ feedback: string; components: string[] } | null> {
  const { store, checks } = services, run = ctx.run.id, key = `${place.key}:watch`;
  return step(`watch ${stage.id}`, async () => {
    const before = await store.event(run, key);
    if (before) return { feedback: before.detail as string, components: before.components as string[] };
    for (const g of stage.gates.filter((x) => x.watch && checks[x.check])) {
      // Not ready, or broken for a moment: the same check runs once more before anything is applied.
      const o = await checks[g.check]!({ artifact, stage, product: ctx.product, feature: asked(ctx, place.earlier), earlier: open(place.earlier), component: place.component, key: `${run}/${key}/${g.id}`, run: g.run, allow_hosts: ctx.d.allow_hosts, built: place.built, ...extras(ctx, stage, g, place, []) }).catch(() => null);
      if (!o || o.pass) continue;
      const found = { feedback: `${g.id}: ${o.detail ?? "failed"}`, components: o.components ?? [] };
      await store.append(run, key, "watch.failed", { stage: stage.id, gate: g.id, detail: found.feedback, components: found.components, handled: o.handled ?? [] });
      return found;
    }
    return null;
  });
}

/** Agent, then gates, with a limited number of repairs. After that a person takes over. */
async function produce(ctx: Ctx, stage: Stage, place: Place, feedback: string | null, rounds: Rounds): Promise<Outcome> {
  const { store } = services, run = ctx.run.id;
  let held = null as Held | null, broken = 0, lost = 0;
  for (let attempt = 1; ; attempt++) {
    const key = `${place.key}/${attempt}`;
    let artifact: Artifact | null = held?.artifact ?? place.set, bad: GateResult[], results: GateResult[] = [];
    const accepted: string[] = held?.accepted ?? [];
    // After an acceptance the same version goes on. The agent has nothing to do.
    if (stage.role && !held) {
      const over = await step("budget", async () => { const s = await store.spent(run); return s.usd >= ctx.d.limits.max_cost_usd * s.allowances ? s.usd : null; });
      if (over !== null) {
        const d = await person(ctx, `${key}/budget`, "budget", `This run has cost $${over.toFixed(2)}, its limit is $${ctx.d.limits.max_cost_usd}.`, "", ["continue", "stop"]);
        if (d.decision === "stop") return { kind: "stopped" };
      }
      const r = await queued<Artifact | string | Broke>(ctx, stage, place, key, feedback, null);
      if (r === null) return { kind: "stopped" };
      // The next attempt gets the same notes and the same version, and no repair round is used.
      if (typeof r === "object" && "fault" in r) {
        if (r.lost) lost++;
        if (++broken < 2 && !r.person) continue;
        const d = await person(ctx, `${key}/fault`, "fault", faultText(r.fault, lost), "", ["retry", "stop"]);
        if (d.decision === "stop") return { kind: "stopped" };
        broken = 0; continue;
      }
      broken = 0;
      artifact = typeof r === "string" ? null : r;
      if (artifact) place.previous = artifact;
      bad = typeof r === "string" ? [{ id: "agent", level: "block", outcome: "error", detail: r, components: [], evidence: [] }] : [];
    } else bad = [];
    if (artifact) {
      const r = await gateStep(ctx, stage, place, key, artifact, held);
      if (!r) return { kind: "stopped" };
      results = r; bad = r.filter((g) => blocks(g) && !accepted.includes(g.id));
    }
    // A stage without an agent may look at the same version again. What a person accepted there stays accepted.
    held = !stage.role && artifact && accepted.length ? { artifact, results: results.filter((g) => !bad.includes(g)), accepted } : null;
    if (artifact && bad.length === 0) return { kind: "done", artifact };

    // What could not be checked is no news for the agent. Alone, it goes to a person, and the same version is checked again.
    const all = bad, broke = bad.filter((g) => g.fault), can = artifact && all.every((g) => g.level === "overridable") ? ["override"] : [];
    bad = bad.filter((g) => !g.fault);
    if (!bad.length) {
      const d = await person(ctx, `${key}/blocked`, "fault", faultText(broke.map((g) => `${g.id}: ${g.detail}`).join("\n"), Math.max(...broke.map((g) => g.lost ?? 0))), artifact!.hash, ["retry", ...can, "stop"]);
      if (d.decision === "stop") return { kind: "stopped" };
      if (d.decision === "override" && !results.some(putOff)) return { kind: "done", artifact: artifact! };
      held = d.decision === "override" ? { artifact: artifact!, results, accepted: [...accepted, ...broke.map((g) => g.id)] } : { artifact: artifact!, results: results.filter((g) => !broke.includes(g)), accepted };
      continue;
    }
    const problem = bad.map((g) => `${g.id}: ${g.detail || g.outcome}`).join("\n"), components = [...new Set(bad.flatMap((g) => g.components))];
    await step("learn", async () => {
      if (!secret(ctx, key)) for (const g of bad) if ((await store.runsWithFailure(ctx.run.product, place.component, g.id)).length > 1) await propose(ctx, key, place.component, `"${g.id}" keeps failing${place.component ? ` in ${place.component}` : ""}: ${g.detail}`);
    });
    // The same failure twice running means another try is unlikely to help.
    const stuck = rounds.last === problem;
    rounds.last = problem;
    const ask = !stage.role && bad.some((g) => g.ask);
    if (rounds.used < ctx.d.limits.repair_rounds && !stuck && !ask) { rounds.used++; if (stage.repairs) return { kind: "back", feedback: problem, components }; feedback = problem; continue; }
    const allowed = ["retry", ...can, "stop"], unsure = broke.length ? `\nAlso, through a fault of the factory: ${broke.map((g) => `${g.id}: ${g.detail}`).join("\n")}` : "";
    const d = await person(ctx, `${key}/blocked`, "blocked", (ask ? problem : stuck ? `The same failure happened twice. ${problem}` : `Still failing after ${rounds.used} repairs. ${problem}`) + unsure, artifact?.hash ?? "", allowed);
    if (d.decision === "stop") return { kind: "stopped" };
    if (d.decision === "override" && !results.some(putOff)) return { kind: "done", artifact: artifact! };
    rounds.used = 0; rounds.last = "";
    // The checks that were put off because of these failures run now. Their results decide, as always.
    if (d.decision === "override") { held = { artifact: artifact!, results, accepted: [...accepted, ...all.map((g) => g.id)] }; continue; }
    const next = d.note.trim() ? `${problem}\nFrom ${d.by}: ${d.note}` : problem;
    // The cause may be repaired outside, so look at the same version again. An answer with words, or a comment
    // that somebody made on the change, is work for the agent.
    if (ask || (!stage.role && !d.note.trim() && !bad.some((g) => g.handled?.length))) continue;
    if (stage.repairs) return { kind: "back", feedback: next, components };
    feedback = next;
  }
}

/** Applies one approved version. Looks first, so work that landed before a crash is not repeated. */
async function effect(ctx: Ctx, place: Place, name: string, artifact: Artifact, component: string | null): Promise<true | false | { repair: string; component: string | null }> {
  const { store, effector } = services, run = ctx.run.id;
  const id = `${run}/${place.phase ? `${place.key.split("#")[0]}/` : ""}${name}/${component ?? "all"}/${artifact.hash.slice(0, 12)}`;
  for (let round = 1, look = 0; ; ) {
    const error = await step(`effect ${name}`, async (): Promise<string | null | { wait: string } | { repair: string } | { stopped: true }> => {
      if (await store.event(run, `${id}:applied`)) return null;
      await store.append(run, `${id}:started`, "effect.started", { effect: name, component, artifact: artifact.hash });
      let message = "", stop = false;
      for (let n = 0; n < 3; n++) {
        try {
          crash(`effect before ${id}`);
          const input = { artifact, component, product: ctx.product, run, change: component === null ? null : place.component ? artifact : place.built[component] ?? null };
          const found = await effector.lookup(id);
          stop = !found && await store.stopAsked(run);
          // It may have landed just before the engine was killed. Then the log must say so, because stopping does not undo it.
          const result = found ?? (stop ? await effector.landed?.(id, name, input) ?? null : await effector.apply(id, name, input));
          if (!result) return { stopped: true };
          crash(`effect after ${id}`);
          await store.append(run, `${id}:applied`, "effect.applied", { effect: name, component, artifact: artifact.hash, result });
          crash(`effect recorded ${id}`);
          return null;
        } catch (e) {
          message = (e as Error).message;
          if (e instanceof NotYet) { await store.append(run, `${id}:waits:${hashOf(message).slice(0, 8)}`, "effect.waiting", { effect: name, component, detail: message }); return { wait: message }; }
          if (e instanceof NeedsRepair) { await store.append(run, `${id}:outdated`, "effect.outdated", { effect: name, component, detail: message, handled: e.handled }); return { repair: message }; }
          if (e instanceof AskPerson) break;
        }
      }
      await store.append(run, `${id}:failed:${round}`, "effect.failed", { effect: name, component, detail: stop ? `a person stopped the run, and it could not be checked whether this was done before: ${message}` : message, ...(stop ? { stopped: true } : {}) });
      return stop ? { stopped: true } : message;
    });
    if (error === null) return true;
    if (typeof error === "object") { if ("stopped" in error) return false; if ("repair" in error) return { repair: error.repair, component }; await pause(look++); continue; }
    const d = await person(ctx, `${id}/${round}`, "effect failed", `${name}${component ? ` for ${component}` : ""}: ${error}`, artifact.hash, ["retry", "stop"]);
    if (d.decision === "stop") return false;
    round++;
  }
}

async function effects(ctx: Ctx, stage: Stage, place: Place, artifact: Artifact): Promise<true | false | { repair: string; component: string | null }> {
  for (const name of stage.effects) {
    const targets = place.phase && !place.component ? waves(ctx.product, place.phase.changes.map((c) => c.component)).flat() : [place.component];
    for (const component of targets) { const r = await effect(ctx, place, name, artifact, component); if (r !== true) return r; }
  }
  return true;
}

interface ComponentInput { run: string; stage: string; key: string; phase: Phase; component: string; earlier: Record<string, Artifact>; feedback: string | null; previous: Artifact | null; }
/** One component's work is its own workflow, so components in a wave really do run side by side. */
async function componentFn(input: ComponentInput): Promise<Artifact | null> {
  const ctx = await loadCtx(input.run), stage = ctx.d.stages[input.stage]!;
  const place: Place = { key: input.key, phase: input.phase, component: input.component, earlier: input.earlier, set: null, built: {}, previous: input.previous };
  const r = await produce(ctx, stage, place, input.feedback, { used: 0, last: "" });
  if (r.kind !== "done" || (await effects(ctx, stage, place, r.artifact)) !== true) return null;
  return r.artifact;
}
const componentWorkflow = DBOS.registerWorkflow(componentFn, { name: "component", ...NEVER_GIVE_UP });

async function runPart(ctx: Ctx, stages: Stage[], phase: Phase | null, tag: string, earlier: Record<string, Artifact>): Promise<boolean> {
  const built: Record<string, Artifact> = {}, made: Record<string, Artifact> = {}, visits: Record<string, number> = {}, rounds: Record<string, Rounds> = {}, sent: Record<string, { feedback: string; components: string[] }> = {};
  for (let i = 0; i < stages.length; ) {
    const stage = stages[i]!, visit = (visits[stage.id] = (visits[stage.id] ?? 0) + 1), key = `${stage.id}${tag}#${visit}`;
    const back = sent[stage.id]; delete sent[stage.id];
    if (stage.per === "component") {
      const all = phase!.changes.map((c) => c.component), todo = back?.components.length ? all.filter((c) => back.components.includes(c)) : all;
      for (const wave of waves(ctx.product, todo)) {
        const handles = [];
        for (const component of wave) handles.push(await DBOS.startWorkflow(componentWorkflow, { workflowID: `${ctx.run.id}/${key}/${component}` })({ run: ctx.run.id, stage: stage.id, key: `${key}/${component}`, phase: phase!, component, earlier, feedback: back?.feedback ?? null, previous: back ? built[component] ?? null : null }));
        let stopped = false;
        for (const [n, h] of handles.entries()) { const a = await h.getResult(); if (a) built[wave[n]!] = a; else stopped = true; }
        if (stopped) return false;
      }
      i++;
      continue;
    }
    let set: Artifact | null = null;
    if (!stage.role) {
      if (!phase) throw new Error(`stage "${stage.id}" has no role and nothing to work on`);
      const versions: Body = {};
      for (const c of phase.changes) versions[c.component] = built[c.component]!.body.version!;
      const body: Body = { phase: phase.name, versions };
      set = { type: stage.output, body, hash: hashOf({ type: "change_set", body }) };
    }
    const place: Place = { key, phase, component: null, earlier, set, built, previous: back ? made[stage.id] ?? null : null };
    let r = await produce(ctx, stage, place, back?.feedback ?? null, (rounds[stage.id] ??= { used: 0, last: "" }));
    if (r.kind === "done") {
      if (stage.role) made[stage.id] = r.artifact;
      let chosen: Artifact | null = null;
      const risky = stage.output === "plan" ? isRisky(readPlan(ctx.product, r.artifact).phases) : earlier.plan ? isRisky(readPlan(ctx.product, earlier.plan).phases) : true;
      if (stage.approval === "always" || (stage.approval === "risky" && risky)) {
        const done = r.artifact; let news: { feedback: string; components: string[] } | null = null;
        const watched = stage.gates.some((g) => g.watch) ? async () => (news = await watchStep(ctx, stage, place, done))?.feedback ?? null : undefined;
        const choices = stage.output === "problems" ? (done.body.problems as { id: string }[]).map((p) => p.id) : undefined;
        const d = await person(ctx, `${key}/approval`, "approval", choices ? "Choose the problem to solve." : `Approve ${stage.output}${phase ? ` for "${phase.name}"` : ""}.`, r.artifact.hash, [choices ? "pick" : "approve", "changes", "stop"], watched, choices);
        if (d.decision === "pick") { const body = chosenProblem(done.body, d.choice!) as Body; chosen = { type: CHOSEN, body, hash: hashOf({ type: CHOSEN, body }) }; }
        if (d.decision === "withdrawn") {
          const target = stage.repairs ?? stage.id;
          sent[target] = news!;
          rounds[stage.id] = { used: 0, last: "" };
          i = stages.findIndex((s) => s.id === target);
          continue;
        }
        if (d.decision === "stop") return false;
        if (d.decision === "changes") {
          const target = stage.repairs ?? stage.id;
          sent[target] = { feedback: `From ${d.by}: ${d.note}`, components: [] };
          rounds[stage.id] = { used: 0, last: "" };
          i = stages.findIndex((s) => s.id === target);
          continue;
        }
      }
      const applied = await effects(ctx, stage, place, r.artifact);
      if (applied === false) return false;
      if (applied !== true) {
        const target = stage.repairs;
        if (!target) throw new Error(`${applied.repair}. Stage "${stage.id}" needs "repairs" to send it back`);
        sent[target] = { feedback: applied.repair, components: applied.component ? [applied.component] : [] };
        i = stages.findIndex((s) => s.id === target);
        continue;
      }
      earlier[stage.output] = chosen ?? r.artifact;
      i++;
    } else if (r.kind === "back") { sent[stage.repairs!] = r; i = stages.findIndex((s) => s.id === stage.repairs); }
    else return false;
  }
  return true;
}

async function runFn(runId: string): Promise<string> {
  const ctx = await loadCtx(runId), { store } = services;
  await step("start", () => store.append(runId, "run:started", "run.started", { pipeline: ctx.run.pipeline, product: ctx.run.product, feature: ctx.run.feature, definition: ctx.run.definition }));
  let result: string, detail = "";
  try {
    const stages = ctx.d.pipelines[ctx.run.pipeline]!.map((id) => ctx.d.stages[id]!), earlier: Record<string, Artifact> = {};
    const first = stages.findIndex((s) => s.per !== "run"), last = stages.findLastIndex((s) => s.per !== "run");
    let ok = await runPart(ctx, first === -1 ? stages : stages.slice(0, first), null, "", earlier);
    if (ok && first !== -1) {
      const { phases } = readPlan(ctx.product, earlier.plan!);
      for (let p = 0; ok && p < phases.length; p++) ok = await runPart(ctx, stages.slice(first, last + 1), phases[p]!, `@${p + 1}`, earlier);
      if (ok) ok = await runPart(ctx, stages.slice(last + 1), null, "", earlier);
    }
    result = ok ? "finished" : "stopped";
  } catch (e) { result = "failed"; detail = (e as Error).message; }
  await step("end", async () => store.append(runId, "run:ended", "run.ended", { result, detail: result === "stopped" ? leftBehind(await store.events(runId)) : detail }));
  return result;
}
const runWorkflow = DBOS.registerWorkflow(runFn, { name: "run", ...NEVER_GIVE_UP });

/** Brings a run to its end that a person stopped. All of it may happen twice. What works already notices it by itself. */
async function halt({ run, by }: { run: string; by: string }) {
  const { store } = services;
  crash(`stop seen ${run}`);
  await store.answerStop(run, by);
  // Work in the queue would wait for a place only to learn that it may not begin. What has begun is never cancelled, because then nobody would
  // close its sandbox. Work that starts between these two lines sees the stop itself, because that was written first. Only this queue: DBOS has one of its own for what goes on after a restart.
  for (const w of await DBOS.listWorkflows({ workflow_id_prefix: `${run}/`, queueName: QUEUE, status: "ENQUEUED", loadInput: false, loadOutput: false })) if (w.workflowID.startsWith(`${run}/`) && !(await store.reserved(w.workflowID))) { await DBOS.cancelWorkflow(w.workflowID); crash(`stop cancelled ${w.workflowID}`); }
}

/** Starts the one engine process: finishes what was interrupted, then picks up new runs and decisions. */
export async function serve(url: string, s: Services, pollMs = 250): Promise<{ stop: () => Promise<void> }> {
  services = s; tick = pollMs;
  await s.store.migrate();
  const lock = new pg.Client({ connectionString: url });
  lock.on("error", () => process.exit(1)); // without the lock another engine could be running
  await lock.connect();
  if (!(await lock.query("SELECT pg_try_advisory_lock(727273) AS ok")).rows[0].ok) { await lock.end(); throw new Error("Another engine is already running on this database"); }
  DBOS.setConfig({ name: "factory", systemDatabaseUrl: url, applicationVersion: ENGINE_VERSION, executorID: "engine", logLevel: "error" });
  await DBOS.launch();
  await s.store.forget(ENGINE_VERSION);
  // DBOS keeps these numbers in the database and looks at them each time it hands out work.
  let inForce = "";
  const places = async () => {
    const l = await s.store.limits(), now = JSON.stringify(l);
    if (now === inForce) return;
    await DBOS.registerQueue(QUEUE, { globalConcurrency: l.max_sandboxes, partitionConcurrency: Math.min(l.max_product_sandboxes ?? l.max_sandboxes, l.max_sandboxes), minPollingIntervalMs: pollMs, onConflict: "always_update" });
    inForce = now;
  };
  await places();
  let on = true;
  const loop = (async () => {
    while (on) {
      try {
        await places();
        for (const id of await s.store.unstarted()) await DBOS.startWorkflow(runWorkflow, { workflowID: id })(id);
        for (const x of await s.store.stopping()) await halt(x);
        for (const d of await s.store.undelivered()) { await DBOS.send(d.workflow, d.body, d.topic, d.id); crash(`decision sent ${d.topic}`); await s.store.delivered(d.id); }
      } catch (e) { if (on) console.error(`engine: ${(e as Error).message}`); }
      await new Promise((r) => setTimeout(r, pollMs));
    }
  })();
  return { stop: async () => { on = false; await loop; await DBOS.shutdown(); await lock.end(); } };
}
