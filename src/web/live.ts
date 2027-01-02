import type { CheckCount, Design, Diagnosis, Entry, FileChange, Flow, HiddenTest, KeyAsked, Level, Live, MonthOf, Note, Outcome, Problem, Product, ProductMap, Question, Requirements, Role, Run } from "../../ui/src/types.ts";
import { keyCommand, readKey } from "../engine/keys.ts";
import type { Event, Preview, Release, Run as Row, SavedKey, Store } from "../engine/store.ts";
import { outsideStage } from "../engine/system.ts";
import type { Definition, GateResult } from "../engine/types.ts";
import { statesOf } from "../quality/design.mjs";
import { refusal } from "../engine/survey.ts";
import { placeOf } from "../quality/problems.mjs";
import { testInWords } from "../quality/requirements.mjs";
import { closesAt } from "../previews/rule.ts";
import { modelName, type Cost } from "../runner/gateway.ts";
import { each, monthCosts, waits } from "./costs.ts";
import { between, readPatch } from "./diff.ts";
import { labelOfFile, linesOf } from "./evidence.ts";
import { beforeOf, doubt, gateName, ranNow, type RunView, type Version } from "./view.ts";

/** One run with its log and the factory files it started with. */
export interface Seen { row: Row & { created_at?: Date }; d: Definition; events: Event[]; v: RunView }

