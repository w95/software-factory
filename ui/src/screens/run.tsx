import { useState } from "react";
import { Avatar } from "../components/ui/avatar.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Breadcrumb } from "../components/ui/breadcrumb.tsx";
import { Button } from "../components/ui/button.tsx";
import { AlertDialog, Dialog } from "../components/ui/dialog.tsx";
import { EmptyState } from "../components/ui/empty-state.tsx";
import { SegmentedControl } from "../components/ui/segmented-control.tsx";
import { TextArea } from "../components/ui/text-area.tsx";
import { ThinkingLoader } from "../components/ui/thinking-loader.tsx";
import { ToolCallCard, ToolCallGroup } from "../components/ui/tool-call-card.tsx";
import { NOW } from "../data.ts";
import { askOf, Icon, Mark, Panel, plural, Route, StateBadge } from "../parts.tsx";
import { between, clock, costOf, day, decide, halt, minutes, productOf, since, stageName, usd } from "../store.ts";
import { STAGES, type Change, type Decision, type HiddenTest, type Question, type Run } from "../types.ts";

function Diff({ change }: { change: Change }) {
  return <div className="diffs">{change.files.map((f) => {
    let old = 1, now = 1; const added = f.lines.filter((l) => l[0] === "+").length, removed = f.lines.filter((l) => l[0] === "-").length;
    return <details key={f.path} open><summary><Icon name="file" size={14} /><code>{f.path}</code><span className="adds">+{added}</span><span className="dels">−{removed}</span></summary><div className="code" role="region" aria-label={f.path} tabIndex={0}><table><tbody>{f.lines.map((l, i) => {
      if (l[0] === "@") { old = now = Number(l.slice(1)); return null; }
      const sign = l[0]!, n = sign === "-" ? old++ : sign === "+" ? now++ : (old++, now++);
      return <tr key={i} className={sign === "+" ? "add" : sign === "-" ? "del" : ""}><td className="n">{n}</td><td className="s">{sign === "-" ? "−" : sign}</td><td><pre>{l.slice(1) || " "}</pre></td></tr>;
    })}</tbody></table></div></details>;
  })}</div>;
}
const Tests = ({ tests }: { tests: HiddenTest[] }) => <div className="tests">{tests.map((t) => <details key={t.id}><summary>{t.outcome ? <Mark outcome={t.outcome} /> : <span className="mark"><Icon name="lock" size={13} /></span>}<strong>{t.title}</strong><span className="quiet">for {t.covers.join(", ")}</span></summary>{t.saw ? <p className="saw">{t.saw}</p> : null}<ol>{t.steps.map((s) => <li key={s}>{s}</li>)}</ol></details>)}</div>;

function Requirements({ run }: { run: Run }) {
  const r = run.requirements!;
  return <div className="stack"><p className="goal">{r.goal}</p><ul className="reqs">{r.acceptance.map((a) => { const t = (run.hidden ?? []).filter((h) => h.covers.includes(a.id)), bad = t.some((h) => h.outcome === "fail"); return <li key={a.id}><code>{a.id}</code><span>{a.text}</span>{t.some((h) => h.outcome) ? <Badge tone={bad ? "danger" : "success"}>{bad ? "Not met" : "Met"}</Badge> : <span className="quiet">{plural(t.length, "hidden test")}</span>}</li>; })}</ul>
    <div className="two"><div><h3>How you will know that it helped</h3><p>{r.metric}</p></div><div><h3>Not part of this</h3><ul className="plain">{r.excluded.map((x) => <li key={x}>{x}</li>)}</ul></div></div>
    <div><h3>Hidden tests</h3><p className="quiet">The agent that builds the change never sees these. It is only told which requirement is not met.</p><Tests tests={run.hidden ?? []} /></div></div>;
}
const Plan = ({ run }: { run: Run }) => <ol className="phases">{run.plan!.map((p, i) => <li key={p.name}><h3>{run.plan!.length > 1 ? `Phase ${i + 1}: ` : ""}{p.name}</h3>{p.why ? <p className="quiet">{p.why}</p> : null}<div className="parts">{p.changes.map((c) => <div key={c.component}><strong>{c.component}</strong><p>{c.task}</p>{c.contract ? <p className="quiet">{c.contract}</p> : null}</div>)}</div>{p.packages?.map((x) => <p key={x.name} className="pack">New package <code>{x.name}</code>: {x.why}</p>)}</li>)}</ol>;

