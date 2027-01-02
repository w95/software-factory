import { hashOf } from "../engine/hash.ts";
import { designForPeople } from "../quality/design.mjs";
import { MAP } from "../engine/survey.ts";
import { mapInWords } from "../quality/map.mjs";
import { problemsInWords } from "../quality/problems.mjs";
import { NOT_COUNTED, statusOf, toRead, unsure, type Counted, type Status, type Waiting } from "../engine/status.ts";
import type { Event, Run } from "../engine/store.ts";
import type { Definition, Evidence, GateResult, ReleasePart } from "../engine/types.ts";
import { labelOf } from "../runner/label.ts";
import { touchesData } from "../releases/data.ts";
import { readPatch } from "./diff.ts";

export interface Version { component: string; version: string; title: string; summary: string; patch: string; stage: string; at: Date; checks: ReturnType<typeof toRead>; }
export interface Entry { at: Date; tone: "work" | "pass" | "fail" | "note" | "hold" | "person" | "effect"; text: string; detail: string; link: string; cost: number | null; seconds: number | null; files: Evidence[]; }
export interface Station { id: string; state: "done" | "now" | "hold" | "later"; entries: Entry[]; cost: number; /** A part of its cost is not known yet. */ open?: boolean; }
export interface Question extends Waiting { /** What is being decided. */ plan: any | null; requirements: any | null; /** What research found. */ problems?: any; /** A design with its prototype. */ design?: any; /** The map of an existing product. */ map?: any; document: string | null; changes: Version[]; /** The page shows exactly what the answer is about. If not, no approval is offered. */ exact: boolean; merges: "factory" | "person" | null; /** Where the approval of a merge also puts it live. */ live?: Going[]; }
/** "data": files of this change that change stored data. */
export interface Going { component: string; environment: string; /** Only an address that people can open. */ address?: string; data: string[]; }
/** The newest try of this run to put its change live. "state" is the one of the table, or "none" if the product is live nowhere. */
export interface Released { state: string; reason: string; at: Date; parts: ReleasePart[]; }
export interface RunView { run: Run; title: string; product: string; status: Status; started: Date | null; ended: Date | null; stations: Station[]; questions: Question[]; files: Evidence[]; pulls: { url: string; merged: boolean }[]; versions: Version[]; plan: any | null; requirements: any | null; /** The newest result of research, and the problem that a person chose from it. */ problems: any | null; chosen: string | null; map: any | null; release: Released | null; /** What a person told the surveyor before the map. Empty if nothing. */ told: string; /** The newest design. */ design: any | null; /** An answer was given and the engine has not taken it yet. */ saved: boolean; }

const NAMES: Record<string, string> = { "problems-valid": "The problems are complete", "map-valid": "The map is complete", "map-tried": "The map fits the code, and its tests run", sources: "Every source opens and has its quote", "requirements-valid": "The requirements are complete", "hidden-tests": "Hidden tests", "repeats-fault": "A test repeats the fault", "fault-gone": "The fault is gone", "design-valid": "The design is complete", prototype: "The prototype works", "design-match": "Built as approved", "plan-valid": "The plan fits the product", "safe-order": "The order is safe", "env-declared": "No undeclared settings", "pipeline-files": "CI files are untouched", "pull-request": "Pull request is ready", "main-branch": "The main branch still works", "live-version": "The right version is live", "live-tests": "Hidden tests on the live product", "works-together": "Parts work together", "tests-kept": "Existing tests are kept", security: "No new security problem", "security-scan": "No new security problem", review: "Read by a second agent", packages: "Only approved packages" };
export const gateName = (id: string) => NAMES[id] ?? id.replaceAll("-", " ").replace(/^./, (c) => c.toUpperCase());

