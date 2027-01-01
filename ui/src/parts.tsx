import type { ReactElement, ReactNode } from "react";
import { Badge, type BadgeTone } from "./components/ui/badge.tsx";
import { ContextMenu } from "./components/ui/context-menu.tsx";
import { HoverCard } from "./components/ui/hover-card.tsx";
import { Spinner } from "./components/ui/spinner.tsx";
import { ago, costIn, productOf, runWith, since, stageName, tell, usd, useWorld } from "./store.ts";
import { pathOf } from "./flows.ts";
import { Tooltip } from "./components/ui/tooltip.tsx";
import type { Outcome, Product, Question, Run, Stage, State } from "./types.ts";

const PATHS: Record<string, string> = {
  faults: "M12 4l9 16H3zM12 10v4M12 17v.5", chat: "M4 5h16v12H10l-5 4v-4H4z", inbox: "M4 13V5h16v8M4 13v6h16v-6h-5l-1.500 3h-3L9 13z", projects: "M3 6h6l2 2h10v11H3z", flows: "M5 4h6v5H5zM13 15h6v5h-6zM8 9v5a3 3 0 0 0 3 3h2", agents: "M6 9h12v9H6zM12 9V5M9.500 13v1M14.500 13v1M3 12v3M21 12v3", knowledge: "M5 4h10a4 4 0 0 1 4 4v12H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11", metrics: "M4 20V10M10 20V4M16 20v-7M21 20H3", send: "M12 19V5m-6 6 6-6 6 6", up: "M12 19V5m-6 6 6-6 6 6", down: "M12 5v14m6-6-6 6-6-6", fold: "m6 9 6 6 6-6", trash: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13", orbit: "M12 3a9 9 0 1 0 9 9M21 5v5h-5M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6", clock: "M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18", target: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8", clip: "m8 12 6-6a3.500 3.500 0 0 1 5 5l-8 8a5.500 5.500 0 0 1-8-8l7-7", back: "M19 12H5m5-5-5 5 5 5", play: "M8 5v14l11-7z", panel: "M4 5h16v14H4zM10 5v14",
  requests: "M12 3v10m-4-4 4 4 4-4M4 14v6h16v-6",
  edit: "m4 20 1-4L16 5l3 3L8 19zM14 7l3 3", swap: "m8 9 4-4 4 4M8 15l4 4 4-4",
  home: "M3 11 12 4l9 7M5.5 9.5V20h13V9.5", runs: "M4 6h10M4 12h16M4 18h7", products: "M12 3 4 7v10l8 4 8-4V7zM4 7l8 4 8-4M12 11v10", lessons: "M5 4h10a4 4 0 0 1 4 4v12H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11",
  costs: "M4 20V10M10 20V4M16 20v-7M21 20H3", factory: "M3 20V10l6 4v-4l6 4V5h5v15z", plus: "M12 5v14M5 12h14", check: "m5 12.5 4.5 4.5L19 7.5", cross: "M6 6l12 12M18 6 6 18", alert: "M12 8v5M12 16.5v.01M12 3 2.5 20h19z",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 4.500v5M9 14.500v5", filter: "M4 6h16M7 12h10M10 18h4", moon: "M20 14A8 8 0 1 1 10 4a6.500 6.500 0 0 0 10 10", copy: "M9 9h11v11H9zM5 15H4V4h11v1", comment: "M4 5h16v11H9l-5 4z", bolt: "M13 3 5 14h6l-1 7 8-11h-6z", box: "M4 5h16v14H4zM4 10h16",
  hand: "M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18", dots: "M5 12h.01M12 12h.01M19 12h.01", file: "M6 3h8l4 4v14H6zM14 3v4h4", folder: "M3 6h6l2 2h10v11H3z", search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14m5 12 4 4",
  pull: "M6 9v12M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6m12 6V9a3 3 0 0 0-3-3h-3m6 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6", lock: "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3", person: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8m-7 8c1-4 4-5.5 7-5.5s6 1.500 7 5.500", arrow: "M5 12h14m-5-5 5 5-5 5", stop: "M7 7h10v10H7z",
};
export const Icon = ({ name, size = 16 }: { name: string; size?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={name === "dots" ? 3 : 1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>;

const STATE: Record<State, { tone: BadgeTone; text: string }> = { waiting: { tone: "warning", text: "Waits for you" }, working: { tone: "info", text: "Working" }, queued: { tone: "neutral", text: "In the queue" }, finished: { tone: "success", text: "Done" }, stopped: { tone: "neutral", text: "Stopped" }, failed: { tone: "danger", text: "Failed" } };
export const stateName = (s: State) => STATE[s].text;
export const StateBadge = ({ state, size }: { state: State; size?: "sm" | "md" }) => <Badge tone={STATE[state].tone} size={size} live={state === "working"} dot={state === "waiting"}>{STATE[state].text}</Badge>;

export type Place = "done" | "now" | "hold" | "bad" | "later";
export function placeOf(r: Run, s: Stage): Place {
  const path = pathOf(r), at = path.indexOf(r.stage), i = path.indexOf(s);
  if (r.state === "finished" || i < at) return "done";
  if (i > at) return "later";
  return r.state === "waiting" ? "hold" : r.state === "working" ? "now" : r.state === "queued" ? "later" : "bad";
}
const IN_WORDS: Record<Place, string> = { done: "done", now: "in work", hold: "waits for you", bad: "ended here", later: "not started" };

/** The way through the factory: one short bar for each stage of its flow. */
export const Track = ({ run }: { run: Run }) => <span className="track" role="img" aria-label={`${stageName(run.stage)}: ${IN_WORDS[placeOf(run, run.stage)]}`}>{pathOf(run).map((s) => <i key={s} className={placeOf(run, s)} />)}</span>;
export const Route = ({ run }: { run: Run }) => <ol className="route" aria-label="Where it is">{pathOf(run).map((s) => { const p = placeOf(run, s); return <li key={s} className={p} aria-current={p === "hold" || p === "now" ? "step" : undefined}><i /><strong>{stageName(s)}</strong><span>{run.open?.includes(s) ? (run.costs[s] ? `${usd(run.costs[s])} or more` : "Cost not known yet") : run.costs[s] ? usd(run.costs[s]) : p === "done" ? "No cost" : IN_WORDS[p]}</span></li>; })}</ol>;

export const askOf = (q: Question) => (q.kind === "problem" ? "Choose a problem" : q.kind === "map" ? "Approve the map" : q.kind === "design" ? "Approve the design" : q.kind === "result" ? "Did it help?" : q.kind === "requirements" ? "Approve the requirements" : q.kind === "plan" ? "Approve the plan" : q.kind === "change" ? "Approve the change" : q.kind === "document" ? "Approve the result" : q.why === "rollback failed" ? "The product may be down" : q.why === "release failed" ? "The live version did not pass" : q.why === "release unclear" ? "The live version could not be checked" : q.why === "rolled back" ? "The change was taken back" : q.why === "release" || q.why === "release blocked" ? "Put it live" : "Needs your help");
/** One line about what a run does right now. */
export const nowOf = (r: Run) => (r.question ? askOf(r.question) : r.state === "queued" ? "Waits for a free place" : r.state === "working" ? `${stageName(r.stage)}${r.workers ? `, ${plural(r.workers.length, "agent")}` : ""}` : r.state === "waiting" ? "Your answer is saved" : r.state === "finished" ? (r.pull ? `Pull request ${r.pull}` : "Finished") : (r.end ?? ""));

export const Row = ({ run }: { run: Run }) => <li><a className="row" href={`#${run.id}`}><span className="row-main"><strong>{run.title}</strong><span className="quiet"><span className="of">{productOf(run.product).title}{nowOf(run) ? " · " : ""}</span>{nowOf(run)}</span></span><Track run={run} /><span className="row-end"><StateBadge state={run.state} />{run.state === "working" ? <Spinner size={13} /> : null}</span><span className="row-num">{costIn(run)}</span><span className="row-num quiet">{ago(run.question?.since ?? run.ended ?? run.started)}</span></a></li>;

const MARK: Record<Outcome, { icon: string; text: string }> = { pass: { icon: "check", text: "Passed" }, warn: { icon: "alert", text: "Read this" }, fail: { icon: "cross", text: "Failed" }, error: { icon: "alert", text: "Could not check" } };
export const Mark = ({ outcome }: { outcome: Outcome }) => <span className={`mark ${outcome}`} title={MARK[outcome].text}><Icon name={MARK[outcome].icon} size={13} /><span className="only-read">{MARK[outcome].text}</span></span>;

/** Stands on every part that the real factory has no data for. The preview says it once for everything. */
export const Made = () => (useWorld().live ? <Tooltip content="The factory has no data for this yet. What you see is made up, and changes here are not saved."><button type="button" className="example">Example</button></Tooltip> : null);
export const Page = ({ title, lead, action, made, children }: { title: ReactNode; lead?: ReactNode; action?: ReactNode; made?: boolean; children: ReactNode }) => <><header className="head"><div><h1>{title}{made ? <Made /> : null}</h1>{lead ? <p className="quiet">{lead}</p> : null}</div>{action}</header>{children}</>;
export const Section = ({ title, end, made, children }: { title: string; end?: ReactNode; made?: boolean; children: ReactNode }) => <section className="section"><div className="section-head"><h2>{title}{made ? <Made /> : null}</h2>{end}</div>{children}</section>;
export const Panel = ({ children, className = "" }: { children: ReactNode; className?: string }) => <div className={`panel ${className}`}>{children}</div>;
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A list of runs. A right click, a long press or Shift F10 on a row opens its menu. */
export const RunRows = ({ runs }: { runs: Run[] }) => <Panel><ContextMenu aria-label="Run" items={(target) => {
  const id = target.closest("a.row")?.getAttribute("href")?.slice(1), run = runs.find((r) => r.id === id);
  return run ? [{ label: "Open", icon: <Icon name="arrow" />, onSelect: () => { location.hash = run.id; } }, { label: "Copy the name", icon: <Icon name="copy" />, onSelect: () => { void navigator.clipboard?.writeText(run.title); tell("Copied"); } }, { label: "All runs of this project", icon: <Icon name="products" />, divider: true, onSelect: () => { location.hash = `projects/${run.product}/runs`; } }] : [];
}}><ul className="rows">{runs.map((r) => <Row key={r.id} run={r} />)}</ul></ContextMenu></Panel>;
/** A link to a run that shows a preview when the pointer rests on it. */
export function RunPeek({ id, side, children }: { id: string; side?: "right" | "bottom"; children: ReactElement }) {
  useWorld(); const run = runWith(id), last = run?.log.at(-1);
  return run ? <HoverCard side={side} width={290} content={<div className="peek"><strong>{run.title}</strong><span className="quiet">{[productOf(run.product).title, nowOf(run)].filter(Boolean).join(" · ")}</span><Track run={run} />{last ? <span>Last: {last.text}</span> : null}<span className="quiet">{costIn(run)}, {ago(run.ended ?? run.started)}</span></div>}>{children}</HoverCard> : children;
}

/** The coloured tile of a project. */
export const Tile = ({ project, size = 28 }: { project: Product; size?: number }) => <span className="tile-mark" style={{ background: project.color, width: size, height: size, fontSize: size * 0.42 }} aria-hidden="true">{project.title.split(" ").map((w) => w[0]).join("")}</span>;

/** What a person needs to know before opening it. */
export const whyOf = (r: Run) => {
  const q = r.question!, warnings = (r.checks ?? []).filter((c) => c.outcome !== "pass").length + (r.remarks?.length ?? 0);
  if (q.kind === "problem") return `${plural(r.problems!.length, "problem")} with their sources. You pick the one to solve.`;
  if (q.kind === "map") return `${plural(r.map!.parts.length, "component")}, ${plural(r.map!.unknown.length, "thing")} not known.${warnings ? ` ${plural(warnings, "thing")} to read first.` : ""}`;
  if (q.kind === "design") return `${r.design ? plural(r.design.states.length, "picture") : plural(r.sketches!.length, "screen")} to look at. Nothing is built yet.`;
  if (q.kind === "result") return `${r.result!.now}${r.result!.unit} reached, ${r.result!.goal}${r.result!.unit} was the goal.`;
  if (q.kind === "help") return q.title ?? q.reason;
  if (q.kind === "document") return "A result to read. Nothing goes on without you.";
  if (q.kind === "requirements") return `${plural(r.requirements!.acceptance.length, "requirement")} and ${plural(r.hidden!.length, "hidden test")}. Nothing is built yet.`;
  if (q.kind === "plan") return `${plural(r.plan!.length, "phase")}, ${plural(r.plan!.flatMap((p) => p.changes).length, "service")}.`;
  const then = q.merges === "person" ? "After your approval, somebody merges it on GitHub." : q.merges === null ? "Nothing goes on without you." : "Your approval merges it.";
  return `${q.merges === undefined ? "All blocking checks passed. " : ""}${warnings ? `${plural(warnings, "thing")} to read first.` : ""} ${then}`;
};
export const HoldCard = ({ run: r }: { run: Run }) => <a href={`#${r.id}`} className={r.question!.kind === "help" ? "hold-card help" : "hold-card"}><span className="hold-ask">{askOf(r.question!)}</span><strong>{r.title}</strong><span className="hold-why">{whyOf(r)}</span><span className="hold-foot"><Track run={r} /><span className="of">{productOf(r.product).title}</span><span>{costIn(r)}</span><span>Waiting {since(r.question!.since)}</span></span></a>;