function Findings({ run }: { run: Run }) {
  const checks = run.checks ?? [], first = checks.filter((c) => c.outcome !== "pass"), passed = checks.filter((c) => c.outcome === "pass"), remarks = run.remarks ?? [];
  return <div className="stack">{first.length + remarks.length ? <div><h3>Read this first</h3><ul className="finds">{first.map((c) => <li key={c.name}><Mark outcome={c.outcome} /><div><strong>{c.name}{c.outcome === "error" ? ": could not check" : ""}</strong><p>{c.detail}</p></div></li>)}{remarks.map((r) => <li key={r.title}><Mark outcome="warn" /><div><strong>{r.title}</strong> {r.proven ? <Badge tone="purple">Proven, but rare</Badge> : null}<p>{r.text}</p></div></li>)}</ul></div> : null}
    {passed.length ? <div><h3>Passed: {passed.length}</h3><ul className="passed">{passed.map((c) => <li key={c.name}><Mark outcome="pass" /><strong>{c.name}</strong><span className="quiet">{c.detail}</span></li>)}</ul></div> : null}</div>;
}

const NEXT: Record<Question["kind"], string> = { requirements: "Nothing is built yet. Next comes a plan.", plan: "Nothing is merged yet. The builders start with the first phase.", change: "Your approval merges exactly this version.", help: "Without an answer, nothing happens and nothing is spent." };
function Answer({ run, q }: { run: Run; q: Question }) {
  const [open, setOpen] = useState<"changes" | "retry" | null>(null), [note, setNote] = useState(""), give = (d: Decision, text = "") => { setOpen(null); decide(run.id, d, text); }, bad = (run.checks ?? []).filter((c) => c.outcome === "fail" || c.outcome === "error");
  const title = open === "changes" ? "What should change?" : "Give the agent a hint", send = () => { if (note.trim()) give(open!, note.trim()); };
  return <div className="sign"><div><p>{NEXT[q.kind]}</p><p className="quiet">Version <code>{q.version}</code></p></div><div className="sign-buttons">
    {q.kind === "help" ? <AlertDialog trigger={<Button variant="secondary">Accept anyway</Button>} title="Accept it although checks did not pass?" description="The change goes on to a pull request. This is written into the log with your name." confirmLabel="Accept anyway" onConfirm={() => give("override")}><ul className="plain">{bad.map((c) => <li key={c.name}><strong>{c.name}</strong>: {c.detail}</li>)}</ul></AlertDialog> : <Button variant="secondary" onClick={() => setOpen("changes")}>Ask for changes</Button>}
    {q.kind === "help" ? <Button onClick={() => setOpen("retry")}>Give a hint</Button> : <Button onClick={() => give("approve")}>{q.kind === "change" ? "Approve and merge" : "Approve"}</Button>}</div>
    <Dialog open={open !== null} onOpenChange={(o) => { if (!o) setOpen(null); }} title={title} description={open === "changes" ? "The agent gets your words and makes a new version. You are asked again about that one." : "The agent works again with your hint. Do not name the hidden test itself."} footer={<><Button variant="secondary" onClick={() => setOpen(null)}>Cancel</Button><Button onClick={send} disabled={!note.trim()}>Send</Button></>}><TextArea aria-label={title} value={note} onChange={(e) => setNote(e.target.value)} minRows={4} maxLength={4000} onSubmitShortcut={send} /></Dialog></div>;
}

function Agents({ run }: { run: Run }) {
  return <div className="agents">{run.workers!.map((w) => <section key={w.component}><header><Avatar kind="agent" seed={w.component} name={`${w.role} for ${w.component}`} working /><div><h3>{w.role} for {w.component}</h3><p className="quiet">{w.model}</p></div><p className="spent"><strong>{usd(w.spent)}</strong> <span className="quiet">of {usd(w.budget)}</span></p></header><ToolCallGroup runningLabel={`${w.calls.length} tools, working`} defaultOpen>{w.calls.map((c, i) => <ToolCallCard key={i} name={c.name} summary={c.summary} status={c.status} args={c.args} result={c.status === "error" ? undefined : c.result} error={c.status === "error" ? String(c.result) : undefined} openOnError={false} duration={c.ms} />)}</ToolCallGroup></section>)}</div>;
}
const Log = ({ run }: { run: Run }) => <aside className="log" aria-label="What happened"><h2>What happened</h2>{STAGES.map((s) => { const mine = run.log.filter((e) => e.stage === s); return mine.length ? <section key={s}><h3>{stageName(s)}{run.costs[s] ? <span className="quiet">{usd(run.costs[s])}</span> : null}</h3><ol>{mine.map((e, i) => <li key={i} className={e.tone}><time>{clock(e.at)}</time><div><p>{e.text}</p>{e.detail ? <p className="quiet">{e.detail}</p> : null}</div></li>)}</ol></section> : null; })}</aside>;

