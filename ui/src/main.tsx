import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Avatar } from "./components/ui/avatar.tsx";
import { Badge } from "./components/ui/badge.tsx";
import { DropdownMenu } from "./components/ui/dropdown-menu.tsx";
import { IconButton } from "./components/ui/icon-button.tsx";
import { Popover } from "./components/ui/popover.tsx";
import { ProfileMenu } from "./components/ui/profile-menu.tsx";
import { NOW } from "./data.ts";
import { Icon, Made, Tile } from "./parts.tsx";
import { EmptyState } from "./components/ui/empty-state.tsx";
import { Button } from "./components/ui/button.tsx";
import { Agents } from "./screens/agents.tsx";
import { OtherCalls } from "./screens/calls.tsx";
import { ChatPage, NewChat } from "./screens/chat.tsx";
import { FaultList } from "./screens/faults.tsx";
import { FlowPage, Flows } from "./screens/flows.tsx";
import { Inbox } from "./screens/inbox.tsx";
import { Knowledge } from "./screens/knowledge.tsx";
import { Metrics } from "./screens/metrics.tsx";
import { NewProject } from "./screens/new-project.tsx";
import { ProjectPage, Projects } from "./screens/project.tsx";
import { EvidencePage, RunPage } from "./screens/run.tsx";
import { Requests } from "./screens/requests.tsx";
import { Runs } from "./screens/runs.tsx";
import { Settings } from "./screens/settings.tsx";
import { ask, hush, limits, load, monthName, ofLimit, placesUsed, REAL, runWith, spent, tick, undo, useWorld } from "./store.ts";
import type { Product } from "./types.ts";
import "./style.css";

// AffectUI's components look for a .dark class. A theme set on the page wins over the system's.
{ const root = document.documentElement, system = matchMedia("(prefers-color-scheme: dark)"), apply = () => root.classList.toggle("dark", root.dataset.theme ? root.dataset.theme === "dark" : system.matches); apply(); system.addEventListener("change", apply); new MutationObserver(apply).observe(root, { attributes: true, attributeFilter: ["data-theme"] }); }

type Link = readonly [id: string, name: string];
const WORK: Link[] = [["new", "New chat"], ["inbox", "Inbox"], ["requests", "Requests"], ["runs", "Runs"], ["faults", "Faults"]], FACTORY: Link[] = [["flows", "Flows"], ["agents", "Agents"], ["knowledge", "Knowledge"], ["metrics", "Metrics"]], REST: Link[] = [["projects", "Projects"], ["settings", "Settings"]], LINKS = [...WORK, ...FACTORY, ...REST];
/** The same menu for one project. The addresses begin with that project. */
const HERE: Link[] = [["", "New chat"], ["inbox", "Inbox"], ["requests", "Requests"], ["roadmap", "Roadmap"], ["runs", "Runs"], ["faults", "Faults"]], ITS: Link[] = [["flows", "Flows"], ["knowledge", "Knowledge"], ["metrics", "Metrics"], ["services", "Services"], ["settings", "Settings"]];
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
/** Who is signed in. In the preview, the person is made up like everything else. */
function Me() {
  const { live } = useWorld(), name = live ? live.by.replace(/^./, (c) => c.toUpperCase()) : "Sam Example", [open, setOpen] = useState(false), leave = (to: string) => () => { setOpen(false); location.hash = to; };
  return <div className="me"><button type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}><Avatar name={name} size={24} /><span>{name}</span><Icon name="dots" size={15} /></button>
    <Popover open={open} onClose={() => setOpen(false)} side="top" unstyled aria-label="Your account"><ProfileMenu name={name} email={live ? "Answers carry this name" : "sam@example.com"} items={[{ id: "settings", label: "Settings", icon: <Icon name="settings" />, onSelect: leave("settings") }, { id: "metrics", label: "Metrics", icon: <Icon name="metrics" />, onSelect: leave("metrics") }, { id: "project", label: "Add a project", icon: <Icon name="plus" />, onSelect: leave("projects/new") }]} setup={live ? undefined : { done: 3, total: 4, next: "Choose your quiet hours", onContinue: leave("settings") }} /></Popover></div>;
}

