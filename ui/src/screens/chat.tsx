import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../components/ui/button.tsx";
import { DropdownMenu, type DropdownMenuItem } from "../components/ui/dropdown-menu.tsx";
import { Dialog } from "../components/ui/dialog.tsx";
import { Select } from "../components/ui/select.tsx";
import { IconButton } from "../components/ui/icon-button.tsx";
import { MessageActions } from "../components/ui/message-actions.tsx";
import { TextReveal } from "../components/ui/text-reveal.tsx";
import { ThinkingLoader } from "../components/ui/thinking-loader.tsx";
import { ToolCallCard, ToolCallGroup } from "../components/ui/tool-call-card.tsx";
import { Meter } from "../charts.tsx";
import { LIMITS, NOW } from "../data.ts";
import { priceOf } from "../flows.ts";
import { askOf, Icon, Made, nowOf, plural, StateBadge, Tile, Track, whyOf } from "../parts.tsx";
import { accept, begin, costOf, decide, each, flowNamed, load, moveChat, productOf, sample, send, since, spentIn, tell, usd, useWorld } from "../store.ts";
import type { Chat, Live, Message, Part, Run } from "../types.ts";

/** A small button in the composer that opens a list. */
const Pick = ({ label, title, items }: { label: ReactNode; title: string; items: DropdownMenuItem[] }) => <DropdownMenu side="top" title={title} items={items} trigger={({ triggerProps }) => <button type="button" className="pick" aria-label={title} {...triggerProps}>{label}</button>} />;

export function Composer({ chat, first, project }: { chat?: Chat; first?: boolean; project?: string }) {
  const w = useWorld(), [text, setText] = useState(""), [picked, setProduct] = useState<string>(), [flow, setFlow] = useState<string | null>(null), box = useRef<HTMLTextAreaElement>(null), fixed = project ?? chat?.product, product = fixed ?? picked, where = product ? productOf(product) : undefined, flows = w.flows.filter((f) => f.id !== "upkeep" && (!where || where.flows.includes(f.id)));
  useEffect(() => { if (first && matchMedia("(min-width:821px)").matches) box.current?.focus(); }, [first]);
  useEffect(() => { const on = (e: Event) => { setText((e as CustomEvent<string>).detail); box.current?.focus(); }; addEventListener("suggest", on); return () => removeEventListener("suggest", on); }, []);
  const go = () => { if (!text.trim() || chat?.busy) return; const id = send(chat?.id ?? null, text.trim(), { product, flow }); setText(""); location.hash = id; };
  if (w.live && first) return <Begin live={w.live} project={project} />;
  const soon = (what: string) => () => tell(`${what} are not part of this preview`);
  return <form className="composer" onSubmit={(e) => { e.preventDefault(); go(); }}>
    <textarea ref={box} rows={first ? 2 : 1} aria-label="Message to the factory" placeholder={first && project ? `What should happen next in ${where!.title}?` : first ? "Describe an idea, a problem or a question" : "Reply to the factory"} value={text} maxLength={8000} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); go(); } }} />
    <div className="composer-row">
      <DropdownMenu side="top" aria-label="Add something" items={[{ label: "A file or a picture", icon: <Icon name="clip" />, onSelect: soon("Files") }, { label: "A GitHub issue", icon: <Icon name="pull" />, onSelect: soon("Issues") }, { label: "A note from the knowledge", icon: <Icon name="knowledge" />, onSelect: soon("Notes") }]} trigger={({ triggerProps }) => <IconButton icon={<Icon name="plus" size={18} />} label="Add something" {...triggerProps} />} />
      {fixed ? null : <Pick title="Project" label={where ? <><Tile project={where} size={18} />{where.title}</> : <><Icon name="projects" size={15} />Any project</>} items={[{ label: "Any project", description: "Ask about everything, choose later", checked: !product, onSelect: () => setProduct(undefined) }, ...w.projects.map((p) => ({ label: p.title, description: p.about, checked: p.id === product, onSelect: () => setProduct(p.id) })), { label: "Add a project", divider: true, icon: <Icon name="plus" />, onSelect: () => { location.hash = "projects/new"; } }]} />}
      <Pick title="Flow" label={<><Icon name="flows" size={15} />{flow ? flowNamed(flow).title : "Best flow"}</>} items={[{ label: "Best flow", description: "The factory suggests one, you agree", checked: !flow, onSelect: () => setFlow(null) }, ...flows.map((f) => ({ label: f.title, description: `${f.steps.length} stages${f.ended === 0 ? "" : `, about ${usd(priceOf(f.steps))}`}`, checked: f.id === flow, onSelect: () => setFlow(f.id) }))]} />
      <button type="submit" className="send" aria-label="Send" disabled={!text.trim() || chat?.busy}><Icon name="send" size={18} /></button>
    </div>
  </form>;
}

