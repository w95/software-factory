import { useState } from "react";
import { Avatar } from "../components/ui/avatar.tsx";
import { ModelWheel } from "../components/ui/model-wheel.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { EmptyState } from "../components/ui/empty-state.tsx";
import { Select } from "../components/ui/select.tsx";
import { STEP } from "../flows.ts";
import { ledger } from "../money.ts";
import { Icon, Page, Panel, plural, Section } from "../parts.tsx";
import type { Live, TrialSide } from "../types.ts";
import { day, productOf, stageName, tell, useWorld, usd } from "../store.ts";

const TEAM = [
  { role: "Researcher", stage: "research", does: "Reads messages, issues, usage and the web. Names a source for each claim.", first: 100, jobs: 2 }, { role: "Analyst", stage: "define", does: "Turns a wish into a goal, a success measure and hidden tests.", first: 90, jobs: 20 },
  { role: "Designer", stage: "design", does: "Draws every screen in every state and a prototype you can click.", first: 67, jobs: 3 }, { role: "Planner", stage: "plan", does: "Cuts the work into phases, in an order that breaks nothing.", first: 94, jobs: 18 },
  { role: "Builder", stage: "build", does: "Writes the change and its tests. Never sees the hidden tests.", first: 61, jobs: 24 }, { role: "Reviewer", stage: "build", does: "Reads the change with other eyes, on another maker’s model.", first: 88, jobs: 24 },
  { role: "Watcher", stage: "operate", does: "Finds the cause of a fault and repeats it in a test.", first: 100, jobs: 1 }, { role: "Measurer", stage: "learn", does: "Puts real use next to the goal and suggests what to do.", first: 100, jobs: 1 },
] as const;
const MAY = [["Read the code of its project", true], ["Open the addresses you allowed", true], ["Use connected tools, for reading only", true], ["See the value of a secret", false], ["See the hidden tests, if it builds", false], ["Merge, release or write knowledge", false]] as const;

/** The roles as the factory's files set them, with what their work cost so far. */
function Real({ live }: { live: Live }) {
  return <ul className="team real">{live.roles.map((r) => { const paid = live.paid.filter((l) => l.role === r.id && l.run), runs = new Set(paid.map((l) => l.run)).size; return <li key={r.id}><div className="team-head"><Avatar kind="agent" seed={r.id} name={stageName(r.id)} size={32} /><div><h2>{stageName(r.id)}</h2><p className="quiet">{r.does}</p></div></div>
    <p className="quiet"><code>{r.model}</code> Up to {usd(r.budget)} and {r.minutes} minutes for one attempt. {r.tools.length ? `Reads with ${r.tools.join(", ")}.` : "No extra tools."}</p>
    <div className="team-row">{r.jobs ? <span><strong>{Math.round((100 * r.first!) / r.jobs)}%</strong> <span className="quiet">of {plural(r.jobs, "task")} in one attempt</span></span> : <span className="quiet">{r.jobs === null ? "Works inside a check" : "No task yet"}</span>}{runs ? <span><strong>{usd(paid.reduce((n, l) => n + l.usd, 0) / runs)}</strong> <span className="quiet">for each run</span></span> : null}</div></li>; })}</ul>;
}

const RESULT = { going: ["Still going", "info"], "not measured": ["Not measured", "warning"], accepted: ["Accepted", "success"], refused: ["Refused", "neutral"] } as const;
const Cells = ({ s }: { s: TrialSide }) => <><td>{s.done}</td><td>{s.cost}</td><td>{s.attempts}</td></>;
/** Two versions of a role on the same old tasks, and what the rule says about them. */
function Trials({ live }: { live: Live }) {
  return <Section title="Trials" end={<span className="quiet">Started with “trial start”</span>}>{live.trials.length ? <div className="stack">{live.trials.map((t) => <Panel key={t.id} className="pad"><div className="trial-head"><h3>{stageName(t.role)} on {productOf(t.product).title}</h3><Badge tone={RESULT[t.result][1]}>{RESULT[t.result][0]}</Badge></div>
    <p>{t.reason}</p><p className="quiet">{t.id}, {day(t.at)}. Cost {t.cost} of at most {t.limit}. {t.times === 1 ? "One run" : `${t.times} runs`} for each task and side. Cost and attempts are averages of one run.</p>
    <div className="scroll"><table className="table nums all ledger brief"><thead><tr><th rowSpan={2}>Task</th><th colSpan={3} scope="colgroup">The role as it was</th><th colSpan={3} scope="colgroup">The new version</th></tr><tr><th>Completed</th><th>Cost</th><th>Attempts</th><th>Completed</th><th>Cost</th><th>Attempts</th></tr></thead><tbody>{t.tasks.map((x) => <tr key={x.run}><th scope="row"><a href={`#${x.run}`}>{x.title}</a></th><Cells s={x.now} /><Cells s={x.new} /></tr>)}<tr><th scope="row">All tasks</th><Cells s={t.all.now} /><Cells s={t.all.new} /></tr></tbody></table></div></Panel>)}</div>
    : <EmptyState title="No trial yet" text="A trial repeats old, merged work with two versions of a role and compares the results. It merges nothing." />}</Section>;
}

export function Agents() {
  const { runs, live } = useWorld(), lines = live ? [] : ledger(runs), [models, setModels] = useState<Record<string, string>>({ Reviewer: "GLM 5.4" });
  return <Page title="Agents" lead="Each role has its own instructions, model and budget. A flow can choose another model for one of its stages.">
    <div className="agents-top">{live ? <Real live={live} /> : <ul className="team">{TEAM.map((a) => { const mine = lines.filter((l) => l.role === a.role), model = models[a.role] ?? STEP[a.stage].model, cost = mine.reduce((n, l) => n + l.counted, 0), done = new Set(mine.map((l) => l.run)).size || 1; return <li key={a.role}><div className="team-head"><Avatar kind="agent" seed={a.role} name={a.role} size={32} /><div><h2>{a.role}</h2><p className="quiet">{a.does}</p></div></div>
      <div className="team-row"><Select size="sm" aria-label={`Model for the ${a.role.toLowerCase()}`} options={["Haiku 5.5", "Sonnet 5.6", "Opus 5.6", "GLM 5.4"].map((m) => ({ value: m, label: m }))} value={model} onChange={(m) => { setModels({ ...models, [a.role]: m }); tell("A pull request for the factory’s files is prepared"); }} /><span><strong>{a.first}%</strong> <span className="quiet">right the first time</span></span><span><strong>{usd(cost / done)}</strong> <span className="quiet">for each run</span></span></div></li>; })}</ul>}
      <aside><Panel className="pad wheel"><h2>Every model through one gateway</h2><ModelWheel label="A turning wheel of model makers. The gateway can reach any of them." /></Panel></aside></div>
    {live ? <Trials live={live} /> : null}
    <Section title="What an agent may do"><ul className="may">{MAY.map(([text, yes]) => <li key={text}><span className={yes ? "mark pass" : "mark"}><Icon name={yes ? "check" : "lock"} size={13} /><span className="only-read">{yes ? "Allowed" : "Never"}</span></span>{text}</li>)}</ul></Section>
  </Page>;
}