function Screen({ at }: { at: string }) {
  const { chats, live } = useWorld(), [top, one, two, three] = at.split("/"), run = runWith(at), chat = chats.find((c) => c.id === at);
  if (run) return one === "evidence" && two ? <EvidencePage key={at} run={run} id={two} /> : <RunPage key={`${run.id} ${one}`} run={run} part={one} />;
  if (chat) return <ChatPage key={chat.id} chat={chat} />;
  switch (top) {
    case "inbox": return <Inbox />;
    case "projects": return one === "new" ? <NewProject /> : one ? <ProjectPage key={`${one}/${two}`} id={one} part={two} more={three} /> : <Projects />;
    case "requests": return <Requests />;
    case "runs": return <Runs />;
    case "faults": return <FaultList />;
    case "flows": return one ? <FlowPage id={one} /> : <Flows />;
    case "agents": return <Agents />;
    case "knowledge": return <Knowledge />;
    case "metrics": return <Metrics tab={one} project={two} />;
    case "settings": return <Settings />;
    case "calls": return live && one ? <OtherCalls month={one} /> : <Metrics />;
    default: return <NewChat />;
  }
}

/** Opens another project, or steps out to all of them. */
function Switcher({ here }: { here?: Product }) {
  const { projects } = useWorld();
  return <DropdownMenu className="switcher" title="Projects" items={[{ label: "All projects", description: "Everything at once", icon: <Icon name="projects" />, checked: !here, onSelect: go("new") }, ...projects.map((p) => ({ label: p.title, description: p.about, icon: <Tile project={p} size={18} />, checked: p === here, onSelect: go(`projects/${p.id}`) })), { label: "Add a project", divider: true, icon: <Icon name="plus" />, onSelect: go("projects/new") }]} trigger={({ triggerProps }) => <button type="button" className="switch" aria-label={`Project: ${here?.title ?? "All projects"}`} {...triggerProps}>{here ? <Tile project={here} size={26} /> : <span className="all-mark"><Icon name="projects" size={15} /></span>}<strong>{here?.title ?? "All projects"}</strong><Icon name="swap" size={15} /></button>} />;
}

