import { useEffect, useRef, useState } from "react";
import { Badge } from "../components/ui/badge.tsx";
import { Breadcrumb } from "../components/ui/breadcrumb.tsx";
import { Button } from "../components/ui/button.tsx";
import { CodeBlock } from "../components/ui/code-block.tsx";
import { Dialog } from "../components/ui/dialog.tsx";
import { DropdownMenu } from "../components/ui/dropdown-menu.tsx";
import { EmptyState } from "../components/ui/empty-state.tsx";
import { FormField } from "../components/ui/form-field.tsx";
import { GridBackground } from "../components/ui/grid-background.tsx";
import { IconButton } from "../components/ui/icon-button.tsx";
import { LayerStack } from "../components/ui/layer-stack.tsx";
import { NumberInput } from "../components/ui/number-input.tsx";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "../components/ui/resizable.tsx";
import { ScrollArea } from "../components/ui/scroll-area.tsx";
import { SegmentedControl } from "../components/ui/segmented-control.tsx";
import { Select } from "../components/ui/select.tsx";
import { Switch } from "../components/ui/switch.tsx";
import { TreeView, type TreeNode } from "../components/ui/tree-view.tsx";
import { FILES } from "../data.ts";
import { check, fileOf, priceOf, step, timeOf } from "../flows.ts";
import { Icon, Page, Panel, plural, Section } from "../parts.tsx";
import { minutes, setFlow, setProject, tell, useWorld, usd } from "../store.ts";
import { STAGE_NAME, STAGES, type Flow, type Level, type Product, type Stage, type Step } from "../types.ts";

const MODELS = ["Haiku 5.5", "Sonnet 5.6", "Opus 5.6", "GLM 5.4"];
const LEVELS: Record<Level, [string, string]> = { record: ["Only record it", "Nobody is stopped"], warn: ["Warn", "You see it before you approve"], overridable: ["Stop, you may override", "Your override is written into the log"], block: ["Stop", "Nobody can override it"] };
const MORE_GATES = ["Performance", "Accessibility", "Licences of packages", "Pictures compared"];
const LOCKED = ["An approval counts for one exact version", "“Could not check” is never a pass", "Agents never apply their own work", "After the last repair, a person decides", "A run keeps the flow it started with"];
const ASKS = { always: "Asks you", risky: "Asks you if it is risky", never: "" } as const;
const LAYERS = [{ title: "Your approval", hint: "One version", icon: "bolt" as const }, { title: "Checks", hint: "Run apart", icon: "pulse" as const }, { title: "Gateway", hint: "Every call", icon: "plug" as const }, { title: "Sandbox", hint: "No real key", icon: "spark" as const }, { title: "Log", hint: "Nothing lost", icon: "database" as const }];

function useWide() {
  const q = matchMedia("(min-width:821px)"), [wide, set] = useState(q.matches);
  useEffect(() => { const on = () => set(q.matches); q.addEventListener("change", on); return () => q.removeEventListener("change", on); }, []);
  return wide;
}
const icon = <Icon name="file" />, TREE: TreeNode[] = [...["products", "stages", "roles"].map((d) => ({ id: d, label: d, icon: <Icon name="folder" />, children: FILES.filter((f) => f.path.startsWith(`${d}/`)).map((f) => ({ id: f.path, label: f.path.split("/")[1]!, icon })) })), { id: "factory.yaml", label: "factory.yaml", icon }];
function Files() {
  const [path, setPath] = useState("factory.yaml"), file = FILES.find((f) => f.path === path)!, wide = useWide();
  const tree = <TreeView aria-label="Factory files" items={TREE} defaultExpanded={["products", "stages", "roles"]} selected={path} onSelect={(id, n) => { if (!n.children) setPath(id); }} />, viewer = <div className="viewer"><p>{file.about}</p><CodeBlock code={file.code} language={file.language} filename={file.path} showLineNumbers /></div>;
  return wide ? <Panel><ResizablePanelGroup className="explorer"><ResizablePanel defaultSize={24} minSize={16} maxSize={45} className="tree"><ScrollArea maxHeight={460}>{tree}</ScrollArea></ResizablePanel><ResizableHandle withHandle aria-label="Width of the file list" /><ResizablePanel>{viewer}</ResizablePanel></ResizablePanelGroup></Panel> : <Panel><div className="tree">{tree}</div>{viewer}</Panel>;
}