/** In front of the real factory, words start a run. It costs money, so it is shown once more before it begins. */
function Begin({ live, project }: { live: Live; project?: string }) {
  const [text, setText] = useState(""), [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState(""), box = useRef<HTMLTextAreaElement>(null);
  const products = [...new Set(live.starts.map((s) => s.product))], [picked, setPicked] = useState<string>(), product = project ?? picked ?? (products.length === 1 ? products[0] : undefined), ways = live.starts.filter((s) => s.product === product), [way, setWay] = useState<string>();
  // The path that this product took last is the likely one. Without a run it is the first in the factory files.
  const last = live.runs.find((r) => r.product === product && ways.some((s) => s.flow === r.flow))?.flow, chosen = ways.find((s) => s.flow === way) ?? ways.find((s) => s.flow === last) ?? ways[0], steps = chosen ? flowNamed(chosen.flow).steps : [];
  useEffect(() => { if (matchMedia("(min-width:821px)").matches) box.current?.focus(); const on = (e: Event) => { setText((e as CustomEvent<string>).detail); box.current?.focus(); }; addEventListener("suggest", on); return () => removeEventListener("suggest", on); }, []);
  const look = () => { if (text.trim()) { setProblem(""); setOpen(true); } }, go = () => { if (busy || !chosen) return; setBusy(true); begin(text.trim(), chosen.target).then((id) => { tell("The run is started"); location.hash = id; }, (e: Error) => { setProblem(e.message); setBusy(false); void load().catch(() => {}); }); };
  if (project && !ways.length) return <p className="quiet">The factory files in force do not name this project, so no run can start here.</p>;
  return <><form className="composer" onSubmit={(e) => { e.preventDefault(); look(); }}>
    <textarea ref={box} rows={2} aria-label="What should be built" placeholder={project ? `What should be built or fixed in ${productOf(project).title}?` : "What should be built or fixed?"} value={text} maxLength={8000} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); look(); } }} />
    <div className="composer-row"><span className="quiet">Starts a run, after you confirm it</span><button type="submit" className="send" aria-label="Go on" disabled={!text.trim()}><Icon name="send" size={18} /></button></div></form>
    <Dialog open={open} onOpenChange={(o) => { if (!busy) setOpen(o); }} title="Start this run?" description={text.trim().length > 300 ? `${text.trim().slice(0, 299)}…` : text.trim()} footer={<><Button variant="secondary" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button><Button onClick={go} disabled={busy || !chosen}>{busy ? "Starting" : "Start"}</Button></>}><div className="stack begin">
      {project ? null : <Select aria-label="Project" placeholder="Choose a project" options={products.map((p) => ({ value: p, label: productOf(p).title }))} value={product} onChange={(v) => { setPicked(v); setWay(undefined); }} />}
      {chosen ? <><Select aria-label="Flow" options={ways.map((s) => ({ value: s.flow, label: flowNamed(s.flow).title }))} value={chosen.flow} onChange={setWay} /><ol className="path">{steps.map((s) => <li key={s.id} className={s.ask === "always" ? "you" : undefined}>{s.name}{s.ask === "always" ? <Icon name="person" size={12} /> : null}</li>)}</ol><p className="quiet key"><Icon name="person" size={12} /> asks you</p>
        <p className="quiet">You are asked before it costs more than {usd(chosen.askAt)}. {chosen.merges === "factory" ? "After your approval, the factory merges." : chosen.merges === "person" ? "After your approval, somebody merges on GitHub." : "This flow merges nothing."}{live.engine ? "" : " The engine is off, so it begins when the engine is back."}</p></> : null}
      {problem ? <p role="alert" className="why alarm">{problem}</p> : null}</div></Dialog></>;
}

