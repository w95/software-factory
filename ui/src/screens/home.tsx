import { useRef, useState } from "react";
import { Button } from "../components/ui/button.tsx";
import { Dialog } from "../components/ui/dialog.tsx";
import { IconButton } from "../components/ui/icon-button.tsx";
import { TextArea } from "../components/ui/text-area.tsx";
import { Meter } from "../charts.tsx";
import { NOW } from "../data.ts";
import { Icon, Made, nowOf, Panel, plural, RunRows, Section, StateBadge, Tile } from "../parts.tsx";
import { ago, costOf, monthName, ofLimit, setProject, spent, usd, useWorld } from "../store.ts";
import type { Chat, Product, Run } from "../types.ts";
import { Composer, Holds, Ideas } from "./chat.tsx";

/** The newest run that a chat started or talked about. */
const runIn = (c: Chat, runs: Run[]) => { const ids = c.messages.flatMap((m) => m.parts ?? []).flatMap((p) => ("run" in p && p.run ? [p.run] : [])); return runs.find((r) => r.id === ids.at(-1)); };
const sizeOf = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1048576).toFixed(1)} MB`);

function Instructions({ p }: { p: Product }) {
  const [open, setOpen] = useState(false), [text, setText] = useState(p.instructions);
  return <Panel className="pad card"><div className="card-head"><h2>Instructions<Made /></h2><IconButton size="sm" icon={<Icon name="edit" size={15} />} label="Edit the instructions" onClick={() => { setText(p.instructions); setOpen(true); }} /></div>
    <p className={p.instructions ? "told" : "quiet"}>{p.instructions || "Tell the agents how you want work done in this project."}</p>
    <Dialog open={open} onOpenChange={setOpen} title={`Instructions for ${p.title}`} description="Every agent reads them before it starts work in this project. Runs that have already started keep the old ones." footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={() => { setProject(p.id, { instructions: text.trim() }); setOpen(false); }}>Save</Button></>}><TextArea aria-label="Instructions" value={text} onChange={(e) => setText(e.target.value)} minRows={6} maxLength={4000} /></Dialog></Panel>;
}
/** Only the name and the size of a chosen file are read. It never leaves the browser. */
function Files({ p }: { p: Product }) {
  const pick = useRef<HTMLInputElement>(null);
  return <Panel className="pad card"><div className="card-head"><h2>Files<Made /></h2><IconButton size="sm" icon={<Icon name="plus" size={16} />} label="Add files" onClick={() => pick.current?.click()} /><input ref={pick} type="file" multiple hidden aria-label="Files to add" onChange={(e) => { const added = [...(e.target.files ?? [])].map((f) => ({ name: f.name, size: sizeOf(f.size) })); e.target.value = ""; setProject(p.id, { files: [...p.files.filter((f) => !added.some((a) => a.name === f.name)), ...added] }); }} /></div>
    {p.files.length ? <ul className="own-files">{p.files.map((f) => <li key={f.name}><Icon name="file" size={15} /><span>{f.name}</span><span className="quiet">{f.size}</span><IconButton size="sm" icon={<Icon name="cross" size={13} />} label={`Remove ${f.name}`} onClick={() => setProject(p.id, { files: p.files.filter((x) => x !== f) })} /></li>)}</ul> : <p className="quiet">Add a brief, a brand guide or research. Agents can read it in this project.</p>}
    <p className="quiet"><a href={`#projects/${p.id}/services`}>{plural(p.components.length, "repository", "repositories")}</a> connected</p></Panel>;
}

/** The first page of a project: ask for something, go on with a chat, and see what agents know. */
export function Home({ p }: { p: Product }) {
  const w = useWorld(), runs = w.runs.filter((r) => r.product === p.id), chats = w.chats.filter((c) => c.product === p.id), notes = w.notes.filter((n) => n.product === p.id && !n.held).length, asked = w.lessons.filter((l) => l.product === p.id).length, cost = spent(NOW.slice(0, 7), p.id);
  return <div className="home"><header className="home-head"><Tile project={p} size={44} /><div><h1>{p.title}</h1><p className="quiet">{p.about}</p></div></header>
    <div className="home-grid"><div><Composer first project={p.id} /><div className="gap" /><Ideas /><Holds runs={runs} all={`projects/${p.id}/inbox`} />
      {w.live && runs.length ? <Section title="Runs" end={<a href={`#projects/${p.id}/runs`}>All runs</a>}><RunRows runs={runs.slice(0, 5)} /></Section> : null}
      <Section title="Chats" made>{chats.length ? <ul className="rows panel chat-list">{chats.map((c) => { const run = runIn(c, runs); return <li key={c.id}><a href={`#${c.id}`}><span className="row-main"><strong>{c.title}</strong><span className="quiet">{run ? `${nowOf(run)}, ${usd(costOf(run))}` : c.messages.at(-1)!.text}</span></span>{run ? <StateBadge state={run.state} /> : null}<span className="quiet when">{ago(c.at)}</span></a></li>; })}</ul> : <p className="quiet">{w.live ? "Chats are not connected yet, so nothing is kept here." : "No chats yet. The first one starts with what you write above."}</p>}</Section></div>
      <aside className="home-side"><Instructions key={p.id} p={p} /><Files p={p} />
        <Panel className="pad card"><div className="card-head"><h2>Knowledge</h2></div><p>{notes ? `Agents are told ${plural(notes, "thing")} learned here.` : "Nothing learned yet."}</p><p className="quiet"><a href={`#projects/${p.id}/knowledge`}>{asked ? `${plural(asked, "proposal")} to read` : "Open the knowledge"}</a></p></Panel>
        <Panel className="pad card"><div className="card-head"><h2>Goal<Made /></h2></div><p>{p.goal.text}</p><p className="quiet">{p.goal.weeks.length ? `${p.goal.metric}: ${p.goal.weeks.at(-1)}${p.goal.unit} of ${p.goal.goal}${p.goal.unit}. ` : "Not live yet. "}<a href={`#projects/${p.id}/roadmap`}>Roadmap</a></p></Panel>
        <Panel className="pad card"><div className="card-head"><h2>Budget</h2></div><p>{ofLimit(cost, p.budget)} in {monthName()}</p>{p.budget ? <Meter part={cost / p.budget} label={ofLimit(cost, p.budget)} /> : <p className="quiet">No limit is set for this project.</p>}<p className="quiet"><a href={`#projects/${p.id}/metrics`}>Where it went</a></p></Panel>
        {w.live ? null : <p className="quiet apart"><Icon name="lock" size={13} />Chats, files and knowledge stay in this project.</p>}</aside></div></div>;
}