export function Flows() {
  const { flows, runs, live } = useWorld();
  return <Page title="Flows" lead="A flow is the way work takes through the factory: its stages, who does them, what is checked and where you are asked.">
    <ul className="flow-list">{flows.map((f) => <li key={f.id}><a href={`#flows/${f.id}`}><span className="flow-icon"><Icon name={f.icon} size={18} /></span><span className="flow-name"><strong>{f.title}{f.proposed ? <Badge tone="info">Change proposed</Badge> : null}</strong><span className="quiet">{f.about}</span></span><span className="flow-stages">{f.steps.map((s) => <span key={s.id} className={s.ask === "always" ? "you" : undefined}>{s.name}</span>)}</span><span className="flow-num"><strong>{f.ended === 0 ? "No price yet" : usd(priceOf(f.steps))}</strong><span className="quiet">{f.ended === 0 ? "" : `${minutes(timeOf(f.steps))}, `}{plural(runs.filter((r) => (r.flow ?? "change") === f.id).length, "run")}</span></span></a></li>)}</ul>
    <p className="quiet key"><span className="you-key" />You approve the result of this stage. Prices and times are averages{live ? " of runs that ended" : ""}.</p>
    <Section title="The same as files" made end={<span className="quiet">Every change to a flow is a pull request</span>}><Files /></Section>
    <Section title="What keeps you safe"><Panel className="layers"><LayerStack items={LAYERS} interval={4000} /></Panel></Section>
  </Page>;
}

/** The flows that work in one project may take. The flows themselves are shared by all projects. */
export function ProjectFlows({ p }: { p: Product }) {
  const { flows: all, live } = useWorld(), flows = live ? all.filter((f) => p.flows.includes(f.id)) : all;
  return <Page title="Flows" lead="The ways work may take in this project. Flows are shared, so a change to one reaches every project that uses it.">
    <ul className="flow-list chosen">{flows.map((f) => { const on = p.flows.includes(f.id); return <li key={f.id} className={on ? undefined : "off"}><a href={`#projects/${p.id}/flows/${f.id}`}><span className="flow-icon"><Icon name={f.icon} size={18} /></span><span className="flow-name"><strong>{f.title}</strong><span className="quiet">{f.about}</span></span><span className="flow-stages">{f.steps.map((s) => <span key={s.id} className={s.ask === "always" ? "you" : undefined}>{s.name}</span>)}</span></a>{live ? null : <Switch aria-label={`Use “${f.title}” in this project`} checked={on} disabled={on && p.flows.length === 1} onChange={() => setProject(p.id, { flows: on ? p.flows.filter((x) => x !== f.id) : [...p.flows, f.id] })} />}</li>; })}</ul>
    <p className="quiet key"><span className="you-key" />You approve the result of this stage.</p>
  </Page>;
}

/** Everything that can be set for one stage. */
function Inspector({ s, put }: { s: Step; put: (part: Partial<Step>) => void }) {
  const gate = (i: number, level: string) => put({ gates: level === "off" ? s.gates.filter((_, j) => j !== i) : s.gates.map((g, j) => (j === i ? { ...g, level: level as Level } : g)) }), free = MORE_GATES.filter((g) => !s.gates.some((x) => x.name === g));
  return <div className="form"><div><h2>{s.name}</h2><p className="quiet">{s.makes}{s.effect ? `. ${s.effect}.` : "."}</p></div>
    {s.model ? <><Select label={`Model for the ${s.role.toLowerCase()}`} options={[...new Set([...MODELS, s.model])].map((m) => ({ value: m, label: m }))} value={s.model} onChange={(model) => put({ model })} /><NumberInput label="Budget for one attempt" prefix="$" min={0.1} max={20} step={0.5} value={s.budget} onValueChange={(budget) => { if (budget) put({ budget }); }} /></> : <p className="outside">No agent works here. Separate code does it, so an agent never applies its own work.</p>}
    <FormField label="Ask me for approval"><SegmentedControl fullWidth size="sm" options={[{ value: "always", label: "Always" }, { value: "risky", label: "If risky" }, { value: "never", label: "Never" }]} value={s.ask} onChange={(ask) => put({ ask })} /></FormField>
    <div className="gates"><h3>Checks</h3>{s.gates.map((g, i) => <Select key={g.name} size="sm" label={g.name} options={[...(Object.keys(LEVELS) as Level[]).map((l) => ({ value: l, label: LEVELS[l][0], description: LEVELS[l][1] })), { value: "off", label: "Take it away" }]} value={g.level} onChange={(l) => gate(i, l)} />)}
      {free.length ? <DropdownMenu title="Add a check" items={free.map((name) => ({ label: name, onSelect: () => put({ gates: [...s.gates, { name, level: "warn" }] }) }))} trigger={({ triggerProps }) => <Button size="sm" variant="ghost" icon={<Icon name="plus" />} {...triggerProps}>Add a check</Button>} /> : null}</div></div>;
}

