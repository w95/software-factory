import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Avatar } from "./components/ui/avatar.tsx";
import { Badge } from "./components/ui/badge.tsx";
import { DropdownMenu } from "./components/ui/dropdown-menu.tsx";
import { IconButton } from "./components/ui/icon-button.tsx";
import { Popover } from "./components/ui/popover.tsx";
import { ProfileMenu } from "./components/ui/profile-menu.tsx";
import { LIMITS, NOW } from "./data.ts";
import { Icon, Tile } from "./parts.tsx";
import { Agents } from "./screens/agents.tsx";
import { ChatPage, NewChat } from "./screens/chat.tsx";
import { FlowPage, Flows } from "./screens/flows.tsx";
import { Inbox } from "./screens/inbox.tsx";
import { Knowledge } from "./screens/knowledge.tsx";
import { Metrics } from "./screens/metrics.tsx";
import { NewProject } from "./screens/new-project.tsx";
import { ProjectPage, Projects } from "./screens/project.tsx";
import { RunPage } from "./screens/run.tsx";
import { Runs } from "./screens/runs.tsx";
import { Settings } from "./screens/settings.tsx";
import { hush, placesUsed, spentIn, undo, usd, useWorld } from "./store.ts";
import type { Product } from "./types.ts";
import "./style.css";

type Link = readonly [id: string, name: string];
const WORK: Link[] = [["new", "New chat"], ["inbox", "Inbox"], ["runs", "Runs"]], FACTORY: Link[] = [["flows", "Flows"], ["agents", "Agents"], ["knowledge", "Knowledge"], ["metrics", "Metrics"]], REST: Link[] = [["projects", "Projects"], ["settings", "Settings"]], LINKS = [...WORK, ...FACTORY, ...REST];
/** The same menu for one project. The addresses begin with that project. */
const HERE: Link[] = [["", "New chat"], ["inbox", "Inbox"], ["roadmap", "Roadmap"], ["runs", "Runs"]], ITS: Link[] = [["flows", "Flows"], ["knowledge", "Knowledge"], ["metrics", "Metrics"], ["services", "Services"], ["settings", "Settings"]];
const ICON: Record<string, string> = { new: "plus", "": "plus", roadmap: "target", services: "products" };

function useHash() {
  const read = () => location.hash.slice(1) || "new";
  const [at, set] = useState(read);
  useEffect(() => { const on = () => { set((before) => { const now = read(), page = (h: string) => h.split("/").slice(0, 3).join("/"); if (page(before) !== page(now) && !now.startsWith("chat-")) scrollTo(0, 0); return now; }); }; addEventListener("hashchange", on); return () => removeEventListener("hashchange", on); }, []);
  return at;
}

/** What a phone shows at the bottom. The rest is under "More". */
const FIRST = ["new", "", "inbox", "projects", "roadmap", "metrics"];
const go = (to: string) => () => { location.hash = to; };
/** Who is signed in. The person is made up like everything else. */
function Me() {
  const [open, setOpen] = useState(false), leave = (to: string) => () => { setOpen(false); location.hash = to; };
  return <div className="me"><button type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}><Avatar name="Sam Example" size={24} /><span>Sam Example</span><Icon name="dots" size={15} /></button>
    <Popover open={open} onClose={() => setOpen(false)} side="top" unstyled aria-label="Your account"><ProfileMenu name="Sam Example" email="sam@example.com" items={[{ id: "settings", label: "Settings", icon: <Icon name="settings" />, onSelect: leave("settings") }, { id: "metrics", label: "Metrics", icon: <Icon name="metrics" />, onSelect: leave("metrics") }, { id: "project", label: "Add a project", icon: <Icon name="plus" />, onSelect: leave("projects/new") }]} setup={{ done: 3, total: 4, next: "Choose your quiet hours", onContinue: leave("settings") }} /></Popover></div>;
}

function Screen({ at }: { at: string }) {
  const { runs, chats } = useWorld(), [top, one, two, three] = at.split("/"), run = runs.find((r) => r.id === at), chat = chats.find((c) => c.id === at);
  if (run) return <RunPage key={run.id} run={run} />;
  if (chat) return <ChatPage key={chat.id} chat={chat} />;
  switch (top) {
    case "inbox": return <Inbox />;
    case "projects": return one === "new" ? <NewProject /> : one ? <ProjectPage key={`${one}/${two}`} id={one} part={two} more={three} /> : <Projects />;
    case "runs": return <Runs />;
    case "flows": return one ? <FlowPage id={one} /> : <Flows />;
    case "agents": return <Agents />;
    case "knowledge": return <Knowledge />;
    case "metrics": return <Metrics tab={one} project={two} />;
    case "settings": return <Settings />;
    default: return <NewChat />;
  }
}

/** Opens another project, or steps out to all of them. */
function Switcher({ here }: { here?: Product }) {
  const { projects } = useWorld();
  return <DropdownMenu className="switcher" title="Projects" items={[{ label: "All projects", description: "Everything at once", icon: <Icon name="projects" />, checked: !here, onSelect: go("new") }, ...projects.map((p) => ({ label: p.title, description: p.about, icon: <Tile project={p} size={18} />, checked: p === here, onSelect: go(`projects/${p.id}`) })), { label: "Add a project", divider: true, icon: <Icon name="plus" />, onSelect: go("projects/new") }]} trigger={({ triggerProps }) => <button type="button" className="switch" aria-label={`Project: ${here?.title ?? "All projects"}`} {...triggerProps}>{here ? <Tile project={here} size={26} /> : <span className="all-mark"><Icon name="projects" size={15} /></span>}<strong>{here?.title ?? "All projects"}</strong><Icon name="swap" size={15} /></button>} />;
}