const IDEAS: [string, string, string][] = [["target", "Find what to build", "Why do so few people share their notes?"], ["products", "Add a feature", "Let people order their notebooks by hand"], ["alert", "Fix a fault", "Fix the search, it fails when I type a quote"], ["metrics", "Ask about money", "What did we spend in December?"]];
export const Ideas = () => { const { live } = useWorld(); return <ul className="ideas">{IDEAS.filter(([, name]) => !live || /^(Add|Fix)/.test(name)).map(([icon, name, text]) => <li key={name}><button type="button" onClick={() => dispatchEvent(new CustomEvent("suggest", { detail: text }))}><Icon name={icon} />{name}</button></li>)}</ul>; };
/** The three oldest decisions that wait for a person. */
export function Holds({ runs, all }: { runs: Run[]; all: string }) {
  const holds = runs.filter((r) => r.question).sort((a, b) => a.question!.since.localeCompare(b.question!.since));
  return holds.length ? <section className="first-holds"><div className="section-head"><h2>{plural(holds.length, "thing")} waiting for you</h2><a href={`#${all}`}>See all</a></div><ul className="rows panel">{holds.slice(0, 3).map((r) => <li key={r.id}><a href={`#${r.id}`}><Tile project={productOf(r.product)} size={24} /><strong>{r.title}</strong><span className="ask-name">{askOf(r.question!)}</span><span className="quiet">{since(r.question!.since)}</span></a></li>)}</ul></section> : null;
}
export function NewChat() {
  const { runs } = useWorld(), live = useWorld().live, hour = live ? new Date(NOW).getHours() : Number(NOW.slice(11, 13));
  return <div className="first"><div className="first-ask">
    <TextReveal as="h1" text={`Good ${hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening"}, ${live ? live.by.replace(/^./, (c) => c.toUpperCase()) : "Sam"}`} stagger={60} />
    <Composer first />
    <Ideas /></div>
    <Holds runs={runs} all="inbox" />
  </div>;
}

