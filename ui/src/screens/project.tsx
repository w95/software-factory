import { useState } from "react";
import { Badge, type BadgeTone } from "../components/ui/badge.tsx";
import { Breadcrumb } from "../components/ui/breadcrumb.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card, CardContent, CardFooter, CardHeader } from "../components/ui/card.tsx";
import { ColorPicker } from "../components/ui/color-picker.tsx";
import { EmptyState } from "../components/ui/empty-state.tsx";
import { FormField } from "../components/ui/form-field.tsx";
import { HoverCard } from "../components/ui/hover-card.tsx";
import { NumberInput } from "../components/ui/number-input.tsx";
import { SegmentedControl } from "../components/ui/segmented-control.tsx";
import { TextField } from "../components/ui/text-field.tsx";
import { TipsPanel } from "../components/ui/tips-panel.tsx";
import { Tooltip } from "../components/ui/tooltip.tsx";
import { LineChart, Meter } from "../charts.tsx";
import { NOW } from "../data.ts";
import { askOf, HoldCard, Icon, Page, Panel, plural, RunPeek, RunRows, Section, StateBadge, Tile, Track } from "../parts.tsx";
import { addFeature, costOf, setProject, spentIn, stageName, start, tell, useWorld, usd } from "../store.ts";
import { STAGES, type Feature, type Product, type Run, type When } from "../types.ts";
import { Notes } from "./knowledge.tsx";

const MONTH = NOW.slice(0, 7), WEEKS = ["Nov 9", "Nov 16", "Nov 23", "Nov 30", "Dec 7", "Dec 14", "Dec 21", "Dec 28"];
const reached = (p: Product) => (p.goal.weeks.length ? `${p.goal.weeks.at(-1)}${p.goal.unit}` : "Not live yet");

