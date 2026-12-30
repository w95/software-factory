import { useState } from "react";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { EmptyState } from "../components/ui/empty-state.tsx";
import { TextArea } from "../components/ui/text-area.tsx";
import { Icon, Page, Panel, plural, RunPeek, Section } from "../parts.tsx";
import { judge, productOf, useWorld } from "../store.ts";
import type { Lesson } from "../types.ts";

function Proposal({ lesson: l }: { lesson: Lesson }) {
  const [edit, setEdit] = useState(false), [text, setText] = useState(l.text);
  return <li className="lesson"><div>{edit ? <TextArea aria-label="The lesson" value={text} onChange={(e) => setText(e.target.value)} minRows={2} /> : <p className="lesson-text">{text}</p>}<p className="quiet">{productOf(l.product).title}. {l.from}, seen {l.seen === 1 ? "once" : `${l.seen} times`}. {l.run ? <RunPeek id={l.run}><a href={`#${l.run}`}>See the run</a></RunPeek> : null}</p></div><div className="lesson-buttons"><Button variant="ghost" size="sm" onClick={() => setEdit(!edit)}>{edit ? "Done" : "Edit"}</Button><Button variant="secondary" size="sm" onClick={() => judge(l.id, false, text)}>Reject</Button><Button size="sm" disabled={!text.trim()} onClick={() => judge(l.id, true, text.trim())}>Accept</Button></div></li>;
}
export function Lessons() {
  const { lessons, notes } = useWorld();
  return <Page title="Lessons" lead="Agents never write knowledge themselves. They propose, and you decide what later runs are told.">
    <Section title={`Proposed: ${lessons.length}`}>{lessons.length ? <Panel><ul className="lessons">{lessons.map((l) => <Proposal key={l.id} lesson={l} />)}</ul></Panel> : <EmptyState title="No proposals" text="A mistake that repeats, or a comment from you, becomes a proposal here." icon={<Icon name="lessons" size={20} />} />}</Section>
    <Section title="What agents are told" end={<span className="quiet">{plural(notes.filter((n) => !n.held).length, "note")}, {notes.filter((n) => n.held).length} held back</span>}><Panel><ul className="lessons">{notes.map((n) => <li key={n.id} className="lesson"><div><p className="lesson-text">{n.title} {n.held ? <Badge tone="warning">Held back</Badge> : null}</p>{n.text ? <p>{n.text}</p> : null}{n.held ? <p>{n.held}</p> : null}<p className="quiet">{productOf(n.product).title}. Source: {n.source}</p></div></li>)}</ul></Panel></Section>
  </Page>;
}