const cut = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);
export const titleOf = (request: string) => cut(request.trim().split(/\n|(?<=[.?!])\s/)[0]!.replace(/[.?!]$/, ""), 90);
const named = (id: string) => id.replaceAll("-", " ").replace(/^./, (c) => c.toUpperCase());
const day = (d: Date) => d.toISOString();
const stageOf = (e: Event, run: string) => { const x = e.data as any, key = e.key.startsWith(`${run}/`) ? e.key.slice(run.length + 1) : e.key; return String(x.stage ?? (x.topic ?? key).split(/[@#/:]/)[0]); };
/** Two factories may both have a path called "change", so the name of the factory is part of it. */
const flowId = (d: Definition, pipeline: string) => `${d.name}.${pipeline}`.replaceAll(/[/\s]/g, "-");
const soft = (g: GateResult) => g.level === "warn" || g.level === "record";
const outcome = (g: GateResult): Outcome => (g.outcome === "pass" ? "pass" : g.outcome === "error" ? "error" : soft(g) ? "warn" : "fail");

function requirementsOf(r: any): Requirements {
  const m = r.outcome.metric;
  return { ...(typeof r.title === "string" ? { title: r.title } : {}), goal: r.outcome.goal, metric: `${m.name}: ${m.target}${m.baseline === null ? ", nobody measured it before" : ` instead of ${m.baseline}`}. Looked at after ${r.outcome.review_after_days} days in ${m.source}.`, acceptance: r.acceptance.map((a: any) => ({ id: a.id, text: a.manual ? `${a.text} A person checks this: ${a.manual}` : a.text })), excluded: r.not_included ?? [] };
}
/** Only an address that the check can open becomes a link. */
/** The facts of a map, each with its file and its words, so that a person can compare them. */
function mapOf(m: any, told: string): ProductMap {
  const from = (x: any) => ({ from: String(x.file).replace(/^\/work\//, ""), says: String(x.quote) }), row = (name: string, text: unknown, x?: any) => ({ name, text: String(text ?? ""), ...(x ? from(x) : {}) });
  return {
    ...(told ? { told } : {}),
    parts: m.components.map((c: any) => ({ id: c.id, kind: c.kind, about: c.about, code: c.path === "." ? c.repository : `${c.repository}, folder ${c.path}`, ...from(c), groups: [
      { title: "Commands", rows: Object.entries(c.commands).map(([k, x]: [string, any]) => row(k, x.run, x)) }, { title: "Start", rows: c.start ? [row(`Port ${c.start.port}`, `${c.start.command}\nReady when ${c.start.ready} answers`, c.start)] : [] },
      { title: "Packages", rows: c.packages ? [row(c.packages.lock, c.packages.install, c.packages)] : [] },
      { title: "Provides", rows: c.provides.map((x: any) => row(x.name, "", x)) }, { title: "Uses", rows: c.uses.map((x: any) => row(x.name, x.outside ? "From outside of this product" : "", x)) },
      { title: "Settings", rows: c.settings.map((x: any) => row(x.name, x.value === null ? "No value in a sandbox" : x.value, x)) }, { title: "Secrets, only their names", rows: c.secrets.map((x: any) => row(x.name, "", x)) },
      { title: "Release", rows: [...(c.running.deploys ? [row("Deployment", "A workflow runs on it", c.running.deploys)] : []), ...(c.running.version ? [row("Version", "The running product tells it", c.running.version)] : []), ...c.running.migrations.map((x: any) => row("Migrations", String(x.folder).replace(/^\/work\//, ""), x))] },
    ].filter((g) => g.rows.length) })),
    unknown: m.unknown.map((x: any) => ({ name: `${x.component ? `${x.component}, ` : ""}${x.about}`, text: String(x.why) })), left: m.left_out.map((x: any) => ({ name: String(x.path).replace(/^\/work\//, ""), text: String(x.why) })),
  };
}
function problemsOf(r: any, chosen: string | null): Problem[] {
  const from = (source: string) => { const u = placeOf(source)?.url; return u ? { from: u.hostname !== "github.com" ? u.hostname + (u.pathname === "/" ? "" : u.pathname) : u.pathname.replace(/^\//, "") + (u.hash.startsWith("#issuecomment-") ? ", a comment" : ""), href: u.href } : { from: String(source).replace(/^\/work\//, "") }; };
  return r.problems.map((p: any) => ({ id: p.id, title: p.title, text: p.why, people: p.who, sources: p.claims.map((c: any) => ({ ...from(c.source), claim: c.text, says: c.quote })), today: { ...from(p.today.file), claim: p.today.text, says: p.today.quote }, ...(p.id === chosen ? { chosen: true } : {}) }));
}
/** A design with the pictures that its checks took. Each picture is looked up in the log, so an older one is never shown as the newest. */
function designOf(r: any, drawn: GateResult | undefined, built: GateResult | undefined): Design {
  const picture = (g: GateResult | undefined, name: string) => g?.evidence.find((e) => e.name === name)?.sha256.slice(0, 16), name = (id: string) => { const s = states.find((x) => x.id === id); return s ? `“${s.title}”` : id; }, states = statesOf(r) as any[];
  return {
    title: String(r.title), summary: String(r.summary), ...(built ? { compared: true } : {}),
    states: states.map((s) => { const a = picture(drawn, `approved-${s.id}.png`), b = picture(built, `built-${s.id}.png`), bad = built?.remarks?.filter((x) => x.state === s.id && !s.product.manual).map((x) => x.text).join("\n\n"); return { id: s.id, title: s.title, screen: s.screen, when: s.when, covers: s.covers ?? [], shows: s.shows, ...(s.size === "phone" ? { phone: true } : {}), ...(a ? { approved: a } : {}), ...(b ? { built: b } : {}), ...(bad ? { problem: bad } : {}), ...(s.product.manual ? { manual: s.product.manual } : {}) }; }),
    flows: (r.flows ?? []).map((f: any) => ({ id: f.id, title: f.title, covers: f.covers ?? [], from: name(f.from), steps: f.steps.map((s: any) => `Click “${s.click}”. It leads to ${name(s.to)}.`) })), none: r.no_screen ?? [],
  };
}
/** The answer of an agent, which can have any shape until its checks ran. */
function diagnosisOf(x: any): Diagnosis { const t = (v: unknown) => (typeof v === "string" ? v : ""); return { cause: t(x.cause), who: t(x.who), file: t(x.where?.file), quote: t(x.where?.quote), path: t(x.test?.path), proof: t(x.test?.proof), sure: x.sure === true }; }
/** The check names every hidden test that failed, so the others passed. Without a result of the check nothing is said. */
function hiddenOf(r: any, last: GateResult | undefined): HiddenTest[] {
  const about = (id: string) => last?.remarks?.find((x) => new RegExp(`^Hidden test ${id}(?![\\w-])`).test(x.title)), list = r.hidden.scenarios as any[], sure = last?.outcome === "pass" || (last?.outcome === "fail" && list.some((s) => about(s.id)));
  return list.map((s) => { const told = last?.outcome === "fail" ? about(s.id) : undefined; return { id: s.id, title: s.title, covers: s.covers, steps: testInWords(s), ...(told ? { outcome: "fail", saw: told.text } : sure ? { outcome: "pass" } : {}) }; });
}
const filesOf = (v: Version) => readPatch(v.patch).map(linesOf);
/** What is different from the version before. Without lines, only the starting point moved. Nothing: this is the first version. */
const sinceOf = (all: Version[], x: Version): FileChange[] | undefined => { const old = beforeOf(all, x); return old && between(old.patch, x.patch).map((f) => ({ path: f.file, lines: f.lines.map((l) => `${l.kind === "add" ? "+" : "-"}${l.text}`), bare: true })); };

/** Splits the time of a run. What happened last ends the time before it: work, or waiting if a question was open. */
export function timesOf(run: string, events: Event[]): Record<string, [number, number]> {
  const out: Record<string, [number, number]> = {}, open = new Set<string>();
  events.forEach((e, i) => {
    const s = stageOf(e, run), before = events[i - 1];
    if (before && e.type !== "run.ended") { const t = (out[s] ??= [0, 0]); t[open.size ? 1 : 0] += (+e.at - +before.at) / 60_000; }
    const topic = String((e.data as any).topic ?? "");
    if (e.type === "waiting") open.add(topic);
    if (e.type === "decision.made" || e.type === "withdrawn") open.delete(topic);
  });
  delete out.run;
  return out;
}

/** The address is on the page only while it works. */
function previewOf({ row: p, about }: { row: Preview | null; about: string }): Run["preview"] {
  const state = !p || p.asked ? "starting" : p.state;
  return { state, about, ...(p && state === "ready" ? { url: p.url, closes: new Date(closesAt(p)).toISOString() } : {}), ...(p && (state === "failed" || state === "closed") ? { reason: p.reason } : {}) };
}

export function runOf(s: Seen, short: boolean, preview?: { row: Preview | null; about: string }, /** Of its product. */ releases?: Release[], saved: SavedKey[] = []): Run {
  /** The test key of an address in the plan, as a person should read it before approving. */
  const keyOf = (component: string, h: any): KeyAsked | null => {
    const c = s.d.products[s.row.product]?.components[component], k = h?.key && c ? readKey(c, h.key) : null; if (!k || "wrong" in k) return null;
    const { name, variable, header, requests, most } = k.key, state = saved.find((x) => x.name === name && x.address === h.name)?.state;
    return { name, variable, header, requests, most, command: keyCommand(s.row.product, name, String(h.name)), ...(state ? { state } : {}) };
  };
  const { v, d, events, row } = s, path = v.stations.map((x) => x.id);
  const at = v.stations.findLast((x) => x.state === "hold" || x.state === "now")?.id ?? v.stations.findLast((x) => x.entries.length)?.id ?? path[0] ?? "";
  const q = v.questions[0];
  // Next to an approval stands exactly what it covers, and nothing of another phase.
  const latest = q?.why === "approval" ? q.changes : [...new Map(v.versions.map((x) => [`${x.component} ${x.stage}`, x])).values()], newest = Math.max(0, ...latest.map((x) => +x.at)), many = Object.keys(d.products[row.product]?.components ?? {}).length > 1;
  // A result belongs to one version. What a check said about an older one is not shown next to the newest.
  const results: { stage: string; who: string; g: GateResult }[] = latest.flatMap((x) => { const { warnings, passed } = x.checks; return [...warnings, ...passed].map((g) => ({ stage: x.stage.split("@")[0]!, who: many ? `${x.component}: ` : "", g })); });
  const whole = new Map<string, Event>();
  for (const e of events) if (e.type === "gates.finished" && !(e.data as any).component && (!latest.length ? stageOf(e, row.id) === at : +e.at >= newest)) whole.set(stageOf(e, row.id), e);
  for (const [stage, e] of whole) for (const g of (e.data as any).results as GateResult[]) if (g.outcome !== "skipped") results.push({ stage, who: "", g });
  const hiddenLast = latest.flatMap((x) => [...x.checks.warnings, ...x.checks.passed]).findLast((g) => g.id === "hidden-tests");
  const pull = v.pulls.at(-1), asked = waits(events), extra = attemptsOf(events), times = timesOf(row.id, events);
  let requirements: Requirements | undefined, hidden: HiddenTest[] | undefined, broken: string | undefined;
  // An answer that failed its check can have any shape.
  const wanted = q?.requirements ?? v.requirements, plan = q?.plan ?? v.plan;
  if (wanted) try { requirements = requirementsOf(wanted); hidden = hiddenOf(wanted, hiddenLast); } catch { requirements = hidden = undefined; broken = JSON.stringify(wanted, null, 2); }
  let problems: Problem[] | undefined; const found = q?.problems ?? v.problems;
  if (found) try { problems = problemsOf(found, q?.problems ? null : v.chosen); } catch { broken ??= JSON.stringify(found, null, 2); }
  let design: Design | undefined; const drawn = q?.design ?? v.design;
  if (drawn) try {
    const hash = q?.design ? q.artifact : (events.findLast((e) => e.type === "agent.finished" && (e.data.artifact as any)?.type === "design")?.data.artifact as any).hash;
    design = designOf(drawn, (events.findLast((e) => e.type === "gates.finished" && e.data.artifact === hash)?.data.results as unknown as GateResult[] | undefined)?.find((g) => g.id === "prototype"), q?.design ? undefined : latest.flatMap((x) => [...x.checks.warnings, ...x.checks.passed]).findLast((g) => g.id === "design-match"));
  } catch { broken ??= JSON.stringify(drawn, null, 2); }
  let map: ProductMap | undefined; const mapped = q?.map ?? v.map;
  if (mapped) try { map = mapOf(mapped, v.told); } catch { broken ??= JSON.stringify(mapped, null, 2); }
  const question: Question | undefined = q && {
    kind: q.why !== "approval" ? "help" : problems && q.problems ? "problem" : design && q.design ? "design" : map && q.map ? "map" : q.plan ? "plan" : q.requirements ? (requirements ? "requirements" : "document") : q.document ? "document" : "change", version: q.artifact.slice(0, 12), since: day(q.since), ...(problems && q.problems ? { title: "Which problem should be solved?" } : {}), merges: q.merges, ...(q.live ? { live: q.live.map((x) => ({ ...x, first: !(releases ?? []).some((r) => r.component === x.component && r.environment === x.environment && r.state === "live") })) } : {}), more: v.questions.length - 1,
    topic: q.topic, artifact: q.artifact, why: q.why, answers: (q.exact ? q.allowed : q.allowed.filter((a) => a === "stop")) as Question["answers"],
    ...(q.why !== "approval" ? { reason: q.reason } : !q.exact ? { reason: "This page cannot show the exact version that waits, so it cannot be approved." } : {}),
  };
  const log: Entry[] = v.stations.flatMap((x) => x.entries.map((e): Entry => ({ at: day(e.at), stage: x.id, tone: e.tone === "note" ? "warn" : e.tone, text: e.text, ...(e.detail ? { detail: short ? cut(e.detail, 700) : e.detail } : {}), ...(e.cost ? { cost: e.cost } : {}), ...(e.link ? { link: e.link } : {}) })));
  const files = new Map(v.stations.flatMap((x) => x.entries.flatMap((e) => e.files.map((f) => [f.path, { f, e, stage: x.id }] as const))).reverse());
  const document = broken ?? ((q?.problems && problems) || (q?.design && design) || (q?.map && map) ? null : q?.document) ?? undefined, repairs = extra.reduce((n, a) => n + a.tries - 1, 0), outside = v.status.stopping && !q ? "The run is being stopped. What is going on is ended and its cost is counted. Nothing new begins." : v.saved ? "Your answer is saved. The engine takes it in a moment." : v.status.outside.join(". ");
  return {
    id: row.id, title: v.title === row.pipeline ? named(row.pipeline) : titleOf(v.title), request: v.title, product: row.product, flow: flowId(d, row.pipeline), path, state: v.status.stopping && !q ? "working" : v.status.state, ...(v.status.stopping ? { stopping: true } : {}), stage: at, started: day(v.started ?? row.created_at ?? new Date(0)), ...(v.ended ? { ended: day(v.ended) } : {}),
    costs: Object.fromEntries(v.stations.filter((x) => x.cost).map((x) => [x.id, x.cost])), paid: v.status.cost_usd, ...(v.status.cost_open ? { open: v.stations.filter((x) => x.open).map((x) => x.id) } : {}), times, waited: asked.reduce((n, w) => n + (w.to - w.from), 0) / 60_000, ...(repairs ? { repairs } : {}),
    ...(question ? { question } : {}), ...(preview ? { preview: previewOf(preview) } : {}), ...(requirements ? { requirements, hidden } : {}), ...(problems ? { problems } : {}), ...(design ? { design } : {}), ...(map ? { map } : {}), ...(document ? { document } : {}),
    ...(plan?.diagnosis ? { diagnosis: diagnosisOf(plan.diagnosis) } : {}),
    ...(plan ? { plan: plan.phases.map((p: any) => ({ name: p.name, changes: p.changes.map((c: any) => ({ component: c.component, task: c.task, ...(Object.keys(c.contracts ?? {}).length ? { contract: Object.entries(c.contracts).map(([k, x]) => `Changes ${k} (${x})`).join(", ") } : {}) })), packages: p.changes.flatMap((c: any) => c.packages ?? []), hosts: p.changes.flatMap((c: any) => (Array.isArray(c.hosts) ? c.hosts : []).map((h: any) => ({ component: String(c.component), name: String(h?.name), why: String(h?.why ?? ""), ...(keyOf(String(c.component), h) ? { key: keyOf(String(c.component), h)! } : {}) }))) })) } : {}),
    ...(results.length ? { checks: results.map(({ stage, who, g }) => ({ id: g.id, stage, name: who + (g.outcome === "pass" || g.outcome === "error" ? gateName(g.id) : doubt(g)), outcome: outcome(g), detail: short ? cut(g.detail ?? "", 200) : g.detail ?? "" })), remarks: results.flatMap(({ who, g }) => (g.remarks ?? []).map((r) => ({ title: who + r.title, text: r.text, ...(r.proven ? { proven: true } : {}), ...(r.state ? { state: r.state } : {}) }))) } : {}),
    ...(v.release && v.release.state !== "none" ? { release: { state: v.release.state, at: day(v.release.at), ...(v.release.reason ? { reason: short ? cut(v.release.reason, 200) : v.release.reason } : {}), parts: v.release.parts.map((p) => { const address = d.products[row.product]?.components[p.component]?.live?.public_url; return { component: p.component, environment: p.environment, ...(address ? { address } : {}), commit: p.commit, previous: p.previous }; }) } } : {}),
    ...(outside ? { outside } : {}), ...(v.status.detail && v.status.state !== "finished" ? { end: v.status.detail.replace(/\.$/, "") } : {}),
    ...(pull ? { pull: Number(pull.url.split("/").at(-1)) || undefined, pullUrl: pull.url } : {}), merged: events.some((e) => e.type === "effect.applied" && e.data.effect === "merge"),
    ...(short ? { short: true, log: log.sort((a, b) => a.at.localeCompare(b.at)).slice(-1) } : {
      log, changes: latest.length ? latest.map((x) => ({ component: x.component, version: x.version, title: x.title || x.component, summary: x.summary, files: filesOf(x), since: sinceOf(v.versions, x) })) : undefined,
      evidence: files.size ? [...files.values()].reverse().map(({ f, e, stage }) => ({ name: labelOfFile(f.name), stage, print: f.sha256.slice(0, 6), id: f.sha256.slice(0, 16), at: day(e.at), from: e.text, ...(f.name.endsWith(".png") ? { picture: true } : {}) })) : undefined,
    }),
  } as Run;
}

/** How often each piece of work was tried. What a fault of the factory ended was no try. */
function attemptsOf(events: Event[]): { stage: string; tries: number }[] {
  const all = new Map<string, { stage: string; tries: number }>();
  for (const e of events) if (e.type === "agent.finished" && !e.data.fault) { const k = `${e.key.split("#")[0]} ${e.data.component ?? ""}`, a = all.get(k) ?? { stage: String(e.data.stage ?? ""), tries: 0 }; a.tries++; all.set(k, a); }
  return [...all.values()];
}

const EFFECT: Record<string, string> = { "pull-request": "Opens a pull request", merge: "Merges this exact version", branch: "Saves it on a branch", live: "Puts it live, and goes back if it does not work" };
function flowOf(d: Definition, name: string, mine: Seen[]): Flow {
  const done = mine.filter((s) => s.v.ended), mean = (f: (s: Seen) => number) => (done.length ? done.reduce((n, s) => n + f(s), 0) / done.length : 0), times = new Map(done.map((s) => [s, timesOf(s.row.id, s.events)]));
  return { id: flowId(d, name), title: named(name), about: `The path “${name}” of the factory ${d.name}.`, icon: "flows", ended: done.length, starts: ["You start a run"], steps: d.pipelines[name]!.map((id) => {
    const s = d.stages[id]!, role = s.role ? d.roles[s.role] : undefined;
    return { id, name: named(id), role: role ? named(s.role!) : "No agent", model: role?.model ?? "", makes: named(s.output.replaceAll("_", " ")), budget: role?.budget_usd ?? 0, cost: mean((x) => x.v.stations.find((y) => y.id === id)?.cost ?? 0), minutes: mean((x) => times.get(x)![id]?.[0] ?? 0), ask: s.approval, gates: s.gates.map((g) => ({ name: gateName(g.id), level: g.level as Level })), ...(s.deploys ? { effect: EFFECT.live! } : s.effects.length ? { effect: s.effects.map((e) => EFFECT[e] ?? named(e)).join(", ") } : {}), ...(s.per === "component" ? { each: true } : {}), ...(s.repairs ? { back: s.repairs } : {}) };
  }) };
}

/** What is known about the live product. After a try that a person gave up, nothing is sure. */
function placeOfLive(product: string, component: string, rule: { environment: string; public_url?: string }, all: Release[]): NonNullable<Product["components"][number]["live"]> {
  const mine = all.filter((r) => r.product === product && r.component === component && r.environment === rule.environment), now = mine.find((r) => r.state === "live"), open = mine.find((r) => !r.ended_at), last = mine.find((r) => r.ended_at && r.state !== "dropped" && r.state !== "included");
  return { environment: rule.environment, ...(rule.public_url ? { address: rule.public_url } : {}), ...(now ? { commit: now.commit, run: now.run, since: day(now.ended_at!) } : {}), ...(open ? { open: { run: open.run, state: open.state } } : {}), ...(last?.state === "failed" ? { unsure: last.run } : {}) };
}

const COLOURS = ["#2563d9", "#b45309", "#177a43", "#7c3aed", "#be185d", "#0f766e"];
/** The first sentence, or the first line, of a text for agents. */
const first = (t: string) => { const l = t.trim().split("\n")[0]!.replace(/^#+\s*/, ""); return cut(l.match(/^.+?[.!?](?=\s|$)/)?.[0] ?? l, 160); };

/** Every product and path that can begin now. */
export const startsOf = (current: { version: string; d: Definition }[]): Live["starts"] => current.flatMap(({ version, d }) => Object.values(d.products).flatMap((p) => Object.entries(d.pipelines).filter(([name]) => !refusal(d, p.id, name)).map(([name, stages]) => ({ target: `${version} ${p.id} ${name}`, product: p.id, flow: flowId(d, name), askAt: d.limits.max_cost_usd, merges: stages.some((s) => d.stages[s]?.effects.includes("merge")) ? (p.merge?.by ?? "factory") : null, ...(outsideStage(d, name) ? { takes: d.stages[stages[0]!]!.output as "requirements" | "problems" } : {}) }))));

/** Puts the log, the factory files and the copied costs into the words of the page. It adds nothing that is not in them. */
export function liveOf(o: { now: Date; by: string; engine: boolean; seq: number; current: { version: string; d: Definition }[]; seen: Seen[]; costs: Cost[]; costsRead: Date | null; usage: Awaited<ReturnType<Store["usage"]>>; /** This month, for each product. */ spentBy?: Record<string, number>; lessons: Awaited<ReturnType<Store["lessons"]>>; releases?: Release[]; trials: Live["trials"] }): Live {
  // Trial runs repeat old work to measure a role. They are no work of a project, and only their money and their verdicts are shown.
  const seen = o.seen.filter((s) => !s.d.trial), tried = new Map(o.seen.filter((s) => s.d.trial).map((s) => [s.row.id, s.row.product])), newest = seen.toReversed(), current = o.current.map((x) => x.d), all = [...current, ...newest.map((s) => s.d)], main = all[0];
  const products = new Map<string, Product>(), flows = new Map<string, Flow>(), roles = new Map<string, Role>(), notes = new Map<string, Note>();
  // What an agent was really told, or not told, when a note was last looked at.
  const held = new Map<string, string>();
  for (const s of seen) for (const e of s.events) if (e.type === "agent.started") { const k = (e.data as any).knowledge; for (const id of k?.used ?? []) held.delete(id); for (const n of k?.left_out ?? []) held.set(n.id, `Not told to agents: ${n.reason}.`); }
  for (const d of all) {
    for (const p of Object.values(d.products)) if (!products.has(p.id)) products.set(p.id, {
      id: p.id, title: p.title.split(",")[0]!, about: p.title.includes(",") ? p.title.slice(p.title.indexOf(",") + 1).trim().replace(/^./, (c) => c.toUpperCase()) : p.origin === "new" ? "A new product" : "An existing product", color: COLOURS[products.size % COLOURS.length]!, budget: o.usage.limits.max_product_month_usd ?? null, askAt: d.limits.max_cost_usd,
      goal: { text: "", metric: "", unit: "", goal: 0, weeks: [] }, features: [], instructions: "", files: [], flows: Object.keys(d.pipelines).map((x) => flowId(d, x)),
      components: Object.entries(p.components).map(([id, c]) => ({ id, repository: c.repository, provides: c.provides, uses: c.uses, settings: Object.entries(c.env ?? {}).filter(([, x]) => !x.secret).map(([x]) => x), secrets: Object.entries(c.env ?? {}).filter(([, x]) => x.secret).map(([x]) => x), ...(c.live ? { live: placeOfLive(p.id, id, c.live, o.releases ?? []) } : {}) })),
    });
    for (const name of Object.keys(d.pipelines)) { const id = flowId(d, name); if (!flows.has(id)) flows.set(id, flowOf(d, name, seen.filter((s) => flowId(s.d, s.row.pipeline) === id))); }
    for (const [id, r] of Object.entries(d.roles)) if (!roles.has(id)) {
      const stages = Object.values(d.stages).filter((s) => s.role === id), work = seen.flatMap((s) => attemptsOf(s.events).filter((a) => s.d.stages[a.stage]?.role === id));
      roles.set(id, { id, stage: stages[0]?.id ?? "", does: first(r.text), model: r.model, budget: r.budget_usd, minutes: r.minutes, tools: r.tools, jobs: stages.length ? work.length : null, first: stages.length ? work.filter((a) => a.tries === 1).length : null });
    }
  }
  // Only the files in force say what agents are told now.
  for (const d of current) for (const n of d.knowledge) if (!notes.has(n.id)) { const title = first(n.text), late = n.review_by && n.review_by < day(o.now).slice(0, 10) ? "Not told to agents: past its review date." : held.get(n.id); notes.set(n.id, { id: n.id, product: n.product, title, text: cut(n.text.trim().replace(/^#+\s*/, "").slice(title.length).trim(), 600), source: n.sources.map((s) => s.path).join(", "), ...(late ? { held: late } : {}) }); }

  const known = o.seen.map((s) => ({ run: s.row, d: s.d, events: s.events })), product = new Map(seen.map((s) => [s.row.id, s.row.product])), at = monthCosts(day(o.now).slice(0, 7), o.costs, known, o.now);
  const months = at.months.map((m): MonthOf => { const x = m === at.month ? at : monthCosts(m, o.costs, known, o.now); return { month: m, usd: x.cost.usd, each: each(x, x.trials), other: x.other, trials: x.trials, products: x.products.map((p) => ({ id: p.id, usd: p.cost.usd, each: each(p), merged: p.merged, unknown: p.unknown, without: p.without, waited: p.waited / 60, trials: p.trials })) }; });
  const checks = new Map<string, CheckCount>(), overrides: Record<string, number> = {};
  for (const s of seen) for (const e of s.events) {
    if (e.type === "decision.made" && e.data.decision === "override") overrides[s.row.product] = (overrides[s.row.product] ?? 0) + 1;
    if (e.type === "gates.finished") for (const g of ranNow(e.data)) {
      if (g.outcome === "skipped") continue;
      const k = `${s.row.product} ${g.id}`, c = checks.get(k) ?? { product: s.row.product, name: gateName(g.id), ran: 0, stopped: 0, warned: 0, unsure: 0 }; checks.set(k, c);
      c.ran++; if (g.outcome === "error") c.unsure++; else if (g.outcome === "fail") { if (soft(g)) c.warned++; else c.stopped++; }
    }
  }
  return {
    at: day(o.now), by: o.by, seq: o.seq, engine: o.engine, places: o.usage.limits.max_sandboxes, working: o.usage.working, month: o.usage.limits.max_month_usd ?? null, spent: o.usage.spent, spentBy: o.spentBy ?? {}, costsRead: o.costsRead && day(o.costsRead),
    repairs: main?.limits.repair_rounds ?? null, hosts: [...new Set(current.flatMap((d) => d.allow_hosts ?? []))], github: main?.github ?? "https://github.com",
    runs: newest.map((s) => runOf(s, true)), projects: [...products.values()], flows: [...flows.values()], notes: [...notes.values()], roles: [...roles.values()],
    lessons: o.lessons.map((l) => ({ id: l.id, product: l.product, text: l.text, from: l.component ? `From work on ${l.component}` : "From the log", seen: Array.isArray(l.evidence.runs) ? l.evidence.runs.length : 1, ...(typeof l.evidence.run === "string" ? { run: l.evidence.run } : {}) })),
    paid: o.costs.map((c) => ({ run: product.has(c.run) ? c.run : "", day: c.day, product: product.get(c.run) ?? tried.get(c.run) ?? c.product, ...(tried.has(c.run) ? { trial: true as const } : {}), stage: c.stage, role: c.role, model: modelName(c.model), usd: c.usd, input: c.input, output: c.output, cached: c.cache_read })), months, checks: [...checks.values()], overrides, trials: o.trials,
    starts: startsOf(o.current),
  };
}
