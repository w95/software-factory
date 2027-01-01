import { useState } from "react";
import { Badge, type BadgeTone } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card, CardContent, CardFooter, CardHeader } from "../components/ui/card.tsx";
import { ColorPicker } from "../components/ui/color-picker.tsx";
import { EmptyState } from "../components/ui/empty-state.tsx";
import { FormField } from "../components/ui/form-field.tsx";
import { HoverCard } from "../components/ui/hover-card.tsx";
import { NumberInput } from "../components/ui/number-input.tsx";
import { TextField } from "../components/ui/text-field.tsx";
import { TipsPanel } from "../components/ui/tips-panel.tsx";
import { Tooltip } from "../components/ui/tooltip.tsx";
import { LineChart, Meter } from "../charts.tsx";
import { NOW } from "../data.ts";
import { askOf, Icon, Made, Page, Panel, plural, RunPeek, Section, StateBadge, Tile, Track } from "../parts.tsx";
import { addFeature, costOf, inOrder, ofLimit, setProject, spent, stageName, start, tell, useWorld, usd } from "../store.ts";
import { STAGES, type Feature, type Product, type Run, type When } from "../types.ts";
import { FaultList } from "./faults.tsx";
import { FlowPage, ProjectFlows } from "./flows.tsx";
import { Home } from "./home.tsx";
import { Inbox } from "./inbox.tsx";
import { Knowledge } from "./knowledge.tsx";
import { Metrics } from "./metrics.tsx";
import { Requests } from "./requests.tsx";
import { Runs } from "./runs.tsx";

const WEEKS = ["Nov 9", "Nov 16", "Nov 23", "Nov 30", "Dec 7", "Dec 14", "Dec 21", "Dec 28"];
const reached = (p: Product) => (p.goal.weeks.length ? `${p.goal.weeks.at(-1)}${p.goal.unit}` : "Not live yet");

export function Projects() {
  const { runs, projects, chats, live } = useWorld();
  return <Page title="Projects" lead="A project is a workspace for one product. Its chats, instructions, files, runs and budget stay together." action={<Button icon={<Icon name="plus" />} onClick={() => { location.hash = "projects/new"; }}>Add a project</Button>}>
    <div className="projects">{projects.map((p) => { const mine = runs.filter((r) => r.product === p.id), holds = mine.filter((r) => r.question).length, usdNow = spent(NOW.slice(0, 7), p.id); return <Card key={p.id} as="article" interactive>
      <CardHeader titleAs="h2" icon={<Tile project={p} size={36} />} title={<a href={`#projects/${p.id}`}>{p.title}</a>} description={p.about} action={holds ? <Badge tone="warning" dot>{`${holds} for you`}</Badge> : null} />
      <CardContent><dl className="project-facts"><div><dt>Goal<Made /></dt><dd>{p.goal.text}</dd></div>{p.goal.goal ? <div><dt>{p.goal.metric}</dt><dd><strong>{reached(p)}</strong> <span className="quiet">{p.goal.weeks.length ? "of" : "Goal:"} {p.goal.goal}{p.goal.unit}</span></dd></div> : null}</dl></CardContent>
      <CardFooter><span className="project-foot"><span>{mine.filter((r) => !r.ended).length} in work</span>{live ? <span>{plural(mine.length, "run")}</span> : <span>{plural(chats.filter((c) => c.product === p.id).length, "chat")}</span>}<span className="project-money">{p.budget ? <Meter part={usdNow / p.budget} label={ofLimit(usdNow, p.budget)} /> : <span />}{ofLimit(usdNow, p.budget)}{p.budget ? "" : " this month"}</span></span></CardFooter></Card>; })}</div>
  </Page>;
}

