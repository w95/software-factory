import { DBOS } from "@dbos-inc/dbos-sdk";
import pg from "pg";
import { chosenProblem } from "../quality/problems.mjs";
import { openPart } from "../quality/requirements.mjs";
import { DESIGN_CHECKS, hostsIn, MAP_CHECKS, PLAN_CHECKS, PROBLEM_CHECKS, readPlan, REQUIREMENT_CHECKS } from "./checks.ts";
import { buildContext } from "./context.ts";
import { IN_SANDBOX } from "./definition.ts";
import { hashOf } from "./hash.ts";
import { MAP } from "./survey.ts";
import { Store } from "./store.ts";
import type { NoRoom, Run } from "./store.ts";
import { diagnoses, isRisky, outsideStage, waves } from "./system.ts";
import { AgentError, AskPerson, NeedsRepair, NotYet } from "./types.ts";
import type { Agent, Artifact, Body, Check, Decision, Definition, Effector, GateRef, GateResult, Json, Phase, Product, ReleasePart, Releases, ReleaseState, ReleaseWish, SourceCheck, Stage, TrialRun } from "./types.ts";

export interface Services {
  store: Store; agent: Agent; effector: Effector; checks: Record<string, Check>; sourceCheck: SourceCheck;
  /** Only for stages with "deploys: true". */
  releases?: Releases;
  today: () => string;
  /** How long to wait before looking again at something outside. Grows from 15 seconds to 2 minutes. */
  pauseMs?: (n: number) => number;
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
interface Place { key: string; phase: Phase | null; component: string | null; earlier: Record<string, Artifact>; set: Artifact | null; /** What each component built in this phase. */ built: Record<string, Artifact>; previous: Artifact | null; /** What this try puts live. */ release?: ReleasePart[]; }
/**
 * Hidden tests stop here: agents and ordinary checks get the open part of the requirements only.
 * So does the chosen problem, which holds words of strangers. Only whoever writes the requirements reads it, and a person approves those.
 */
const open = (earlier: Record<string, Artifact>, output = ""): Record<string, Artifact> => Object.fromEntries(Object.entries(earlier).filter(([, a]) => a.type !== CHOSEN || output === "requirements").map(([name, a]) => [name, a.type === "requirements" ? { ...a, body: openPart(a.body) as Body } : a]));
/** The type of the one problem that a person chose out of an artifact of the type "problems". */
const CHOSEN = "problem";
/**
 * What was asked for. After research that is the chosen problem, and then the approved requirements, but no longer the question that started the research.
 * "outside" holds words of strangers. Only the first agent gets them, and nobody else: no other agent and no check.
 */
function asked(ctx: Ctx, earlier: Record<string, Artifact>, stage?: string): Body {
  const { outside, ...rest } = ctx.d.features[ctx.run.feature] ?? {}, f = outside && stage && stage === outsideStage(ctx.d, ctx.run.pipeline) ? { ...rest, outside } : rest;
  if (!Object.values(earlier).some((a) => a.type === CHOSEN)) return f;
  const title = earlier.requirements?.body.title;
  return { id: f.id ?? "", product: f.product ?? "", ...(title ? { title } : {}) };
}
/**
 * What the sandboxes of this work may reach: the hosts of the factory's files, and what the approved plan of this very run names for
 * the component. "earlier" holds a plan only after its approval, so before that nothing more is open. Work without a component gets nothing more.
 * In a trial, readPlan leaves only the addresses that were approved for the old run.
 */
const reach = (ctx: Ctx, place: Place): string[] => [...new Set([...ctx.d.allow_hosts, ...(place.component && place.earlier.plan ? hostsIn(ctx.product, place.earlier.plan).filter((h) => h.component === place.component).map((h) => h.name) : [])])];
/** What people say about hidden tests must not become knowledge, because every agent reads knowledge. Neither must words from outside, which research and live faults bring in. */
const secret = (ctx: Ctx, key: string) => { const s = ctx.d.stages[key.split(/[@#/]/)[0]!]; return ["requirements", "problems", MAP].includes(s?.output ?? "") || diagnoses(s); };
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
async function person(ctx: Ctx, key: string, why: string, reason: string, artifact: string, allowed: string[], watch?: () => Promise<string | null>, choices?: string[], opens: { component: string; name: string; why: string }[] = []): Promise<Decision> {
  const { store } = services, run = ctx.run.id, workflow = DBOS.workflowID!;
  // A trial asks nobody. Checks that go on failing and a run that got too expensive are results. Any other question means that nobody can tell.
  if (ctx.d.trial) { await trialOver(ctx, why === "blocked" || why === "budget", why, reason); return { id: "", decision: "stop", artifact, by: "", note: reason }; }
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
      await store.append(run, `${key}:decided`, "decision.made", { topic: key, decision: d.decision, by: d.by, note: d.note, artifact, ...(d.decision === "pick" ? { choice: d.choice! } : {}), ...(d.decision === "approve" && opens.length ? { opens } : {}) });
      crash(`decided ${key}`);
      if (d.decision === "changes" && d.note.trim() && !secret(ctx, key)) await propose(ctx, key, null, d.note);
    });
    return d;
  }
}
/** Writes down once why a trial run ended early. "measured" says whether that is a result of the role, or something else got in the way. */
const trialOver = (ctx: Ctx, measured: boolean, why: string, reason: string) => step("trial over", () => services.store.append(ctx.run.id, "trial:over", "trial.over", { measured, why, reason }));
/** In a trial, waiting for the outside world ends after this many looks, which is about two hours. */
const TRIAL_LOOKS = 60;
/** Real work has the priority 0 and goes first. Checks go before new attempts, so that a broken check is noticed before more is paid. */
const TRIAL_PRIORITY = { checks: 9, agents: 10 };
/** Why a trial may not go on with this work: another run could not be measured, so no verdict is possible, or its money is used up. */
async function trialStops(t: TrialRun, attempt: boolean): Promise<(NoRoom & { why: string }) | null> {
  const { broken, usd } = await services.store.trialSoFar(t.id);
  if (broken) return { ask: true, why: "trial", text: "Another run of this trial could not be measured, so the trial cannot give a verdict" };
  return attempt && usd >= t.max_usd ? { ask: true, why: "money", text: `The runs of this trial have cost $${usd.toFixed(2)} together, its limit is $${t.max_usd}` } : null;
}
/** The approved results of the old run, taken from its log and checked again. */
async function seedsOf(ctx: Ctx): Promise<Record<string, Artifact>> {
  const out: Record<string, Artifact> = {};
  for (const s of ctx.d.trial!.seeds) {
    const a = (await services.store.event(ctx.d.trial!.task, s.key))?.artifact as unknown as Artifact | undefined;
    if (!a || a.hash !== s.hash || hashOf({ type: a.type, body: a.body }) !== s.hash) throw new Error(`the log of ${ctx.d.trial!.task} does not hold the approved ${s.output} any more`);
    const body = s.choice === undefined ? null : chosenProblem(a.body, s.choice) as Body;
    out[s.output] = body ? { type: CHOSEN, body, hash: hashOf({ type: CHOSEN, body }) } : a;
  }
  return out;
}
/** Between two looks at the outside world the workflow sleeps, so an engine that restarts goes on waiting. */
const pauseMs = (n: number) => (services.pauseMs ?? ((k) => Math.min(15_000 * 1.25 ** k, 120_000)))(n);
const pause = (n: number) => DBOS.sleep(pauseMs(n));
const propose = (ctx: Ctx, key: string, component: string | null, text: string) =>
  services.store.proposeLesson(hashOf([ctx.run.product, component, text]).slice(0, 12), ctx.run.product, component, text, { run: ctx.run.id, at: key });

async function agentStep(ctx: Ctx, stage: Stage, place: Place, key: string, feedback: string | null): Promise<{ artifact: Artifact } | { error: string } | { wait: true }> {
  const { store, agent } = services, run = ctx.run.id;
  return step(`agent ${stage.id}`, async () => {
    const before = await store.event(run, `${key}:agent`);
    if (before) return before.error ? { error: before.error as string } : { artifact: before.artifact as unknown as Artifact };
    const components = place.component ? [place.component] : place.phase ? place.phase.changes.map((c) => c.component) : Object.keys(ctx.product.components);
    const context = await buildContext(ctx.d, ctx.product, { stage: stage.id, component: place.component, components }, services.today(), services.sourceCheck);
    await store.append(run, `${key}:started`, "agent.started", { stage: stage.id, component: place.component, knowledge: { hash: context.hash, used: context.notes.map((n) => n.id), left_out: context.left_out } });
    crash(`agent before ${key}`);
    let data: Body;
    try {
      const r = await agent.work({ run, key: `${run}/${key}`, stage: stage.id, output: stage.output, role: stage.role!, settings: ctx.d.roles[stage.role!]!, allow_hosts: reach(ctx, place), product: ctx.product, component: place.component, phase: place.phase, feature: asked(ctx, place.earlier, stage.id), earlier: open(place.earlier, stage.output), previous: place.previous, feedback, context });
      const type = stage.output;
      if (stage.per === "component" && typeof r.body.version !== "string") throw new Error("the agent did not return a version");
      data = { stage: stage.id, component: place.component, cost_usd: r.cost_usd, evidence: r.evidence ?? [], artifact: { type, hash: hashOf({ type, body: r.body }), body: r.body } };
    } catch (e) {
      // Nothing was paid for yet: the code could not even be fetched. Failing here would only cost repair rounds.
      if (e instanceof NotYet) { await store.append(run, `${key}:waits:${hashOf(e.message).slice(0, 8)}`, "agent.waiting", { stage: stage.id, component: place.component, detail: e.message }); return { wait: true }; }
      data = { stage: stage.id, component: place.component, ...(e instanceof AgentError ? { cost_usd: e.cost_usd, evidence: e.evidence, ...(ctx.d.trial && e.own ? { own: true } : {}) } : { cost_usd: 0, evidence: [] }), error: (e as Error).message };
    }
    crash(`agent after ${key}`);
    await store.append(run, `${key}:agent`, "agent.finished", data);
    crash(`agent recorded ${key}`);
    return data.error ? { error: data.error as string } : { artifact: data.artifact as unknown as Artifact };
  });
}

const blocks = (g: GateResult) => (g.outcome === "fail" || g.outcome === "error") && (g.level === "block" || g.level === "overridable");
/** A check that did not look because other checks had failed. It still owes an answer. */
const putOff = (g: GateResult) => g.outcome === "skipped" && !!g.skipped_for?.length;
const extras = (ctx: Ctx, stage: Stage, g: GateRef, place: Place, results: GateResult[], accepted: string[] = []) => ({
  author: stage.role ? { id: stage.role, settings: ctx.d.roles[stage.role]! } : null,
  reviewer: g.role ? { id: g.role, settings: ctx.d.roles[g.role]! } : null, failed: results.filter(blocks).map((r) => r.id).filter((id) => !accepted.includes(id)),
  task: place.phase?.changes.find((c) => c.component === place.component)?.task ?? "",
  ...(place.release ? { release: place.release } : {}),
  requirements: g.check === "hidden-tests" || g.check === "live-tests" ? place.earlier.requirements ?? null : null,
});

/** Runs every gate that has no result yet. After an acceptance, those are the ones that were put off. Null means that one of them has to wait. */
async function gatesOnce(ctx: Ctx, stage: Stage, place: Place, key: string, artifact: Artifact, held: Held | null = null): Promise<GateResult[] | null> {
  const { store, checks } = services, run = ctx.run.id;
  const own = stage.output === "plan" ? PLAN_CHECKS : stage.output === "requirements" ? REQUIREMENT_CHECKS : stage.output === "problems" ? PROBLEM_CHECKS : stage.output === "design" ? DESIGN_CHECKS : stage.output === MAP ? MAP_CHECKS : {}, builtIn: GateRef[] = Object.keys(own).map((id) => ({ id, check: id, run: null, level: "block", wait_minutes: 0, watch: false }));
  return step(`gates ${stage.id}`, async (): Promise<GateResult[] | null> => {
    const before = await store.event(run, `${key}:gates`);
    if (before) return before.results as unknown as GateResult[];
    const results: GateResult[] = [], ran: string[] = [];
    for (const g of [...builtIn, ...stage.gates]) {
      const had = held?.results.find((r) => r.id === g.id && !putOff(r));
      if (had) { results.push(had); continue; }
      ran.push(g.id);
      const kept = await store.event(run, `${key}:result:${g.id}`);
      if (kept) { results.push(kept as unknown as GateResult); continue; }
      const check = own[g.check] ?? checks[g.check], more = extras(ctx, stage, g, place, results, held?.accepted);
      let r: GateResult = { id: g.id, level: g.level, outcome: "error", detail: `no check named "${g.check}"`, components: [], evidence: [] };
      // One retry when the check itself breaks. After that it counts as not passed.
      for (let n = 0; check && n < 2 && r.outcome === "error"; n++) {
        try { const o = await check({ artifact, stage, product: ctx.product, feature: asked(ctx, place.earlier), earlier: open(place.earlier), component: place.component, key: `${run}/${key}/${g.id}`, run: g.run, allow_hosts: reach(ctx, place), built: place.built, ...more }); r = { ...r, level: o.skipped ? "record" : o.warn && (r.level === "block" || r.level === "overridable") ? "warn" : r.level, outcome: o.skipped ? "skipped" : o.pass ? "pass" : "fail", detail: o.detail ?? "", components: o.components ?? [], evidence: o.evidence ?? [], ...(o.handled ? { handled: o.handled } : {}), ...(o.remarks?.length ? { remarks: o.remarks } : {}), ...(o.cost_usd ? { cost_usd: o.cost_usd } : {}), ...(o.skipped && !o.pass && more.failed.length ? { skipped_for: more.failed } : {}) }; }
        catch (e) {
          const text = (e as Error).message;
          if (e instanceof NotYet) {
            await store.append(run, `${key}:waits:${g.id}`, "gate.waiting", { stage: stage.id, component: place.component, gate: g.id, detail: text });
            // The reason can change, for example from "GitHub is thinking" to "CI is working".
            await store.append(run, `${key}:waits:${g.id}:${hashOf(text).slice(0, 8)}`, "gate.waiting", { stage: stage.id, component: place.component, gate: g.id, detail: text });
            if ((await store.age(run, `${key}:waits:${g.id}`)) < (g.wait_minutes ?? 120) * 60) return null;
            r = { ...r, detail: `no result after ${g.wait_minutes ?? 120} minutes: ${text}`, ask: true }; break;
          }
          if (e instanceof AskPerson) { r = { ...r, detail: text, ask: true }; break; }
          r = { ...r, detail: `the check broke: ${text}` };
        }
      }
      await store.append(run, `${key}:result:${g.id}`, "gate.result", r);
      results.push(r);
    }
    crash(`gates after ${key}`);
    for (const r of results) if (ran.includes(r.id) && r.outcome !== "pass" && r.outcome !== "skipped") await store.append(run, `${key}:gate:${r.id}`, "gate.failed", { stage: stage.id, component: place.component, gate: r.id, level: r.level, outcome: r.outcome, detail: r.detail });
    await store.append(run, `${key}:gates`, "gates.finished", { stage: stage.id, component: place.component, artifact: artifact.hash, results: results as unknown as Json, ...(held ? { accepted: held.accepted, ran } : {}) });
    return results;
  });
}

interface WorkInput { run: string; stage: string; key: string; place: Place; feedback: string | null; /** What the gates look at. Null for the work of an agent. */ artifact: Artifact | null; /** Set after a person accepted failures of this version. */ held?: Held; id: string; }
type Work<T> = { result: T } | { no: NoRoom & { /** Only in a trial. */ why?: string } } | { wait: true } | { way: true };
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
async function workFn(i: WorkInput): Promise<Work<Artifact | string | GateResult[]>> {
  const ctx = await loadCtx(i.run), { store } = services, stage = ctx.d.stages[i.stage]!, topic = `${i.key}:${i.artifact ? "gates" : "agent"}`, trial = ctx.d.trial;
  // DBOS looks at priorities only inside one product. So a trial gives its place back as long as real work of any product could use it.
  if (trial && await step("give way", () => store.realWorkWaits(QUEUE, i.id))) return { way: true };
  const no = await step("reserve", async () => {
    const no = (trial && await trialStops(trial, !i.artifact)) ?? await store.reserve(i.id, i.run, ctx.run.product, await price(ctx, stage, i), ENGINE_VERSION);
    if (no) await store.append(i.run, `${topic}:money:${hashOf(no.text).slice(0, 8)}`, "work.unpaid", { stage: stage.id, component: i.place.component, topic, ask: no.ask, detail: no.text });
    return no;
  });
  if (no) return { no };
  crash(`work reserved ${topic}`);
  try {
    await step("begin", () => store.append(i.run, `${topic}:begun`, "work.started", { stage: stage.id, component: i.place.component, topic }));
    if (i.artifact) { const r = await gatesOnce(ctx, stage, i.place, i.key, i.artifact, i.held); return r ? { result: r } : { wait: true }; }
    const r = await agentStep(ctx, stage, i.place, i.key, i.feedback);
    return "wait" in r ? r : { result: "artifact" in r ? r.artifact : r.error };
  } finally {
    // The cost is in the log by now, so for a moment it counts twice and never not at all.
    await step("release", () => store.release(i.id));
    crash(`work released ${topic}`);
  }
}
const workWorkflow = DBOS.registerWorkflow(workFn, { name: "work", ...NEVER_GIVE_UP });

/** Puts work in the queue and waits for its result. Null means that a person stopped the run. */
async function queued<T extends Artifact | string | GateResult[]>(ctx: Ctx, stage: Stage, place: Place, key: string, feedback: string | null, artifact: Artifact | null, held: Held | null = null): Promise<T | null> {
  const { store } = services, run = ctx.run.id, product = ctx.run.product, topic = `${key}:${artifact ? "gates" : "agent"}`;
  await step("queue", () => store.append(run, `${topic}:queued`, "work.queued", { stage: stage.id, component: place.component, topic }));
  crash(`work queued ${topic}`);
  for (let n = 0, asked = 0, looks = 0; ; n++) {
    const id = `${run}/${topic}/${n}`, input: WorkInput = { run, stage: stage.id, key, place, feedback, artifact, ...(held ? { held } : {}), id };
    const r = await (await DBOS.startWorkflow(workWorkflow, { workflowID: id, queueName: QUEUE, enqueueOptions: { queuePartitionKey: product, ...(ctx.d.trial ? { priority: artifact ? TRIAL_PRIORITY.checks : TRIAL_PRIORITY.agents } : {}) } })(input)).getResult({ pollingIntervalMs: tick }) as Work<T>;
    if ("result" in r) return r.result;
    if (ctx.d.trial) {
      if ("no" in r && r.no.ask) { await trialOver(ctx, false, r.no.why ?? "money", r.no.text); return null; }
      if ("wait" in r && ++looks >= TRIAL_LOOKS) { await trialOver(ctx, false, "outside", "Something outside did not answer for too long"); return null; }
      await pause("way" in r ? 0 : n); continue;
    }
    if ("no" in r && r.no.ask) {
      const need = await step("price", () => price(ctx, stage, input));
      const again = () => step("room", async () => ((await store.noRoom(product, need))?.ask ? null : "There is room in the monthly limit again"));
      const d = await person(ctx, `${key}/month/${artifact ? "gates" : "agent"}/${++asked}`, "month", r.no.text, "", ["retry", "stop"], again);
      if (d.decision === "stop") return null;
      continue;
    }
    await pause(n);
  }
}
async function gateStep(ctx: Ctx, stage: Stage, place: Place, key: string, artifact: Artifact, held: Held | null): Promise<GateResult[] | null> {
  if (stage.gates.some((g) => IN_SANDBOX.includes(g.check))) return queued<GateResult[]>(ctx, stage, place, key, null, artifact, held);
  // Asking GitHub needs no sandbox, and can take hours.
  for (let look = 0; ; look++) { const r = await gatesOnce(ctx, stage, place, key, artifact, held); if (r) return r; await pause(look); }
}

/** While a person decides, the world goes on: a reviewer comments, a test breaks. Returns what went wrong, or null. */
async function watchStep(ctx: Ctx, stage: Stage, place: Place, artifact: Artifact): Promise<{ feedback: string; components: string[] } | null> {
  const { store, checks } = services, run = ctx.run.id, key = `${place.key}:watch`;
  return step(`watch ${stage.id}`, async () => {
    const before = await store.event(run, key);
    if (before) return { feedback: before.detail as string, components: before.components as string[] };
    for (const g of stage.gates.filter((x) => x.watch && checks[x.check])) {
      // Not ready, or broken for a moment: the same check runs once more before anything is applied.
      const o = await checks[g.check]!({ artifact, stage, product: ctx.product, feature: asked(ctx, place.earlier), earlier: open(place.earlier), component: place.component, key: `${run}/${key}/${g.id}`, run: g.run, allow_hosts: reach(ctx, place), built: place.built, ...extras(ctx, stage, g, place, []) }).catch(() => null);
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
  let held = null as Held | null;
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
      const r = await queued<Artifact | string>(ctx, stage, place, key, feedback, null);
      if (r === null) return { kind: "stopped" };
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

    const problem = bad.map((g) => `${g.id}: ${g.detail || g.outcome}`).join("\n"), components = [...new Set(bad.flatMap((g) => g.components))];
    if (ctx.d.trial) {
      // A check or a tool that broke says nothing about the role. An agent that did not manage its work does.
      const broke = await step("trial broke", async () => { for (const g of bad) if (g.ask || (g.outcome === "error" && !(g.id === "agent" && (await store.event(run, `${key}:agent`))?.own))) return `${g.id}: ${g.detail}`; return null; });
      if (broke) { await trialOver(ctx, false, "broken", broke); return { kind: "stopped" }; }
    } else await step("learn", async () => {
      if (!secret(ctx, key)) for (const g of bad) if ((await store.runsWithFailure(ctx.run.product, place.component, g.id)).length > 1) await propose(ctx, key, place.component, `"${g.id}" keeps failing${place.component ? ` in ${place.component}` : ""}: ${g.detail}`);
    });
    // The same failure twice running means another try is unlikely to help.
    const stuck = rounds.last === problem;
    rounds.last = problem;
    const ask = !stage.role && bad.some((g) => g.ask);
    if (rounds.used < ctx.d.limits.repair_rounds && !stuck && !ask) { rounds.used++; if (stage.repairs) return { kind: "back", feedback: problem, components }; feedback = problem; continue; }
    const allowed = ["retry", ...(artifact && bad.every((g) => g.level === "overridable") ? ["override"] : []), "stop"];
    const d = await person(ctx, `${key}/blocked`, "blocked", ask ? problem : stuck ? `The same failure happened twice. ${problem}` : `Still failing after ${rounds.used} repairs. ${problem}`, artifact?.hash ?? "", allowed);
    if (d.decision === "stop") return { kind: "stopped" };
    if (d.decision === "override" && !results.some(putOff)) return { kind: "done", artifact: artifact! };
    rounds.used = 0; rounds.last = "";
    // The checks that were put off because of these failures run now. Their results decide, as always.
    if (d.decision === "override") { held = { artifact: artifact!, results, accepted: [...accepted, ...bad.map((g) => g.id)] }; continue; }
    const next = d.note.trim() ? `${problem}\nFrom ${d.by}: ${d.note}` : problem;
    // The cause may be repaired outside, so look at the same version again. An answer with words, or a comment
    // that somebody made on the change, is work for the agent.
    if (ask || (!stage.role && !d.note.trim() && !bad.some((g) => g.handled?.length))) continue;
    if (stage.repairs) return { kind: "back", feedback: next, components };
    feedback = next;
  }
}

/** Applies one approved version. Looks first, so work that landed before a crash is not repeated. */
async function effect(ctx: Ctx, place: Place, name: string, artifact: Artifact, component: string | null, own?: { id: string; release: ReleasePart }): Promise<true | false | { repair: string; component: string | null }> {
  const { store, effector } = services, run = ctx.run.id;
  const id = own?.id ?? `${run}/${place.phase ? `${place.key.split("#")[0]}/` : ""}${name}/${component ?? "all"}/${artifact.hash.slice(0, 12)}`;
  for (let round = 1, look = 0; ; ) {
    const error = await step(`effect ${name}`, async (): Promise<string | null | { wait: string } | { repair: string }> => {
      if (await store.event(run, `${id}:applied`)) return null;
      await store.append(run, `${id}:started`, "effect.started", { effect: name, component, artifact: artifact.hash });
      let message = "";
      for (let n = 0; n < 3; n++) {
        try {
          crash(`effect before ${id}`);
          const found = await effector.lookup(id);
          const result = found ?? (await effector.apply(id, name, { artifact, component, product: ctx.product, run, change: component === null ? null : place.component ? artifact : place.built[component] ?? null, ...(own ? { release: own.release } : {}) }));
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
      await store.append(run, `${id}:failed:${round}`, "effect.failed", { effect: name, component, detail: message });
      return message;
    });
    if (error === null) return true;
    if (typeof error === "object") { if ("repair" in error) return { repair: error.repair, component }; await pause(look++); continue; }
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

/** What was merged for each component that people use somewhere, and that this set is about. */
async function wishOf(ctx: Ctx, place: Place, key: string, set: Artifact, components: string[]): Promise<ReleaseWish> {
  const merged = (await services.store.events(ctx.run.id)).filter((e) => e.type === "effect.applied" && e.data.effect === "merge" && e.data.artifact === set.hash);
  return { key, run: ctx.run.id, product: ctx.product, artifact: set.hash, requirements: place.earlier.requirements ?? null, components: components.map((component) => {
    const commit = (merged.findLast((e) => e.data.component === component)?.data.result as Body | undefined)?.merged_as;
    if (typeof commit !== "string" || !/^[0-9a-f]{40}$/.test(commit)) throw new AskPerson(`The log does not say as which commit ${component} was merged, so nothing can be put live`);
    return { component, commit };
  }) };
}
/** Takes the place of the live product, so that no other run changes it. Null means that a person stopped it before anything happened. */
async function takeRelease(ctx: Ctx, stage: Stage, place: Place, key: string, set: Artifact, components: string[]): Promise<ReleasePart[] | null> {
  const { store } = services, releases = services.releases!, run = ctx.run.id;
  let agreed: string | null = null;
  for (let look = 0, asked = 0; ; ) {
    const r = await step("release begin", async (): Promise<{ parts: ReleasePart[] } | { question: string } | { missing: string } | { wait: true }> => {
      const before = await store.event(run, `${key}:begun`);
      if (before) return { parts: before.parts as unknown as ReleasePart[] };
      try {
        const r = await releases.begin(await wishOf(ctx, place, key, set, components), agreed);
        if ("question" in r) return r;
        crash(`release taken ${key}`);
        await store.append(run, `${key}:begun`, "release.begun", { topic: place.key, stage: stage.id, artifact: set.hash, parts: r.parts });
        return r;
      } catch (e) {
        const detail = (e as Error).message;
        if (e instanceof NotYet) { await store.append(run, `${key}:waits:${hashOf(detail).slice(0, 8)}`, "release.waiting", { topic: place.key, detail }); return { wait: true }; }
        if (e instanceof AskPerson) return { missing: detail };
        throw e;
      }
    });
    if ("parts" in r) return r.parts;
    if ("wait" in r) { await pause(look++); continue; }
    const why = "question" in r ? r.question : r.missing;
    const d = await person(ctx, `${key}/begin/${++asked}`, "question" in r ? "release" : "release blocked", why, set.hash, ["question" in r ? "approve" : "retry", "stop"]);
    if (d.decision === "stop") {
      await step("release drop", async () => {
        const reason = `${d.by || "a person"} stopped it${d.note.trim() ? `: ${d.note.trim()}` : ""}`;
        // Without a merged commit there is nothing to remember.
        try { await releases.drop(await wishOf(ctx, place, key, set, components), reason); } catch (e) { if (!(e instanceof AskPerson)) throw e; }
        await store.append(run, `${key}:ended`, "release.ended", { topic: place.key, stage: stage.id, state: "dropped", reason, parts: [] });
      });
      return null;
    }
    if (d.decision === "approve") agreed = why;
  }
}
/** Waits until the live product runs what it should. Null means that it does, a text says why it never will. */
async function settle(ctx: Ctx, topic: string, part: ReleasePart, which: "commit" | "previous"): Promise<string | null> {
  for (let look = 0; ; look++) {
    const r = await step("release look", async (): Promise<{ trouble: string | null } | { wait: true }> => {
      try { return { trouble: await services.releases!.settled(ctx.product, ctx.run.id, part, which) }; }
      catch (e) { if (!(e instanceof NotYet)) throw e; await services.store.append(ctx.run.id, `${part.since}:waits:${hashOf(e.message).slice(0, 8)}`, "release.waiting", { topic, detail: e.message }); return { wait: true }; }
    });
    if ("trouble" in r) return r.trouble;
    await pause(look);
  }
}
/**
 * Puts what was merged live, looks at it with the gates of the stage, and goes back if one fails. The product's own
 * pipeline does the work. A person is asked when going back is not possible, when it would leave changed data
 * behind, when it fails, and after it: no agent repairs anything here, because people are using the product.
 */
async function release(ctx: Ctx, stage: Stage, place: Place, set: Artifact): Promise<boolean> {
  const { store } = services, releases = services.releases, run = ctx.run.id, targets = place.phase!.changes.map((c) => c.component).filter((c) => ctx.product.components[c]!.live);
  const note = (key: string, type: string, state: ReleaseState | "none", reason: string, parts: ReleasePart[]) => store.append(run, key, type, { topic: place.key, stage: stage.id, artifact: set.hash, state, reason, parts });
  if (!targets.length) { await step("release none", () => note(`${place.key}:none`, "release.ended", "none", "The product file does not say where this is live, so nothing was put live", [])); return true; }
  if (!releases) throw new Error("this engine cannot put anything live");
  for (let attempt = 1; ; attempt++) {
    const key = `${place.key}/${attempt}`, parts = await takeRelease(ctx, stage, place, key, set, targets);
    if (!parts) return false;
    const by = new Map(parts.map((p) => [p.component, p])), order = waves(ctx.product, targets), asked: ReleasePart[] = [];
    let trouble = "", stopped = false;
    for (const p of parts) if (p.included) p.since = `${key}:begun`;
    going: for (const [n, wave] of order.entries()) {
      for (const component of wave) {
        const p = by.get(component)!, id = `${p.id}/deploy`;
        if (p.included) continue;
        if ((await effect(ctx, place, "deploy", set, component, { id, release: p })) !== true) { stopped = true; trouble = "A person stopped it before everything was live"; break going; }
        p.since = `${id}:applied`; asked.push(p);
      }
      // Who uses a service goes live after the service itself.
      if (n < order.length - 1) for (const component of wave) { const t = await settle(ctx, place.key, by.get(component)!, by.get(component)!.included ? "previous" : "commit"); if (t) { trouble = t; break going; } }
    }
    if (!trouble) trouble = (await gateStep(ctx, stage, { ...place, release: parts }, key, set, null))!.filter(blocks).map((g) => `${g.id}: ${g.detail || g.outcome}`).join("\n");
    /** Closes this try. What was never asked for did not go live, and what was there before stays as it was. */
    const end = (state: ReleaseState, reason: string) => step(`release ${state}`, async () => {
      await releases.mark(asked, state, reason);
      await releases.mark(parts.filter((p) => p.included), state === "failed" ? "failed" : "included", reason);
      await releases.mark(parts.filter((p) => !p.included && !asked.includes(p)), "dropped", reason);
      crash(`release marked ${key}`);
      await note(`${key}:ended`, "release.ended", asked.length || state === "failed" ? state : stopped ? "dropped" : "included", reason, parts);
    });
    if (!trouble) { await end("live", ""); return true; }
    if (stopped && !asked.length) { await end("dropped", trouble); return false; }

    const undo = [...asked].reverse(), data = [...new Set(undo.flatMap((p) => p.data))], back = undo.length > 0 && undo.every((p) => p.previous);
    const calm = await step("release untouched", async () => { for (const p of undo) if (!(await releases.untouched(ctx.product, run, p).catch((e) => { if (e instanceof NotYet) return false; throw e; }))) return false; return undo.length > 0; });
    const now = () => step("release now", async () => (await Promise.all(parts.map((p) => releases.now(ctx.product, p)))).join("\n"));
    const hold = (at: string, reason: string) => step("release held", async () => { await releases.mark(parts, "held", reason); await note(at, "release.held", "held", reason, parts); });
    if (!calm && (!back || data.length)) {
      await hold(`${key}:held`, trouble);
      const why = !undo.length ? "The live version had this change before, so there is nothing to go back to." : !back ? "There is no earlier version that was proven live, so the factory cannot go back." : `The factory did not go back by itself, because this version changes stored data (${data.slice(0, 5).join(", ")}${data.length > 5 ? ` and ${data.length - 5} more` : ""}). Going back brings back the code and not the data, and the old code may not work with the new data.`;
      const d = await person(ctx, `${key}/failed`, "release failed", `The new version is live and did not pass:\n${trouble}\n\n${why}\nNow: ${await now()}`, set.hash, [...(back ? ["rollback"] : []), "retry", "stop"]);
      if (d.decision !== "rollback") { await end("failed", trouble); if (d.decision === "stop") return false; continue; }
    }
    for (let round = 1; !calm; round++) {
      const at = `${key}/back/${round}`;
      await step("release undo", async () => { await releases.mark(parts, "rolling_back", trouble); await note(at, "release.undoing", "rolling_back", trouble, parts); });
      const bad: string[] = [];
      for (const p of undo) {
        const id = `${p.id}/rollback/${round}`;
        // Every part gets its try, also after another one failed.
        if ((await effect(ctx, place, "rollback", set, p.component, { id, release: p })) !== true) { bad.push(`${p.component}: a person stopped it`); continue; }
        const t = await settle(ctx, place.key, { ...p, since: `${id}:applied` }, "previous"); if (t) bad.push(t);
      }
      if (!bad.length) break;
      await hold(`${at}:held`, `Going back failed: ${bad.join("\n")}`);
      const d = await person(ctx, `${at}/failed`, "rollback failed", `GOING BACK FAILED. The product may be down for everybody who uses it.\n${bad.join("\n")}\n\nNow: ${await now()}\nThe new version was taken back because of this:\n${trouble}`, set.hash, ["rollback", "stop"]);
      if (d.decision === "stop") { await end("failed", `${trouble}\nGoing back failed too: ${bad.join("\n")}`); return false; }
    }
    await end("rolled_back", trouble);
    if (stopped) return false;
    const d = await person(ctx, `${key}/after`, "rolled back", `${calm ? "The new version never went live, and the version from before still answers" : "The new version was live and did not pass, so the factory went back to the version from before"}. The main branch still has the change.\n${trouble}`, set.hash, ["retry", "stop"]);
    if (d.decision === "stop") return false;
  }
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
    // A stage that deploys has no agent and no repairs, so nothing of what follows applies to it.
    if (stage.deploys) { if (!(await release(ctx, stage, place, set!))) return false; earlier[stage.output] = set!; i++; continue; }
    let r = await produce(ctx, stage, place, back?.feedback ?? null, (rounds[stage.id] ??= { used: 0, last: "" }));
    if (r.kind === "done") {
      if (stage.role) made[stage.id] = r.artifact;
      let chosen: Artifact | null = null;
      const risky = stage.output === "plan" ? isRisky(readPlan(ctx.product, r.artifact).phases) : earlier.plan ? isRisky(readPlan(ctx.product, earlier.plan).phases) : true;
      if (stage.approval === "always" || (stage.approval === "risky" && risky)) {
        const done = r.artifact; let news: { feedback: string; components: string[] } | null = null;
        const watched = stage.gates.some((g) => g.watch) ? async () => (news = await watchStep(ctx, stage, place, done))?.feedback ?? null : undefined;
        const choices = stage.output === "problems" ? (done.body.problems as { id: string }[]).map((p) => p.id) : undefined;
        const d = await person(ctx, `${key}/approval`, "approval", choices ? "Choose the problem to solve." : `Approve ${stage.output}${phase ? ` for "${phase.name}"` : ""}.`, r.artifact.hash, [choices ? "pick" : "approve", "changes", "stop"], watched, choices, stage.output === "plan" ? hostsIn(ctx.product, r.artifact) : []);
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
    const stages = ctx.d.pipelines[ctx.run.pipeline]!.map((id) => ctx.d.stages[id]!), earlier: Record<string, Artifact> = ctx.d.trial ? await step("seeds", () => seedsOf(ctx)) : {};
    const first = stages.findIndex((s) => s.per !== "run"), last = stages.findLastIndex((s) => s.per !== "run");
    let ok = await runPart(ctx, first === -1 ? stages : stages.slice(0, first), null, "", earlier);
    if (ok && first !== -1) {
      const { phases } = readPlan(ctx.product, earlier.plan!);
      if (ctx.d.trial) {
        const closed = [...new Set(phases.flatMap((p) => p.changes).flatMap((c) => c.closed ?? []))].filter((h) => !ctx.d.allow_hosts.includes(h));
        if (closed.length) await step("trial closed", () => store.append(runId, "trial:closed", "trial.closed", { hosts: closed }));
      }
      // The second part of a plan starts from the merged first one, and a trial merges nothing.
      if (ctx.d.trial && phases.length !== 1) { await trialOver(ctx, false, "plan", `The new plan has ${phases.length} parts. A trial can only build a plan with one`); ok = false; }
      for (let p = 0; ok && p < phases.length; p++) ok = await runPart(ctx, stages.slice(first, last + 1), phases[p]!, `@${p + 1}`, earlier);
      if (ok) ok = await runPart(ctx, stages.slice(last + 1), null, "", earlier);
    }
    result = ok ? "finished" : "stopped";
  } catch (e) { result = "failed"; detail = (e as Error).message; }
  await step("end", () => store.append(runId, "run:ended", "run.ended", { result, detail }));
  return result;
}
const runWorkflow = DBOS.registerWorkflow(runFn, { name: "run", ...NEVER_GIVE_UP });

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
        for (const d of await s.store.undelivered()) { await DBOS.send(d.workflow, d.body, d.topic, d.id); crash(`decision sent ${d.topic}`); await s.store.delivered(d.id); }
      } catch (e) { if (on) console.error(`engine: ${(e as Error).message}`); }
      await new Promise((r) => setTimeout(r, pollMs));
    }
  })();
  return { stop: async () => { on = false; await loop; await DBOS.shutdown(); await lock.end(); } };
}