export function Projects() {
  const { runs, projects } = useWorld();
  return <Page title="Projects" lead="A project is one product: its goal, its roadmap, its code and its budget." action={<Button icon={<Icon name="plus" />} onClick={() => { location.hash = "projects/new"; }}>Add a project</Button>}>
    <div className="projects">{projects.map((p) => { const mine = runs.filter((r) => r.product === p.id), holds = mine.filter((r) => r.question).length, usdNow = spentIn(mine, MONTH); return <Card key={p.id} as="article" interactive>
      <CardHeader titleAs="h2" icon={<Tile project={p} size={36} />} title={<a href={`#projects/${p.id}`}>{p.title}</a>} description={p.about} action={holds ? <Badge tone="warning" dot>{`${holds} for you`}</Badge> : null} />
      <CardContent><dl className="project-facts"><div><dt>Goal</dt><dd>{p.goal.text}</dd></div><div><dt>{p.goal.metric}</dt><dd><strong>{reached(p)}</strong> <span className="quiet">{p.goal.weeks.length ? "of" : "Goal:"} {p.goal.goal}{p.goal.unit}</span></dd></div></dl></CardContent>
      <CardFooter><span className="project-foot"><span>{mine.filter((r) => !r.ended).length} in work</span><span>{p.features.filter((f) => f.when === "live").length} live</span><span className="project-money"><Meter part={usdNow / p.budget} label={`${usd(usdNow)} of $${p.budget}`} />{usd(usdNow)} of ${p.budget}</span></span></CardFooter></Card>; })}</div>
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
const Services = ({ p }: { p: Product }) => <><p className="quiet section-lead">The factory uses this to work out what a change can break and what must go first.</p><Panel><div className="scroll"><table className="table"><thead><tr><th>Service</th><th>Offers</th><th>Uses</th><th>Settings</th><th><Tooltip content="The factory's files hold names only. Values stay in the vault."><button type="button" className="hint">Secrets</button></Tooltip></th></tr></thead><tbody>{p.components.map((c) => <tr key={c.id}><th scope="row"><strong>{c.id}</strong><span className="quiet">{c.repository}</span></th><td>{c.provides.length ? c.provides.map((x) => <Offer key={x} name={x} product={p} tone="info" />) : <span className="quiet">Nothing</span>}</td><td>{c.uses.length ? c.uses.map((x) => <Offer key={x} name={x} product={p} />) : <span className="quiet">Nothing</span>}</td><td>{c.settings.map((x) => <code key={x}>{x}</code>)}</td><td>{c.secrets.length ? c.secrets.map((x) => <code key={x}>{x}</code>) : <span className="quiet">None</span>}</td></tr>)}</tbody></table></div></Panel>{p.id === "shop" ? <div className="tips"><TipsPanel title="Make the factory better" tips={TIPS} /></div> : null}</>;

/** All nine stages, and what this project has in each of them now. */
const Cycle = ({ runs }: { runs: Run[] }) => <ol className="cycle" aria-label="Where the work is">{STAGES.map((s) => { const mine = runs.filter((r) => !r.ended && r.stage === s && r.state !== "queued"); return <li key={s} className={mine.length ? "on" : undefined}><h3>{stageName(s)}</h3>{mine.map((r) => <RunPeek key={r.id} id={r.id} side="bottom"><a href={`#${r.id}`} className={r.question ? "hold" : "now"}>{r.title}</a></RunPeek>)}</li>; })}</ol>;

function Overview({ p, runs }: { p: Product; runs: Run[] }) {
  const holds = runs.filter((r) => r.question), usdNow = spentIn(runs, MONTH), lately = runs.filter((r) => r.ended).slice(0, 3), chats = useWorld().chats.filter((c) => c.product === p.id);
  return <><div className="cost-top"><Panel className="pad"><p className="goal">{p.goal.text}</p><LineChart label={p.goal.metric} unit={p.goal.unit} goal={p.goal.goal} points={p.goal.weeks.map((y, i) => ({ x: WEEKS[i]!, y }))} /></Panel>
    <Panel className="pad limits"><h2>Budget for December</h2><p className="big">{usd(p.budget - usdNow)} <span className="quiet">left of ${p.budget}</span></p><Meter part={usdNow / p.budget} label={`${usd(usdNow)} of $${p.budget}`} /><p className="quiet"><a href={`#metrics/money/${p.id}`}>Where the money went</a></p>{chats.length ? <><h2>Chats</h2><ul className="links">{chats.slice(0, 3).map((c) => <li key={c.id}><a href={`#${c.id}`}><Icon name="chat" size={14} />{c.title}</a></li>)}</ul></> : null}</Panel></div>
    <Section title="Where the work is"><Cycle runs={runs} /></Section>
    {holds.length ? <Section title={`Waits for you: ${holds.length}`}><ul className="holds">{holds.map((r) => <li key={r.id}><HoldCard run={r} /></li>)}</ul></Section> : null}
    {lately.length ? <Section title="Done lately" end={<a href={`#runs/${p.id}`}>All runs</a>}><RunRows runs={lately} /></Section> : null}</>;
}

const WHENS: [When, string, string][] = [["now", "Now", "In work"], ["next", "Next", "Starts when a place is free"], ["later", "Later", "Ideas, no promise"], ["live", "Live", "People use it"]];
function Roadmap({ p }: { p: Product }) {
  const { runs } = useWorld(), [idea, setIdea] = useState(""), move = (f: Feature, when: When) => setProject(p.id, { features: p.features.map((x) => (x.id === f.id ? { ...x, when } : x)) });
  const begin = (f: Feature) => { const run = start(f.title, p.id, "feature"); setProject(p.id, { features: p.features.map((x) => (x.id === f.id ? { ...x, when: "now", run } : x)) }); };
  return <div className="board roadmap" role="region" aria-label="Roadmap" tabIndex={0}>{WHENS.map(([w, name, about]) => <section key={w}><h2>{name}</h2><p className="quiet none">{about}</p>{p.features.filter((f) => f.when === w).map((f) => { const run = runs.find((r) => r.id === f.run); return <article key={f.id} className="tile"><strong>{run ? <a href={`#${run.id}`}>{f.title}</a> : f.title}</strong><span className="quiet">{f.why}</span>{run && w === "now" ? <span className="tile-foot"><Track run={run} /><span className="quiet">{run.question ? askOf(run.question) : stageName(run.stage)}</span></span> : null}{run && w === "live" ? <span className="tile-foot"><StateBadge state={run.state} /><span className="quiet">{usd(costOf(run))}</span></span> : null}{!run ? <span className="tile-foot">{w === "later" ? <Button size="sm" variant="ghost" onClick={() => move(f, "next")}>Move to Next</Button> : <Button size="sm" variant="secondary" onClick={() => begin(f)}>Start</Button>}</span> : null}</article>; })}
    {w === "later" ? <form onSubmit={(e) => { e.preventDefault(); if (!idea.trim()) return; addFeature(p.id, { title: idea.trim(), why: "Your idea", when: "later" }); setIdea(""); }}><TextField aria-label="New idea" placeholder="Add an idea" value={idea} onChange={(e) => setIdea(e.target.value)} /></form> : null}</section>)}</div>;
}
const Own = ({ p }: { p: Product }) => <Panel className="pad narrow"><div className="form"><NumberInput label="Budget for a month" hint="No new run starts when it is used up. Attempts that have begun may finish." prefix="$" min={1} max={5000} value={p.budget} onValueChange={(budget) => { if (budget) setProject(p.id, { budget }); }} /><NumberInput label="Ask me before a run costs more than" prefix="$" min={0.5} max={50} step={0.5} value={p.askAt} onValueChange={(askAt) => { if (askAt) setProject(p.id, { askAt }); }} /><FormField label="Colour"><ColorPicker label="Colour of the project" value={p.color} presets={["#2563d9", "#b45309", "#177a43", "#7c3aed", "#be185d", "#0f766e"]} onValueChange={(color) => setProject(p.id, { color })} /></FormField></div></Panel>;

const TABS = [["overview", "Overview"], ["roadmap", "Roadmap"], ["runs", "Runs"], ["knowledge", "Knowledge"], ["services", "Services"], ["settings", "Settings"]] as const;
export function ProjectPage({ id, tab = "overview" }: { id: string; tab?: string }) {
  const { runs, projects } = useWorld(), p = projects.find((x) => x.id === id);
  if (!p) return <EmptyState title="There is no project with that name" action={<Button variant="secondary" onClick={() => { location.hash = "projects"; }}>All projects</Button>} />;
  const mine = runs.filter((r) => r.product === id), on = TABS.some(([t]) => t === tab) ? tab : "overview";
  return <><Breadcrumb items={[{ label: "Projects", href: "#projects" }, { label: p.title }]} /><div className="gap" />
    <Page title={<span className="with-tile"><Tile project={p} size={36} />{p.title}</span>} lead={p.about} action={<Button icon={<Icon name="chat" />} onClick={() => { location.hash = `new/${id}`; }}>New chat</Button>}>
      <div className="tabs spaced"><SegmentedControl aria-label="Parts of this project" kind="tabs" variant="underline" options={TABS.map(([value, label]) => ({ value, label, controls: "part" }))} value={on} onChange={(t) => { location.hash = `projects/${id}/${t}`; }} /></div>
      <div id="part" role="tabpanel" aria-label={TABS.find(([t]) => t === on)![1]}>{on === "roadmap" ? <Roadmap p={p} /> : on === "runs" ? <RunRows runs={mine} /> : on === "knowledge" ? <Notes product={id} /> : on === "services" ? <Services p={p} /> : on === "settings" ? <Own p={p} /> : <Overview p={p} runs={mine} />}</div>
    </Page></>;
}