/** The name of something one component offers. Resting on it shows who offers and who uses it. */
function Offer({ name, product, tone }: { name: string; product: Product; tone?: BadgeTone }) {
  const by = product.components.find((c) => c.provides.includes(name)), used = product.components.filter((c) => c.uses.includes(name)).map((c) => c.id);
  return <HoverCard width={270} content={<div className="peek"><strong>{name}</strong><span>Offered by {by?.id ?? "nobody"}</span><span>{used.length ? `Used by ${used.join(" and ")}` : "No other service uses it"}</span><span className="quiet">{used.length ? "A change to it is built first, and its users are tested with it." : "A change to it breaks no other service."}</span></div>}><button type="button" className="offer"><Badge tone={tone}>{name}</Badge></button></HoverCard>;
}
const TIPS = [
  { id: "scan", title: "Scan more", description: "The mailer has no security scan yet.", action: "Turn on", doneLabel: "Prepared", primary: true, onAction: () => tell("A pull request for the factory’s files is prepared") },
  { id: "tests", title: "Test services together", description: "Orders and payments are only tested apart.", action: "Add a joint test", doneLabel: "Prepared", onAction: () => tell("A pull request for the factory’s files is prepared") },
];
/** What people use now, and whether a run stands in the way of the next one. */
function OnLive({ c }: { c: Product["components"][number] }) {
  const x = c.live; if (!x) return <span className="quiet">Not known to the factory</span>;
  return <>{x.open ? <p><Badge tone={x.open.state === "held" ? "danger" : "info"}>{x.open.state === "held" ? "Waits for your answer" : x.open.state === "rolling_back" ? "Going back" : "Going live"}</Badge> <a href={`#${x.open.run}`}>{x.open.state === "held" ? "Answer now, nothing else goes live before" : "Open the run"}</a></p> : x.unsure ? <p><Badge tone="danger">Unknown</Badge> <a href={`#${x.unsure}`}>This run was given up. Look at the product</a></p> : null}{x.commit ? <span>{x.address ? <a href={x.address} rel="noreferrer">{x.environment}</a> : x.environment}: <a href={`#${x.run}`}><code>{x.commit.slice(0, 12)}</code></a>{x.open || x.unsure ? <span className="quiet"> was the last that worked</span> : null}{x.address ? null : <span className="quiet"> No public address yet</span>}</span> : <span className="quiet">Nothing was put live in {x.environment} yet</span>}</>;
}
const Services = ({ p }: { p: Product }) => <><Panel><div className="scroll"><table className="table"><thead><tr><th>Service</th><th>Offers</th><th>Uses</th>{p.components.some((c) => c.live) ? <th>Live</th> : null}<th>Settings</th><th><Tooltip content="The factory's files hold names only. Values stay in the vault."><button type="button" className="hint">Secrets</button></Tooltip></th></tr></thead><tbody>{p.components.map((c) => <tr key={c.id}><th scope="row"><strong>{c.id}</strong><span className="quiet">{c.repository}</span></th><td>{c.provides.length ? c.provides.map((x) => <Offer key={x} name={x} product={p} tone="info" />) : <span className="quiet">Nothing</span>}</td><td>{c.uses.length ? c.uses.map((x) => <Offer key={x} name={x} product={p} />) : <span className="quiet">Nothing</span>}</td>{p.components.some((x) => x.live) ? <td><OnLive c={c} /></td> : null}<td>{c.settings.map((x) => <code key={x}>{x}</code>)}</td><td>{c.secrets.length ? c.secrets.map((x) => <code key={x}>{x}</code>) : <span className="quiet">None</span>}</td></tr>)}</tbody></table></div></Panel>{p.id === "shop" ? <div className="tips"><TipsPanel title="Make the factory better" tips={TIPS} /></div> : null}</>;

/** All nine stages, and what this project has in each of them now. */
const Cycle = ({ runs, stages }: { runs: Run[]; stages: readonly string[] }) => <ol className="cycle" aria-label="Where the work is">{stages.map((s) => { const mine = runs.filter((r) => !r.ended && r.stage === s && r.state !== "queued"); return <li key={s} className={mine.length ? "on" : undefined}><h3>{stageName(s)}</h3>{mine.map((r) => <RunPeek key={r.id} id={r.id} side="bottom"><a href={`#${r.id}`} className={r.question ? "hold" : "now"}>{r.title}</a></RunPeek>)}</li>; })}</ol>;