/** Reads a few simple sentences. A model would do this in the real factory. */
function understood(text: string, list: Step[]): { list: Step[]; said: string } | null {
  const t = text.toLowerCase(), named = STAGES.find((s) => t.includes(s)) ?? (/\btest|check/.test(t) ? "verify" : undefined), at = list.findIndex((s) => s.id === named);
  if (/cheap|less money|save/.test(t)) return { list: list.map((s) => (["plan", "design"].includes(s.id) && s.model ? { ...s, model: "Sonnet 5.6", cost: s.cost * 0.6 } : s.id === "build" ? { ...s, model: "Haiku 5.5", cost: s.cost * 0.4 } : s)), said: "Smaller models for plan, design and build" };
  if (!named) return null;
  if (/without|skip|remove|no /.test(t) && at >= 0) return { list: list.filter((_, i) => i !== at), said: `${STAGE_NAME[named]} is gone` };
  if (/ask|approv/.test(t) && at >= 0) { const never = /don.t|never|not/.test(t); return { list: list.map((s, i) => (i === at ? { ...s, ask: never ? "never" : "always" } : s)), said: never ? `${STAGE_NAME[named]} no longer asks you` : `${STAGE_NAME[named]} always asks you` }; }
  if (/add|with|put/.test(t) && at < 0) return { list: insert(list, step(named)), said: `${STAGE_NAME[named]} is in the flow` };
  return null;
}
/** Puts a stage where it belongs in the order of the cycle. */
function insert(list: Step[], s: Step): Step[] {
  const rank = STAGES.indexOf(s.id as Stage), i = list.findIndex((x) => STAGES.indexOf(x.id as Stage) > rank && x.id !== "operate");
  return i < 0 ? [...list, s] : [...list.slice(0, i), s, ...list.slice(i)];
}
const STARTS = ["You ask in the chat", "A new project", "GitHub issue with the label “feature”", "Linear issue in “Ready”", "A message in Slack", "Error tracker", "Every Monday at 6:00", "Every night at 2:00"];