export function RunPage({ run }: { run: Run }) {
  const q = run.question, lines = (run.changes ?? []).flatMap((c) => c.files).flatMap((f) => f.lines).filter((l) => /^[+-]/.test(l)).length, tests = run.hidden ?? [];
  const tabs = [
    ...(run.checks?.length && (run.changes || run.plan) ? [{ value: "checks", label: "Checks", count: run.checks.length }] : []), ...(run.workers ? [{ value: "agents", label: "Agents", count: run.workers.length }] : []), ...(run.changes ? [{ value: "changes", label: "Code", count: run.changes.flatMap((c) => c.files).length }] : []),
    ...(run.plan ? [{ value: "plan", label: "Plan" }] : []), ...(run.requirements ? [{ value: "requirements", label: "Requirements", count: run.requirements.acceptance.length }] : []), ...(run.evidence ? [{ value: "evidence", label: "Evidence", count: run.evidence.length }] : []),
  ];
  const first = q?.kind === "plan" ? "plan" : run.workers ? "agents" : tabs[0]?.value ?? "", [tab, setTab] = useState(first), on = tabs.some((t) => t.value === tab) ? tab : first;
  return <div className="run">
    <Breadcrumb items={[{ label: "Runs", href: "#runs" }, { label: run.title }]} />
    <header className="run-head"><div><h1>{run.title}</h1><p className="facts"><StateBadge state={run.state} size="md" /><span>{productOf(run.product).title}</span><span>{day(run.started)}</span>{run.pull ? <span className="pull"><Icon name="pull" size={14} />Pull request {run.pull}{run.merged ? ", merged" : ""}</span> : null}</p></div>
      <dl><div><dt>Cost</dt><dd>{usd(costOf(run))}</dd></div><div><dt>{run.ended ? "Took" : "Running for"}</dt><dd>{minutes(between(run.started, run.ended ?? NOW))}</dd></div>{tests.some((t) => t.outcome) ? <div><dt>Hidden tests</dt><dd>{tests.filter((t) => t.outcome === "pass").length} of {tests.length}</dd></div> : null}{run.repairs ? <div><dt>Repairs</dt><dd>{run.repairs}</dd></div> : null}</dl></header>
    <Route run={run} />
    <div className="run-body"><div className="work">
      {q ? <section className="decision" aria-label="Your decision"><header><h2>{q.title ?? `${askOf(q)}?`}</h2><span>Waiting {since(q.since)}</span></header>{q.reason ? <p>{q.reason}</p> : run.changes ? <p><strong>{run.changes[0]!.title}.</strong> {run.changes[0]!.summary} {plural(lines, "changed line")}.</p> : null}<Answer run={run} q={q} /></section> : null}
      {run.outside && !run.ended ? <p className="outside">{run.state === "working" ? <ThinkingLoader variant="plain" size="sm" phases={[run.outside]} /> : run.outside}</p> : null}
      {run.end && run.state !== "finished" ? <p className={`outside ${run.state}`}>{run.end}.</p> : null}
      {tabs.length ? <><div className="tabs">{tabs.length > 1 ? <SegmentedControl aria-label="Parts of this run" kind="tabs" variant="underline" options={tabs.map((t) => ({ ...t, controls: "part" }))} value={on} onChange={setTab} /> : null}</div>
        <div id="part" role={tabs.length > 1 ? "tabpanel" : undefined}><Panel className="pad">{on === "checks" ? <Findings run={run} /> : on === "agents" ? <Agents run={run} /> : on === "changes" ? run.changes!.map((c) => <Diff key={c.version} change={c} />) : on === "plan" ? <Plan run={run} /> : on === "requirements" ? <Requirements run={run} /> : <ul className="files">{run.evidence!.map((e) => <li key={e.name}><Icon name="file" /><span><strong>{e.name}</strong><span className="quiet">{stageName(e.stage)}, {e.size}</span></span><span className="quiet">Unchanged since it was saved <code>{e.print}</code></span></li>)}</ul>}</Panel></div></>
        : <Panel className="pad"><h3>The request</h3><p>{run.request}</p>{run.ended ? null : <EmptyState bare title="Nothing to see yet" text="The requirements show up here first." icon={<Icon name="hand" size={20} />} />}</Panel>}
      {run.ended ? null : <p className="end"><AlertDialog danger trigger={<Button variant="ghost" size="sm" icon={<Icon name="stop" />}>Stop this run</Button>} title="Stop this run?" description={`${usd(costOf(run))} was spent so far. A stopped run cannot go on later. The log and the files are kept.`} confirmLabel="Stop the run" onConfirm={() => halt(run.id)} /></p>}
    </div><Log run={run} /></div>
  </div>;
}