const WHENS: [When, string, string][] = [["now", "Now", "In work"], ["next", "Next", "Starts when a place is free"], ["later", "Later", "Ideas, no promise"], ["live", "Live", "People use it"]];
function Roadmap({ p }: { p: Product }) {
  const { runs } = useWorld(), [idea, setIdea] = useState(""), move = (f: Feature, when: When) => setProject(p.id, { features: p.features.map((x) => (x.id === f.id ? { ...x, when } : x)) });
  const begin = (f: Feature) => { const run = start(f.title, p.id, "feature"); setProject(p.id, { features: p.features.map((x) => (x.id === f.id ? { ...x, when: "now", run } : x)) }); };
  return <div className="board roadmap" role="region" aria-label="Roadmap" tabIndex={0}>{WHENS.map(([w, name, about]) => <section key={w}><h2>{name}</h2><p className="quiet none">{about}</p>{p.features.filter((f) => f.when === w).map((f) => { const run = runs.find((r) => r.id === f.run); return <article key={f.id} className="tile"><strong>{run ? <a href={`#${run.id}`}>{f.title}</a> : f.title}</strong><span className="quiet">{f.why}</span>{run && w === "now" ? <span className="tile-foot"><Track run={run} /><span className="quiet">{run.question ? askOf(run.question) : stageName(run.stage)}</span></span> : null}{run && w === "live" ? <span className="tile-foot"><StateBadge state={run.state} /><span className="quiet">{usd(costOf(run))}</span></span> : null}{!run ? <span className="tile-foot">{w === "later" ? <Button size="sm" variant="ghost" onClick={() => move(f, "next")}>Move to Next</Button> : <Button size="sm" variant="secondary" onClick={() => begin(f)}>Start</Button>}</span> : null}</article>; })}
    {w === "later" ? <form onSubmit={(e) => { e.preventDefault(); if (!idea.trim()) return; addFeature(p.id, { title: idea.trim(), why: "Your idea", when: "later" }); setIdea(""); }}><TextField aria-label="New idea" placeholder="Add an idea" value={idea} onChange={(e) => setIdea(e.target.value)} /></form> : null}</section>)}</div>;
}
const Own = ({ p, fixed }: { p: Product; /** The factory's files hold these numbers, so they cannot be changed here. */ fixed: boolean }) => <Panel className="pad narrow"><div className="form">{fixed ? <p className="outside">These come from the factory’s files. Change them there, then use “factory up”.</p> : null}<NumberInput disabled={fixed} label="Budget for a month" hint={p.budget === null ? "No limit is set for one project." : "No new run starts when it is used up. Attempts that have begun may finish."} prefix="$" min={1} max={5000} value={p.budget} onValueChange={(budget) => { if (budget) setProject(p.id, { budget }); }} /><NumberInput disabled={fixed} label="Ask me before a run costs more than" prefix="$" min={0.5} max={50} step={0.5} value={p.askAt} onValueChange={(askAt) => { if (askAt) setProject(p.id, { askAt }); }} />{fixed ? null : <FormField label="Colour"><ColorPicker label="Colour of the project" value={p.color} presets={["#2563d9", "#b45309", "#177a43", "#7c3aed", "#be185d", "#0f766e"]} onValueChange={(color) => setProject(p.id, { color })} /></FormField>}</div></Panel>;

/** One project. It works like a room of its own: every page in it shows this project only. */
export function ProjectPage({ id, part, more }: { id: string; part?: string; more?: string }) {
  const { runs, projects, flows, live } = useWorld(), p = projects.find((x) => x.id === id);
  if (!p) return <EmptyState title="There is no project with that name" action={<Button variant="secondary" onClick={() => { location.hash = "projects"; }}>All projects</Button>} />;
  switch (part) {
    case "inbox": return <Inbox project={id} />;
    case "roadmap": return <Page title="Roadmap" made lead={p.goal.text}><Panel className="pad"><LineChart label={p.goal.metric} unit={p.goal.unit} goal={p.goal.goal} points={p.goal.weeks.map((y, i) => ({ x: live ? `Week ${i + 1}` : WEEKS[i]!, y }))} /></Panel><Section title="Where the work is"><Cycle runs={runs.filter((r) => r.product === id)} stages={live ? inOrder([...flows.filter((f) => p.flows.includes(f.id)).map((f) => f.steps.map((s) => s.id)), ...runs.filter((r) => r.product === id && !r.ended).map((r) => r.path ?? [])]) : STAGES} /></Section><Section title="What comes when" made><Roadmap p={p} /></Section></Page>;
    case "requests": return <Requests product={id} />;
    case "runs": return <Runs product={id} />;
    case "faults": return <FaultList product={id} />;
    case "flows": return more ? <FlowPage id={more} project={id} /> : <ProjectFlows p={p} />;
    case "knowledge": return <Knowledge project={id} />;
    case "metrics": return <Metrics tab={more} project={id} inside />;
    case "services": return <Page title="Services" lead="The code of this project. The factory uses this to work out what a change can break and what must go first."><Services p={p} /></Page>;
    case "settings": return <Page title="Project settings" lead="They count for this project only."><Own p={p} fixed={!!live} /></Page>;
    default: return <Home p={p} />;
  }
}