const RELEASED: Record<string, [Entry["tone"], string]> = {
  deploying: ["work", "Began to put the change live"], rolling_back: ["fail", "Going back to the version from before"], held: ["hold", "Stopped and asked"], live: ["pass", "The change is live"], included: ["pass", "It was live already, with a newer change"], rolled_back: ["fail", "The change was taken back"],
  failed: ["fail", "Nobody knows what is live now"], dropped: ["note", "The change was not put live"], none: ["note", "Nothing was put live"],
};
const DOUBTS: Record<string, string> = { "tests-kept": "Tests that were there before have changed", review: "No second agent read this version" };
/** How a check is called when it did not pass but does not stop the work either. */
export const doubt = (g: GateResult) => (g.id === "review" && /^The independent review (is not finished|brought no result|did not happen: the (budget of|agent did not finish in))/.test(g.detail) ? "The second agent did not finish" : undefined) ?? DOUBTS[g.level === "warn" || g.level === "record" ? g.id : ""] ?? `${gateName(g.id)}: not passed`;

/** The checks that this round really ran. After an acceptance the log repeats the results from before next to them. */
export const ranNow = (x: any): GateResult[] => ((x.results ?? []) as GateResult[]).filter((g) => !x.ran || x.ran.includes(g.id));

/** The version of the same work before this one. */
export const beforeOf = (all: Version[], x: Version): Version | undefined => { const phase = (v: Version) => v.stage.match(/@(\d+)/)?.[1] ?? "1", mine = all.filter((v) => v.component === x.component && phase(v) === phase(x)); return mine[mine.indexOf(x) - 1]; };

