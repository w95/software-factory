import { Badge } from "../components/ui/badge.tsx";
import { Mark, plural } from "../parts.tsx";
import type { Design, DesignState, Run } from "../types.ts";

/** A saved picture. It opens on its own page, where there is room for its real size. */
const Shot = ({ run, id, what, state: s }: { run: Run; id?: string; what: string; state: DesignState }) => <figure className={s.phone ? "shot phone" : "shot"}>{id ? <a href={`#${run.id}/evidence/${id}`}><img src={`data/runs/${run.id}/evidence/${id}`} alt={`${what}: ${s.title}`} loading="lazy" /></a> : <div className="no-shot">{what === "Built" && s.manual ? "No program can get here." : "There is no picture."}</div>}<figcaption>{what}</figcaption></figure>;
const State = ({ run, s, compared }: { run: Run; s: DesignState; compared: boolean }) => <section className="state" aria-label={s.title}>
  <header><h4>{s.title}</h4>{s.covers.map((c) => <code key={c}>{c}</code>)}{s.phone ? <Badge>Phone</Badge> : null}{compared && s.problem ? <Badge tone="danger">Not as approved</Badge> : compared && s.manual ? <Badge tone="warning">Please check yourself</Badge> : null}</header>
  <p className="quiet">When: {s.when}</p>{compared && s.problem ? <p className="why bad-words">{s.problem}</p> : null}{s.manual ? <p className="why">{compared ? "" : "In the finished product a person checks this one. "}{s.manual}</p> : null}
  <div className={compared ? "shots pair" : "shots"}><Shot run={run} id={s.approved} what={compared ? "Approved" : "Prototype"} state={s} />{compared ? <Shot run={run} id={s.built} what="Built" state={s} /> : null}</div>
  {compared ? null : <p className="quiet">These words must be on the screen: {s.shows.map((w) => `“${w}”`).join(", ")}</p>}</section>;

const rank = (s: DesignState) => (s.problem ? 0 : s.manual ? 1 : 2);
/** How many states differ, for the place where the change is approved. */
export const compared = (d: Design) => { const bad = d.states.filter((s) => s.problem).length, own = d.states.filter((s) => s.manual).length; return `${plural(d.states.length, "approved state")}. ${bad ? `A program found a problem in ${bad}. ` : ""}${own ? `You have to check ${own} yourself. ` : ""}A program cannot judge how a screen looks, so please compare the pictures.`; };

/** The approved screens, and next to them what was built as soon as there is something. What needs a look comes first. */
export function DesignTab({ run }: { run: Run }) {
  const d = run.design!, both = !!d.compared, screens = [...new Set(d.states.map((s) => s.screen))];
  return <div className="stack design"><h3>{d.title}</h3><p className="goal">{d.summary}</p>
    <p className="outside">{both ? compared(d) : "A program opened each state and followed each way through the prototype. It cannot judge how a screen looks. That is your part."}</p>
    {both ? d.states.toSorted((a, b) => rank(a) - rank(b)).map((s) => <State key={s.id} run={run} s={s} compared />) : screens.map((name) => <div key={name} className="screen"><h3>{name}</h3><div className="states">{d.states.filter((s) => s.screen === name).map((s) => <State key={s.id} run={run} s={s} compared={false} />)}</div></div>)}
    {d.flows.length ? <div><h3>Ways through it</h3>{d.flows.map((f) => <div key={f.id} className="way"><p><strong>{f.title}</strong> {f.covers.map((c) => <code key={c}>{c}</code>)}</p><ol><li>Begin at {f.from}.</li>{f.steps.map((s, i) => <li key={i}>{s}</li>)}</ol></div>)}</div> : null}
    {d.none.length ? <div><h3>Without a screen</h3><ul className="finds">{d.none.map((n) => <li key={n.id}><Mark outcome="pass" /><div><strong>{n.id}</strong><p className="why">{n.why}</p></div></li>)}</ul></div> : null}</div>;
}