function Designer({ flow, project }: { flow: Flow; project?: string }) {
  const { live } = useWorld(), users = useWorld().projects.filter((p) => p.flows.includes(flow.id)).map((p) => p.title);
  const [now, setNow] = useState(flow), [past, setPast] = useState<Flow[]>([]), [at, setAt] = useState(flow.steps.find((s) => s.id === "build")?.id ?? flow.steps[0]!.id), [asFile, setAsFile] = useState(false), [test, setTest] = useState<number | null>(null), [wish, setWish] = useState(""), [open, setOpen] = useState(false), side = useRef<HTMLElement>(null), wide = useWide();
  const change = (part: Partial<Flow>) => { setPast([...past, now]); setNow({ ...now, ...part }); setTest(null); }, list = now.steps, one = list.find((s) => s.id === at), found = live ? [] : check(list), stops = found.some((f) => f.stops), dirty = past.length > 0;
  const swap = (i: number, by: number) => { const next = [...list]; [next[i], next[i + by]] = [next[i + by]!, next[i]!]; change({ steps: next }); };
  const missing = STAGES.filter((s) => !list.some((x) => x.id === s)), build = list.findIndex((s) => s.id === "build"), verify = list.findIndex((s) => s.id === "verify");
  const add = (s: Step, i: number) => { change({ steps: [...list.slice(0, i), s, ...list.slice(i)] }); setAt(s.id); };
  useEffect(() => { if (test === null || test >= list.length) return; const t = setTimeout(() => setTest(test + 1), 550); return () => clearTimeout(t); }, [test, list.length]);
  const ask = () => { const got = understood(wish, list); if (!got) return tell("Try “skip design”, “add research”, “ask me before release” or “make it cheaper”"); change({ steps: got.list }); setWish(""); tell(got.said); };
  const menu = (i: number) => <DropdownMenu title="Add a stage here" items={[...missing.map((s) => ({ label: STAGE_NAME[s], description: step(s).makes, onSelect: () => add(step(s), i) })), { label: "Your own stage", description: "Such as a legal check or a translation", divider: missing.length > 0, onSelect: () => add({ ...step("define"), id: `own-${past.length}`, name: "Own stage", role: "Agent", makes: "What you describe", gates: [], ask: "always" }, i) }]} trigger={({ triggerProps }) => <button type="button" className="add-step" aria-label={i === 0 ? "Add a stage at the start" : `Add a stage after ${list[i - 1]!.name}`} {...triggerProps}><Icon name="plus" size={14} /></button>} />;
  return <><Breadcrumb items={[{ label: "Flows", href: project ? `#projects/${project}/flows` : "#flows" }, { label: now.title }]} /><div className="gap" />
    <Page title={now.title} lead={now.about} action={<div className="sign-buttons">{dirty ? <Button variant="ghost" onClick={() => { setNow(past.at(-1)!); setPast(past.slice(0, -1)); setTest(null); }}>Undo</Button> : null}{live ? null : <><Button variant="secondary" icon={<Icon name="play" size={14} />} disabled={stops} onClick={() => setTest(0)}>Test run</Button><Button disabled={!dirty || stops} onClick={() => setOpen(true)}>Propose</Button></>}</div>}>
      {live ? <p className="outside off">{dirty ? "This is now a sketch, and it is not saved. " : "This is the flow in force. You can try changes here, but they are not saved. "}To change it, edit the factory’s files.</p> : null}
      <form className="wish" onSubmit={(e) => { e.preventDefault(); if (wish.trim()) ask(); }}><Icon name="chat" /><input aria-label="Say what should change in this flow" placeholder="Say what should change, such as “skip design” or “make it cheaper”" value={wish} onChange={(e) => setWish(e.target.value)} /><Button type="submit" size="sm" variant="secondary" disabled={!wish.trim()}>Change</Button></form>
      <div className="flow-bar">{flow.ended === 0 ? <span>No run ended yet</span> : <><span><strong>{usd(priceOf(list))}</strong> on average</span><span><strong>{minutes(timeOf(list))}</strong> of work</span></>}<span>Asks you <strong>{plural(list.filter((s) => s.ask === "always").length, "time")}</strong></span>{live ? null : <SegmentedControl size="sm" aria-label="View" options={[{ value: "flow", label: "Flow" }, { value: "file", label: "File" }]} value={asFile ? "file" : "flow"} onChange={(v) => setAsFile(v === "file")} />}</div>
      {found.length ? <ul className="found">{found.map((f) => <li key={f.text} className={f.stops ? "stops" : undefined}><Icon name="alert" size={15} />{f.text}</li>)}</ul> : null}
      {asFile ? <CodeBlock language="yaml" filename={`flows/${now.id}.yaml`} showLineNumbers code={fileOf(now)} /> : <div className="designer"><GridBackground speed={0} reveal={false} size={28} fade={100} className="canvas"><div className="nodes">
        <div className="node start"><strong>Starts when</strong><ul>{now.starts.map((s) => <li key={s}>{s}<IconButton size="sm" icon={<Icon name="cross" size={12} />} label={`Remove “${s}”`} disabled={now.starts.length < 2} onClick={() => change({ starts: now.starts.filter((x) => x !== s) })} /></li>)}</ul><DropdownMenu title="What else starts it" items={STARTS.filter((s) => !now.starts.includes(s)).map((s) => ({ label: s, onSelect: () => change({ starts: [...now.starts, s] }) }))} trigger={({ triggerProps }) => <Button size="sm" variant="ghost" icon={<Icon name="plus" />} {...triggerProps}>Add a start</Button>} /></div>
        {menu(0)}
        <ol>{list.map((s, i) => <li key={s.id}>
          <div className={`node${s.id === at ? " picked" : ""}${test !== null && i < test ? " passed" : ""}${test === i ? " running" : ""}`}>
            <button type="button" className="node-main" aria-pressed={s.id === at} onClick={() => { setAt(s.id); if (!wide) side.current?.scrollIntoView({ behavior: "smooth" }); }}><span className="node-title"><strong>{s.name}</strong><span className="quiet">{s.model ? `${s.role}, ${s.model}` : "No agent"}{s.each ? ", one for each service" : ""}</span></span><span className="node-gates">{plural(s.gates.length, "check")}</span>{ASKS[s.ask] ? <span className={`node-ask ${s.ask}`}><Icon name="person" size={13} />{ASKS[s.ask]}</span> : null}{s.effect ? <span className="node-effect"><Icon name="arrow" size={13} />{s.effect}</span> : null}</button>
            <span className="node-tools"><IconButton size="sm" icon={<Icon name="up" size={14} />} label={`Move ${s.name} up`} disabled={!i} onClick={() => swap(i, -1)} /><IconButton size="sm" icon={<Icon name="down" size={14} />} label={`Move ${s.name} down`} disabled={i === list.length - 1} onClick={() => swap(i, 1)} /><IconButton size="sm" icon={<Icon name="trash" size={14} />} label={`Remove ${s.name}`} disabled={list.length < 2} onClick={() => change({ steps: list.filter((x) => x !== s) })} /></span></div>
          {s.back ? <p className="back-note"><Icon name="back" size={13} />If a check fails: back to {list.find((x) => x.id === s.back)?.name ?? s.back}. After {plural(live?.repairs ?? 2, "repair")}, you are asked.</p> : !live && i === verify && build >= 0 && build < verify ? <p className="back-note"><Icon name="back" size={13} />If a check fails: back to Build, two times at most. Then you are asked.</p> : null}
          {menu(i + 1)}</li>)}</ol>
        <div className="node end-node"><strong>{!live && list.at(-1)!.id === "learn" ? "What was learned goes back to research" : "Done"}</strong></div></div></GridBackground>
        <aside ref={side} className="inspector" aria-label="Settings of the stage">{test !== null ? <p className="outside" role="status">{test < list.length ? `Test run with an old task: ${list[test]!.name} works…` : `The test run passed all ${list.length} stages for ${usd(priceOf(list))}. These numbers are made up.`}</p> : null}<Panel className="pad">{one ? <Inspector key={one.id} s={one} put={(part) => change({ steps: list.map((s) => (s === one ? { ...s, ...part } : s)) })} /> : <EmptyState bare title="Choose a stage" text="Its model, budget and checks are shown here." />}</Panel>
          <div className="locked"><h3><Icon name="lock" size={14} />Always true, in every flow</h3><ul className="plain">{LOCKED.map((l) => <li key={l}>{l}</li>)}</ul></div></aside></div>}
    </Page>
    <Dialog open={open} onOpenChange={setOpen} title="Propose this change?" description="It opens a pull request in the factory’s files. The flow changes when you merge it, and only for runs that start afterwards." footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={() => { setOpen(false); setFlow({ ...now, proposed: true }); setPast([]); tell("The pull request with the new flow is open"); }}>Open the pull request</Button></>}><ul className="plain"><li>Used by {users.length ? users.join(", ") : "no project yet"}</li><li>From {flow.steps.length} to {plural(list.length, "stage")}: {list.map((s) => s.name).join(", ")}</li><li>About {usd(priceOf(list))} for each run, before it was {usd(priceOf(flow.steps))}</li><li>{plural(past.length, "edit")} in this proposal</li></ul></Dialog></>;
}
export function FlowPage({ id, project }: { id: string; project?: string }) {
  const flow = useWorld().flows.find((f) => f.id === id);
  return flow ? <Designer key={id} flow={flow} project={project} /> : <EmptyState title="There is no flow with that name" action={<Button variant="secondary" onClick={() => { location.hash = "flows"; }}>All flows</Button>} />;
}