function App() {
  const w = useWorld(), at = useHash(), run = runWith(at), chat = w.chats.find((c) => c.id === at), top = at.split("/")[0]!, inside = top === "projects" ? at.split("/")[1] : (run?.product ?? chat?.product), here = w.projects.find((p) => p.id === inside), page = here ? (run ? "runs" : chat ? "-" : (at.split("/")[2] ?? "")) : run ? "runs" : chat ? "-" : top === "calls" ? "metrics" : LINKS.some(([id]) => id === top) ? top : "new";
  const mine = here ? w.runs.filter((r) => r.product === here.id) : w.runs, waiting = mine.filter((r) => r.question).length, cost = spent(NOW.slice(0, 7), here?.id), talks = here ? w.chats.filter((c) => c.product === here.id) : w.chats, menu = here ? [...HERE, ...ITS] : LINKS, asked = w.lessons.filter((l) => !here || l.product === here.id).length, used = w.live?.working ?? placesUsed(w.runs), [allChats, setAllChats] = useState(false);
  useEffect(() => { document.title = `${waiting ? `(${waiting}) ` : ""}${run?.title ?? chat?.title ?? menu.find(([id]) => id === page)?.[1] ?? "New chat"}${here ? ` · ${here.title}` : ""} · Software factory`; }, [waiting, run, chat, page, here]);
  useEffect(() => { if (!w.said) return; const t = setTimeout(hush, w.said.undo ? 8000 : 5000); return () => clearTimeout(t); }, [w.said]);
  const count = (id: string) => (id === "inbox" ? waiting : id === "knowledge" ? asked : 0);
  const link = ([id, name]: Link) => <a key={id} href={here ? `#projects/${here.id}${id && `/${id}`}` : `#${id}`} className={id === "new" || !id ? "new-chat" : undefined} aria-current={page === id ? "page" : undefined}><Icon name={ICON[id] ?? id} size={18} /><span>{name}</span>{count(id) ? <Badge count={count(id)} tone={id === "inbox" ? "warning" : "neutral"} aria-label={`${count(id)} waiting`} /> : null}</a>;
  const chats = <>{talks.slice(0, allChats ? undefined : 6).map((c) => <a key={c.id} href={`#${c.id}`} className="old-chat" aria-current={at === c.id ? "page" : undefined}><span>{c.title}</span></a>)}{talks.length > 6 ? <button type="button" className="old-chat" onClick={() => setAllChats(!allChats)}>{allChats ? "Fewer" : "All chats"}</button> : null}</>;
  const note = w.live ? "Real data. What says “Example” is made up." : "Preview with made-up data. Nothing here is connected.";
  return <div className={here ? "app in-project" : "app"}>
    <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main")!.focus(); }}>Skip to the content</a>
    <aside className="side">
      <a className="brand" href="#new"><span><Icon name="factory" size={17} /></span>Software factory</a>
      <Switcher here={here} />
      <div className="side-links">{here ? <><nav aria-label="Work">{HERE.map(link)}</nav><nav aria-label="This project"><h2>This project</h2>{ITS.map(link)}</nav></> : <><nav aria-label="Work">{WORK.map(link)}</nav><nav aria-label="Projects"><h2><a href="#projects" aria-current={page === "projects" ? "page" : undefined}>Projects</a></h2>{w.projects.map((p) => { const n = w.runs.filter((r) => r.product === p.id && r.question).length; return <a key={p.id} href={`#projects/${p.id}`}><Tile project={p} size={20} /><span>{p.title}</span>{n ? <Badge count={n} tone="warning" aria-label={`${n} waiting`} /> : null}</a>; })}</nav><nav aria-label="Factory"><h2>Factory</h2>{FACTORY.map(link)}</nav></>}{talks.length ? <nav aria-label="Chats"><h2>Chats<Made /></h2>{chats}</nav> : null}</div>
      <div className="use"><p><span>Places in use</span><strong>{used} of {limits().places}</strong></p><p><span>{monthName()}</span><strong>{ofLimit(cost, here ? here.budget : limits().month)}</strong></p><p className="made-up">{note}</p></div>
      <Me />
    </aside>
    <main id="main" tabIndex={-1} className={chat || page === "new" ? "chat-main" : undefined}><div className="small-only small-switch"><Switcher here={here} /></div><p className="made-up small-only">{note}</p>{w.live && !w.live.engine ? <p className="outside off" role="alert">The engine is not running, so nothing moves.</p> : null}<Screen at={at} /></main>
    <nav className="bottom" aria-label="Pages">{menu.filter(([id]) => FIRST.includes(id)).map((l) => link(!l[0] || l[0] === "new" ? [l[0], "Chat"] : l))}
      <DropdownMenu align="end" side="top" items={[...menu.filter(([id]) => !FIRST.includes(id)).map(([id, name]) => ({ label: name, icon: <Icon name={ICON[id] ?? id} />, onSelect: go(here ? `projects/${here.id}/${id}` : id) })), ...talks.slice(0, 3).map((c, i) => ({ label: c.title, icon: <Icon name="chat" />, divider: i === 0, onSelect: go(c.id) }))]} trigger={({ triggerProps }) => <button type="button" className="more" {...triggerProps}><Icon name="dots" size={18} /><span>More</span></button>} /></nav>
    <div className="said" role="status">{w.said ? <div key={w.said.n}><span>{w.said.text}</span>{w.said.undo ? <button type="button" onClick={undo}>Undo</button> : null}<IconButton size="sm" icon={<Icon name="cross" size={14} />} label="Close" onClick={hush} /></div> : null}</div>
  </div>;
}
/** In front of the real factory, the page waits for its data. If that fails, it says so and shows nothing made up. */
function Connected() {
  const { live } = useWorld(), [trouble, setTrouble] = useState<string | null>(null);
  useEffect(() => {
    let on = true, seq = -1, n = 0;
    const look = async () => {
      if (!on) return;
      if (!document.hidden) try {
        const now = await ask<{ seq: number }>("changes");
        // The costs and the engine's state change without an event, so everything is read again once a minute.
        if (now.seq !== seq || n % 20 === 0) { await load(); seq = now.seq; } else if (n % 5 === 0) tick();
        n++; setTrouble(null);
      } catch (e) { seq = -1; setTrouble((e as Error).message); }
      if (on) setTimeout(look, 3000);
    };
    void look(); return () => { on = false; };
  }, []);
  if (live) return <>{trouble ? <p className="stale" role="alert">{trouble === "key" ? "You are no longer logged in. Load this page again, or open the link of the factory." : "The factory does not answer. These are its last numbers."}</p> : null}<App /></>;
  return <main className="alone">{trouble ? <EmptyState title={trouble === "key" ? "A key is needed" : "The factory does not answer"} text={trouble === "key" ? "Open the link that the factory showed when it started." : "This page tries again by itself."} action={<Button variant="secondary" onClick={() => location.reload()}>Try again</Button>} /> : <p className="quiet" role="status">Reading the factory’s log…</p>}</main>;
}
createRoot(document.getElementById("root")!).render(REAL ? <Connected /> : <App />);