/** Turns the log into what a person needs to see. Nothing is remembered between two pages. */
export function viewOf(run: Run, d: Definition, events: Event[], counted: Counted = NOT_COUNTED): RunView {
  const status = statusOf(events, counted), stations = (d.pipelines[run.pipeline] ?? []).map((id): Station => ({ id, state: "later", entries: [], cost: 0 })), by = new Map(stations.map((s) => [s.id, s]));
  const versions: Version[] = [], files = new Map<string, Evidence>(), pulls = new Map<string, boolean>(), started = new Map<string, Date>(), told = new Set<string>();
  let plan: any = null, requirements: any = null, problems: any = null, design: any = null, chosen: string | null = null, map: any = null, release: Released | null = null, last = -1;
  const documents = new Map<string, any>(), asked = (d.features[run.feature] as any)?.asked_by;
  for (const e of events) {
    const x = e.data as any, key = e.key.startsWith(`${run.id}/`) ? e.key.slice(run.id.length + 1) : e.key, id = x.stage ?? (x.topic ?? key).split(/[@#/:]/)[0], s = by.get(id);
    // It belongs to the run and not to a stage, so it stands where the work was.
    if (e.type === "stop.asked") (stations[last] ?? stations[0])?.entries.push({ at: e.at, tone: "person", text: `${x.by} asked to stop the run`, detail: "", link: "", cost: null, seconds: null, files: [] });
    // A run that the page started does not say so. One that came another way does.
    if (e.type === "run.started" && typeof asked === "string") stations[0]?.entries.push({ at: e.at, tone: "person", text: `Started by ${asked}`, detail: "", link: "", cost: null, seconds: null, files: [] });
    if (!s) continue;
    last = Math.max(last, stations.indexOf(s));
    const many = Object.keys(d.products[run.product]?.components ?? {}).length > 1, who = many && x.component ? `${x.component}: ` : "";
    const add = (tone: Entry["tone"], text: string, o: Partial<Entry> = {}) => s.entries.push({ at: e.at, tone, text: who + text, detail: "", link: "", cost: null, seconds: null, files: [], ...o });
    const place = key.replace(/:[^:]*$/, "");
    if (e.type === "agent.started") started.set(place, e.at);
    if (e.type === "agent.finished") {
      const own = (x.evidence ?? []) as Evidence[], body = x.artifact?.body; own.forEach((f) => files.set(f.path, f)); const open = unsure(e, x, counted), cost = Math.max(x.cost_usd, counted.attempts.get(labelOf(`${run.id}/${place}`)) ?? 0); s.cost += cost; if (open) s.open = true;
      add(x.fault || x.stopped ? "note" : x.error ? "fail" : "work", x.stopped ? "The agent was stopped" : x.fault ? "A fault of the factory stopped the agent" : x.error ? "The agent could not finish" : body?.patch ? "The agent wrote a change" : "The agent finished", { detail: [x.error, open ? "Its cost is not known yet." : ""].filter(Boolean).join("\n\n"), cost: open ? null : cost, seconds: started.has(place) ? (+e.at - +started.get(place)!) / 1000 : null, files: own });
      if (x.artifact) documents.set(x.artifact.hash, x.artifact);
      if (body?.phases) plan = body;
      if (x.artifact?.type === "requirements") requirements = body;
      if (x.artifact?.type === "problems") problems = body;
      if (x.artifact?.type === "design") design = body;
      if (x.artifact?.type === MAP) map = body;
      if (typeof body?.version === "string") versions.push({ component: x.component, version: body.version, title: body.title ?? "", summary: body.summary ?? "", patch: String(body.patch ?? ""), stage: key.split("#")[0]!, at: e.at, checks: toRead(events, x.artifact.hash) });
    }
    if (e.type === "gates.finished") for (const g of ranNow(x)) {
      g.evidence.forEach((f) => files.set(f.path, f));
      const open = unsure(e, g, counted); s.cost += g.cost_usd ?? 0; if (open) s.open = true; const more = (g.remarks ?? []).map((r) => `${r.title}${r.proven ? " (proven, but rare)" : ""}\n${r.text}`).join("\n\n");
      if (g.outcome === "skipped") continue;
      const late = x.accepted?.length ? "After the failure was accepted. " : "";
      add(g.outcome === "pass" ? "pass" : g.level === "warn" || g.level === "record" ? "note" : "fail", g.outcome !== "pass" && (g.level === "warn" || g.level === "record") ? late + doubt(g) : late + gateName(g.id) + (g.fault ? ": could not be checked" : ""), { detail: [g.detail, more, open ? "Its cost is not known yet." : ""].filter(Boolean).join("\n\n"), files: g.evidence, cost: g.cost_usd ?? null });
    }
    if (e.type === "waiting") add("hold", x.why === "approval" ? "Waited for a decision" : "Stopped and asked", { detail: x.why === "approval" ? "" : x.reason });
    if (e.type === "decision.made" && x.decision === "pick") chosen = x.choice;
    if (e.type === "decision.made") add("person", x.decision === "pick" ? `${x.by} chose the problem ${x.choice}` : `${x.by} answered: ${x.decision}`, { detail: [x.note, x.opens?.length ? `Opened for this run only:\n${x.opens.map((h: any) => `${h.name} for ${h.component}${h.key ? `, with the test key ${h.key.name} for ${h.key.requests.join(", ")}` : ""}: ${h.why}`).join("\n")}` : ""].filter(Boolean).join("\n\n") });
    if (e.type === "withdrawn") add("fail", "The question was taken back", { detail: x.reason });
    if (e.type === "effect.applied") {
      const url = typeof x.result?.url === "string" && /^https?:\/\//.test(x.result.url) ? x.result.url : "";
      if (url && !["deploy", "rollback"].includes(x.effect)) pulls.set(url, x.effect === "merge" || (pulls.get(url) ?? false));
      add("effect", x.effect === "pull-request" && (url || !x.result?.branch) ? (told.has(url) ? "Pull request updated" : "Pull request opened") : x.effect === "merge" ? `Merged${x.result?.by ? ` by ${x.result.by}` : ""}` : x.result?.branch ? `Saved on branch ${x.result?.branch}` : x.effect === "deploy" ? `Asked the product's pipeline to put ${String(x.result?.commit).slice(0, 12)} live` : x.effect === "rollback" ? `Asked the product's pipeline to go back to ${String(x.result?.commit).slice(0, 12)}` : `Done: ${x.effect}`, { link: url }); told.add(url);
    }
    if (["release.begun", "release.held", "release.undoing", "release.ended"].includes(e.type)) {
      const state = e.type === "release.begun" ? "deploying" : String(x.state), parts = (x.parts ?? []) as ReleasePart[], where = parts.map((p) => `${p.component} ${p.commit.slice(0, 12)} in ${p.environment}`).join(", "), said = RELEASED[state];
      release = { state, reason: x.reason ?? "", at: e.at, parts };
      if (said && state !== "held") add(said[0], said[1], { detail: [state === "deploying" || state === "live" ? where : "", x.reason ?? ""].filter(Boolean).join("\n\n") });
    }
    if (e.type === "effect.failed") add("fail", `Could not do: ${x.effect}`, { detail: x.detail });
  }
  const over = ["finished", "stopped", "failed"].includes(status.state), holds = new Set(status.waiting.map((w) => w.topic.split(/[@#/]/)[0] === run.id ? w.topic.split("/")[1]!.split(/[@#]/)[0] : w.topic.split(/[@#/]/)[0]));
  stations.forEach((s, i) => { s.state = holds.has(s.id) ? "hold" : status.state === "finished" || i < last ? "done" : i === last ? (over ? "done" : "now") : "later"; });
  return {
    run, status, saved: false, stations, versions, plan, requirements, problems, chosen, design, map, told: toldOf(d, run), release, product: d.products[run.product]?.title ?? run.product, title: String((d.features[run.feature] as any)?.title ?? run.pipeline),
    started: events[0]?.at ?? null, ended: over ? events.at(-1)!.at : null, files: [...files.values()], pulls: [...pulls].map(([url, merged]) => ({ url, merged })),
    questions: status.waiting.map((w) => question(w, d, run, plan, versions, documents)),
  };
}

/** What a person told the surveyor before this run, from the version of the factory that the run started with. */
const toldOf = (d: Definition, run: Run) => d.products[run.product]?.survey?.about ?? "";

function question(w: Waiting, d: Definition, run: Run, plan: any, versions: Version[], documents: Map<string, any>): Question {
  const made = documents.get(w.artifact), base = { ...w, plan: null, requirements: null, document: null, changes: [], merges: null, exact: true };
  if (made?.body.phases) return { ...base, plan: made.body };
  if (made?.type === "requirements") return { ...base, requirements: made.body };
  if (made?.type === "problems") return { ...base, problems: made.body, document: problemsInWords(made.body) };
  if (made?.type === "design") return { ...base, design: made.body, document: designForPeople(made.body) };
  if (made?.type === MAP) return { ...base, map: made.body, document: mapInWords(made.body, toldOf(d, run)) };
  if (made && typeof made.body.version !== "string") return { ...base, document: made.body.document ?? JSON.stringify(made.body, null, 2) };
  const at = Number(w.topic.match(/@(\d+)/)?.[1] ?? 1), phase = plan?.phases?.[at - 1], mine = versions.filter((v) => Number(v.stage.match(/@(\d+)/)?.[1] ?? 1) === at);
  if (made) { const own = mine.filter((v) => v.component === versions.find((x) => x.version === made.body.version)?.component); return { ...base, changes: own.slice(-1) }; }
  const parts = ((phase?.changes ?? []) as { component: string }[]).map((c) => mine.filter((v) => v.component === c.component)), changes = parts.flatMap((p) => p.slice(-1));
  // The same calculation as in the engine: if it gives another result, the page does not show what would be approved.
  const shown = hashOf({ type: "change_set", body: { phase: phase?.name, versions: Object.fromEntries(changes.map((c) => [c.component, c.version])) } });
  const stage = d.stages[w.topic.split(/[@#/]/)[0]!], path = d.pipelines[run.pipeline] ?? [], after = stage?.effects.includes("merge") && path.slice(path.indexOf(stage.id) + 1).some((id) => d.stages[id]?.deploys);
  const live = after ? changes.flatMap((v): Going[] => { const c = d.products[run.product]?.components[v.component]; return c?.live ? [{ component: v.component, environment: c.live.environment, ...(c.live.public_url ? { address: c.live.public_url } : {}), data: touchesData(c.live, c.path, readPatch(v.patch).map((f) => f.name)) }] : []; }) : [];
  return { ...(live.length ? { live } : {}), ...base, changes, exact: !w.artifact || shown === w.artifact, merges: stage?.effects.includes("merge") ? d.products[run.product]?.merge?.by ?? "factory" : null };
}