function App() {
  const w = useWorld(), at = useHash(), run = w.runs.find((r) => r.id === at), chat = w.chats.find((c) => c.id === at), top = at.split("/")[0]!, inside = top === "projects" ? at.split("/")[1] : (run?.product ?? chat?.product), here = w.projects.find((p) => p.id === inside), page = here ? (run ? "runs" : chat ? "-" : (at.split("/")[2] ?? "")) : run ? "runs" : chat ? "-" : LINKS.some(([id]) => id === top) ? top : "new";
  const mine = here ? w.runs.filter((r) => r.product === here.id) : w.runs, waiting = mine.filter((r) => r.question).length, spent = spentIn(mine, NOW.slice(0, 7)), talks = here ? w.chats.filter((c) => c.product === here.id) : w.chats, menu = here ? [...HERE, ...ITS] : LINKS, asked = w.lessons.filter((l) => !here || l.product === here.id).length, used = placesUsed(w.runs), [allChats, setAllChats] = useState(false);
  useEffect(() => { document.title = `${waiting ? `(${waiting}) ` : ""}${run?.title ?? chat?.title ?? menu.find(([id]) => id === page)?.[1] ?? "New chat"}${here ? ` · ${here.title}` : ""} · Software factory`; }, [waiting, run, chat, page, here]);
  useEffect(() => { if (!w.said) return; const t = setTimeout(hush, w.said.undo ? 8000 : 5000); return () => clearTimeout(t); }, [w.said]);
  const count = (id: string) => (id === "inbox" ? waiting : id === "knowledge" ? asked : 0);
  const link = ([id, name]: Link) => <a key={id} href={here ? `#projects/${here.id}${id && `/${id}`}` : `#${id}`} className={id === "new" || !id ? "new-chat" : undefined} aria-current={page === id ? "page" : undefined}><Icon name={ICON[id] ?? id} size={18} /><span>{name}</span>{count(id) ? <Badge count={count(id)} tone={id === "inbox" ? "warning" : "neutral"} aria-label={`${count(id)} waiting`} /> : null}</a>;
  const chats = <>{talks.slice(0, allChats ? undefined : 6).map((c) => <a key={c.id} href={`#${c.id}`} className="old-chat" aria-current={at === c.id ? "page" : undefined}><span>{c.title}</span></a>)}{talks.length > 6 ? <button type="button" className="old-chat" onClick={() => setAllChats(!allChats)}>{allChats ? "Fewer" : "All chats"}</button> : null}</>;
  return <div className={here ? "app in-project" : "app"}>
    <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main")!.focus(); }}>Skip to the content</a>
    <aside className="side">
      <a className="brand" href="#new"><span><Icon name="factory" size={17} /></span>Software factory</a>
      <Switcher here={here} />
      <div className="side-links">{here ? <><nav aria-label="Work">{HERE.map(link)}</nav><nav aria-label="This project"><h2>This project</h2>{ITS.map(link)}</nav></> : <><nav aria-label="Work">{WORK.map(link)}</nav><nav aria-label="Projects"><h2><a href="#projects" aria-current={page === "projects" ? "page" : undefined}>Projects</a></h2>{w.projects.map((p) => { const n = w.runs.filter((r) => r.product === p.id && r.question).length; return <a key={p.id} href={`#projects/${p.id}`}><Tile project={p} size={20} /><span>{p.title}</span>{n ? <Badge count={n} tone="warning" aria-label={`${n} waiting`} /> : null}</a>; })}</nav><nav aria-label="Factory"><h2>Factory</h2>{FACTORY.map(link)}</nav></>}{talks.length ? <nav aria-label="Chats"><h2>Chats</h2>{chats}</nav> : null}</div>
      <div className="use"><p><span>Places in use</span><strong>{used} of {LIMITS.places}</strong></p><p><span>December</span><strong>{usd(spent)} of ${here?.budget ?? LIMITS.month}</strong></p><p className="made-up">Preview with made-up data. Nothing here is connected.</p></div>
      <Me />
    </aside>
    <main id="main" tabIndex={-1} className={chat || page === "new" ? "chat-main" : undefined}><div className="small-only small-switch"><Switcher here={here} /></div><p className="made-up small-only">Preview with made-up data. Nothing here is connected.</p><Screen at={at} /></main>
    <nav className="bottom" aria-label="Pages">{menu.filter(([id]) => FIRST.includes(id)).map((l) => link(!l[0] || l[0] === "new" ? [l[0], "Chat"] : l))}
      <DropdownMenu align="end" side="top" items={[...menu.filter(([id]) => !FIRST.includes(id)).map(([id, name]) => ({ label: name, icon: <Icon name={ICON[id] ?? id} />, onSelect: go(here ? `projects/${here.id}/${id}` : id) })), ...talks.slice(0, 3).map((c, i) => ({ label: c.title, icon: <Icon name="chat" />, divider: i === 0, onSelect: go(c.id) }))]} trigger={({ triggerProps }) => <button type="button" className="more" {...triggerProps}><Icon name="dots" size={18} /><span>More</span></button>} /></nav>
    <div className="said" role="status">{w.said ? <div key={w.said.n}><span>{w.said.text}</span>{w.said.undo ? <button type="button" onClick={undo}>Undo</button> : null}<IconButton size="sm" icon={<Icon name="cross" size={14} />} label="Close" onClick={hush} /></div> : null}</div>
  </div>;
}
createRoot(document.getElementById("root")!).render(<App />);