/** A run inside a chat. A simple approval can be given right here. */
function RunCard({ run }: { run: Run }) {
  const q = run.question, short = q && ["requirements", "plan", "design", "change"].includes(q.kind);
  return <div className={q ? "in-chat asks" : "in-chat"}><div className="in-chat-head"><Tile project={productOf(run.product)} size={22} /><strong>{run.title}</strong><StateBadge state={run.state} /></div>
    <div className="in-chat-line"><Track run={run} /><span className="quiet">{nowOf(run)}, {usd(costOf(run))}</span></div>
    {q ? <p>{whyOf(run)}</p> : run.outside && run.state === "working" ? <ThinkingLoader variant="plain" size="sm" phases={[run.outside]} /> : run.outside && !run.ended ? <p>{run.outside}</p> : null}
    {q?.kind === "problem" ? <div className="choose">{run.problems!.map((p) => <button key={p.id} type="button" onClick={() => decide(run.id, "pick", p.title)}><strong>{p.title}</strong><span className="quiet">{p.people}</span></button>)}</div> : null}
    <div className="in-chat-foot">{short ? <><span className="quiet">Counts for version <code>{q.version.slice(0, 7)}</code> only</span><Button size="sm" onClick={() => decide(run.id, "approve")}>{q.kind === "change" ? "Approve and merge" : "Approve"}</Button></> : <span />}<Button size="sm" variant="secondary" onClick={() => { location.hash = run.id; }}>{q ? "Read it first" : "Open the run"}</Button></div></div>;
}
function Offer({ chat, at, part }: { chat: string; at: number; part: Extract<Part, { kind: "offer" }> }) {
  const w = sample(useWorld()), run = w.runs.find((r) => r.id === part.run), flow = flowNamed(part.flow);
  if (run) return <RunCard run={run} />;
  return <div className="in-chat"><div className="in-chat-head"><Icon name={flow.icon} /><strong>{flow.title}</strong>{part.open ? <Pick title="Choose the project" label={<><Tile project={productOf(part.product)} size={18} />{productOf(part.product).title}</>} items={w.projects.map((p) => ({ label: p.title, description: p.about, checked: p.id === part.product, onSelect: () => accept(chat, at, { product: p.id }) }))} /> : <span className="quiet">{productOf(part.product).title}</span>}</div>
    <ol className="path">{flow.steps.map((s) => <li key={s.id} className={s.ask === "always" ? "you" : undefined}>{s.name}{s.ask === "always" ? <Icon name="person" size={12} /> : null}</li>)}</ol><p className="quiet key"><Icon name="person" size={12} /> asks you</p>
    <div className="in-chat-foot"><span className="quiet">About {usd(priceOf(flow.steps))}</span><DropdownMenu align="end" side="top" title="Take another flow" items={w.flows.filter((f) => f.id !== "upkeep" && productOf(part.product).flows.includes(f.id)).map((f) => ({ label: f.title, description: f.about, checked: f.id === part.flow, onSelect: () => accept(chat, at, { flow: f.id }) }))} trigger={({ triggerProps }) => <Button size="sm" variant="secondary" {...triggerProps}>Other flow</Button>} /><Button size="sm" onClick={() => accept(chat, at)}>Start</Button></div></div>;
}
function Money({ project }: { project?: string }) {
  const w = sample(useWorld()), projects = w.projects.filter((p) => !project || p.id === project), runs = w.runs.filter((r) => !project || r.product === project), month = NOW.slice(0, 7), all = spentIn(runs, month), now = runs.filter((r) => r.started.startsWith(month)), merged = now.filter((r) => r.merged).length;
  return <div className="in-chat"><div className="numbers"><div><span className="quiet">Spent in December</span><strong>{usd(all)}</strong><span className="quiet">of ${project ? projects[0]!.budget : LIMITS.month}</span></div><div><span className="quiet">For each accepted change</span><strong>{usd(each(now))}</strong><span className="quiet">{plural(merged, "change")}, failed attempts included</span></div></div>
    <ul className="split wide">{projects.map((p) => { const usdNow = spentIn(runs.filter((r) => r.product === p.id), month); return <li key={p.id}><span>{p.title}</span><Meter part={usdNow / p.budget!} label={`${usd(usdNow)} of $${p.budget}`} /><strong>{usd(usdNow)} <span className="quiet">of ${p.budget}</span></strong></li>; })}</ul></div>;
}
function Waiting({ project }: { project?: string }) {
  const holds = sample(useWorld()).runs.filter((r) => r.question && (!project || r.product === project)).sort((a, b) => a.question!.since.localeCompare(b.question!.since));
  return holds.length ? <ul className="rows panel chat-holds">{holds.map((r) => <li key={r.id}><a href={`#${r.id}`}><Tile project={productOf(r.product)} size={24} /><strong>{r.title}</strong><span className="ask-name">{askOf(r.question!)}</span></a></li>)}</ul> : null;
}
function Piece({ part, chat, at }: { part: Part; chat: string; at: number }) {
  const w = useWorld(), { runs } = sample(w), project = w.chats.find((c) => c.id === chat)?.product;
  if (part.kind === "read") return <ToolCallGroup label={`Looked at ${plural(part.calls.length, "place")}`}>{part.calls.map((c) => <ToolCallCard key={c.name} name={c.name} summary={c.summary} status="success" duration={c.ms} />)}</ToolCallGroup>;
  if (part.kind === "offer") return <Offer chat={chat} at={at} part={part} />;
  if (part.kind === "run") return <RunCard run={runs.find((r) => r.id === part.run)!} />;
  if (part.kind === "money") return <Money project={project} />;
  if (part.kind === "waiting") return <Waiting project={project} />;
  return <a className="in-chat to" href={part.to.startsWith("/") ? part.to : `#${part.to}`}><span><strong>{part.title}</strong><span className="quiet">{part.text}</span></span><Icon name="arrow" /></a>;
}
function Said({ m, chat, at }: { m: Message; chat: string; at: number }) {
  if (m.from === "me") return <li className="mine"><p>{m.text}</p></li>;
  const read = m.parts?.filter((p) => p.kind === "read") ?? [], rest = m.parts?.filter((p) => p.kind !== "read") ?? [];
  return <li className="theirs" data-ui-message>{read.map((p, i) => <Piece key={i} part={p} chat={chat} at={at} />)}{m.fresh ? <TextReveal text={m.text} stagger={18} duration={300} /> : <p>{m.text}</p>}{rest.map((p, i) => <Piece key={i} part={p} chat={chat} at={at} />)}<MessageActions text={m.text} actions={["copy", "feedback"]} reasons={["Not true", "Wrong flow", "Too long"]} onFeedback={(k) => { if (k) tell("Thank you"); }} /></li>;
}
export function ChatPage({ chat }: { chat: Chat }) {
  const { projects } = useWorld(), end = useRef<HTMLDivElement>(null), n = chat.messages.length;
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [n, chat.busy]);
  return <div className="talk"><h1 className="talk-title">{chat.title}{chat.made ? <Made /> : null}{chat.made ? null : chat.product ? <a href={`#projects/${chat.product}`}>{productOf(chat.product).title}</a> : <DropdownMenu title="Move to a project" items={projects.map((p) => ({ label: p.title, description: p.about, onSelect: () => moveChat(chat.id, p.id) }))} trigger={({ triggerProps }) => <button type="button" className="pick" {...triggerProps}><Icon name="projects" size={15} />Move to a project</button>} />}</h1>
    <ol className="messages" aria-live="polite">{chat.messages.map((m, i) => <Said key={i} m={m} chat={chat.id} at={i} />)}{chat.busy ? <li className="theirs"><ThinkingLoader variant="plain" phases={["Reading the project", "Choosing a way"]} interval={800} /></li> : null}</ol><div ref={end} className="talk-end" />
    <div className="talk-foot"><Composer key={chat.id} chat={chat} /><p className="quiet">{chat.made ? "No model is connected to the chat yet. Nothing you write here leaves this page." : "Answers in this preview follow a few fixed rules. No model is connected."}</p></div></div>;
}
