import { useEffect, useState } from "react";
import { Avatar } from "../components/ui/avatar.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Breadcrumb } from "../components/ui/breadcrumb.tsx";
import { Button } from "../components/ui/button.tsx";
import { CodeBlock } from "../components/ui/code-block.tsx";
import { CommentThread, type ThreadMessage } from "../components/ui/comment-thread.tsx";
import { AlertDialog, Dialog } from "../components/ui/dialog.tsx";
import { EmptyState } from "../components/ui/empty-state.tsx";
import { MessageActions } from "../components/ui/message-actions.tsx";
import { NumberTicker } from "../components/ui/number-ticker.tsx";
import { Popover } from "../components/ui/popover.tsx";
import { Rating } from "../components/ui/rating.tsx";
import { ScrollArea } from "../components/ui/scroll-area.tsx";
import { Select } from "../components/ui/select.tsx";
import { SegmentedControl } from "../components/ui/segmented-control.tsx";
import { Separator } from "../components/ui/separator.tsx";
import { Loading, Skeleton } from "../components/ui/skeleton.tsx";
import { TextArea } from "../components/ui/text-area.tsx";
import { ThinkingLoader } from "../components/ui/thinking-loader.tsx";
import { ToggleGroup } from "../components/ui/toggle-group.tsx";
import { ToolCallCard, ToolCallGroup } from "../components/ui/tool-call-card.tsx";
import { NOW } from "../data.ts";
import { askOf, Icon, Made, Mark, Panel, plural, Route, StateBadge } from "../parts.tsx";
import { answer, between, clock, costIn, costOf, day, decide, flowNamed, halt, minutes, productOf, ask, reopen, since, stageName, tell, usd, useWorld } from "../store.ts";
import { pathOf } from "../flows.ts";
import { LineChart } from "../charts.tsx";
import { Cause } from "./faults.tsx";
import { CallsOfRun, Got, useData, Waiting } from "./calls.tsx";
import { compared, DesignTab } from "./design.tsx";
import { ProductMap } from "./map.tsx";
import { Pick, Problems } from "./problems.tsx";
import { STAGES, type Change, type Decision, type Evidence, type FileChange, type HiddenTest, type KeyAsked, type Proof as Saved, type Question, type Run, type Sketch } from "../types.ts";

const VIEWS = [{ value: "only", label: "Only what changed" }, { value: "wrap", label: "Wrap long lines" }];
/** What a person already read stays out of the first part: it holds only what is new since the version before. */
function Diff({ change: c }: { change: Change }) {
  const [view, setView] = useState<string[]>([]);
  return <div className={view.includes("wrap") ? "diffs wrap" : "diffs"}><ToggleGroup size="sm" variant="buttons" aria-label="How the code is shown" items={VIEWS} value={view} onChange={setView} />
    {c.since ? <section className="since" aria-label="Changed since the version before"><h3>Changed since the version before</h3>{c.since.length ? <Code files={c.since} view={view} /> : <p>The code is the same. Only its starting point moved to a newer main branch.</p>}</section> : null}{c.since ? <h3>The full change</h3> : null}<Code files={c.files} view={view} /></div>;
}
function Code({ files, view }: { files: FileChange[]; view: string[] }) {
  return <>{files.map((f) => {
    let old = 1, now = 1; const added = f.lines.filter((l) => l[0] === "+").length, removed = f.lines.filter((l) => l[0] === "-").length;
    return <details key={f.path} open={f.lines.length <= 600}><summary><Icon name="file" size={14} /><code>{f.path}</code><span className="adds">+{added}</span><span className="dels">−{removed}</span>{f.note ? <span className="quiet">{f.note}</span> : null}</summary><div className="code" role="region" aria-label={f.path} tabIndex={0}><table><tbody>{f.lines.map((l, i) => {
      if (l[0] === "@") { const [a, b] = l.slice(1).split(",").map(Number); old = a!; now = b ?? a!; return null; }
      const sign = l[0]!, n = sign === "-" ? old++ : sign === "+" ? now++ : (old++, now++);
      if (sign === " " && view.includes("only")) return null;
      return <tr key={i} className={sign === "+" ? "add" : sign === "-" ? "del" : ""}>{f.bare ? null : <td className="n">{n}</td>}<td className="s">{sign === "-" ? "−" : sign}</td><td><pre>{l.slice(1) || " "}</pre></td></tr>;
    })}</tbody></table></div></details>;
  })}</>;
}
const Tests = ({ tests }: { tests: HiddenTest[] }) => <div className="tests">{tests.map((t) => <details key={t.id}><summary>{t.outcome ? <Mark outcome={t.outcome} /> : <span className="mark"><Icon name="lock" size={13} /></span>}<strong>{t.title}</strong><span className="quiet">for {t.covers.join(", ")}</span></summary>{t.saw ? <p className="saw">{t.saw}</p> : null}<ol>{t.steps.map((s, i) => <li key={i}>{s}</li>)}</ol></details>)}</div>;

function Requirements({ run }: { run: Run }) {
  const r = run.requirements!;
  return <div className="stack">{r.title ? <h3>{r.title}</h3> : null}<p className="goal">{r.goal}</p><ul className="reqs">{r.acceptance.map((a) => { const t = (run.hidden ?? []).filter((h) => h.covers.includes(a.id)), bad = t.some((h) => h.outcome === "fail"); return <li key={a.id}><code>{a.id}</code><span>{a.text}</span>{t.some((h) => h.outcome) ? <Badge tone={bad ? "danger" : "success"}>{bad ? "Not met" : "Met"}</Badge> : <span className="quiet">{plural(t.length, "hidden test")}</span>}</li>; })}</ul>
    <div className="two"><div><h3>How you will know that it helped</h3><p>{r.metric}</p></div>{r.excluded.length ? <div><h3>Not part of this</h3><ul className="plain">{r.excluded.map((x) => <li key={x}>{x}</li>)}</ul></div> : null}</div>
    <div><h3>Hidden tests</h3><p className="quiet">The agent that builds the change never sees these. It is only told which requirement is not met.</p><Tests tests={run.hidden ?? []} /></div></div>;
}
const KEY_STATE = { saved: "The key is saved.", missing: "The key is not saved yet. You can approve now, and the work waits for the key.", elsewhere: "The key is saved for another address, so it cannot be used here.", unusable: "What is saved cannot be used as a key." };
const TestKey = ({ k, at }: { k: KeyAsked; at: string }) => <div className="pack"><p>Uses the test key <code>{k.name}</code> at <code>{at}</code>, only for these requests, at most {k.most} in each attempt and each test run:</p><ul className="plain">{k.requests.map((r) => <li key={r}><code>{r}</code></li>)}</ul>
  <p className="quiet">The factory adds it outside of the sandbox, in the header <code>{k.header}</code>. The agent cannot read it, but it can send these requests and sees the answers.</p>
  <p>{k.state ? KEY_STATE[k.state] : "Whether the key is saved is not known now."}{k.state === "saved" ? "" : <> To save a test key, never a real one: <code>{k.command}</code></>}</p></div>;
const Plan = ({ run }: { run: Run }) => <>{run.diagnosis ? <><Cause run={run} /><h3 className="cause-plan">The repair</h3></> : null}<ol className="phases">{run.plan!.map((p, i) => <li key={p.name}><h3>{run.plan!.length > 1 ? `Phase ${i + 1}: ` : ""}{p.name}</h3>{p.why ? <p className="quiet">{p.why}</p> : null}<div className="parts">{p.changes.map((c) => <div key={c.component}><strong>{c.component}</strong><p>{c.task}</p>{c.contract ? <p className="quiet">{c.contract}</p> : null}</div>)}</div>{p.packages?.map((x) => <p key={x.name} className="pack">New package <code>{x.name}</code>: {x.why}</p>)}{p.hosts?.map((x) => <p key={`${x.component} ${x.name}`} className="pack">Opens the address <code>{x.name}</code> for {x.component}, in this run only: {x.why}</p>)}{p.hosts?.map((x) => x.key ? <TestKey key={`${x.component} ${x.name}`} k={x.key} at={x.name} /> : null)}</li>)}</ol></>;

const Drawing = ({ s }: { s: Sketch }) => <figure className="sketch"><div aria-hidden="true">{s.blocks.map((b, i) => <i key={i} className={b}>{b === "list" ? <><b /><b /><b /></> : b === "map" ? <svg viewBox="0 0 120 70" preserveAspectRatio="xMidYMid slice"><path d="M0 48 30 40 58 52 88 34 120 42M22 0 34 70M84 0 76 70" /><g><circle cx="26" cy="24" r="3.500" /><circle cx="54" cy="36" r="3.500" /><circle cx="92" cy="18" r="3.500" /><circle cx="66" cy="60" r="3.500" /></g></svg> : null}</i>)}</div><figcaption><strong>{s.name}</strong><span className="quiet">{s.note}</span></figcaption></figure>;
const Outcome = ({ run }: { run: Run }) => { const r = run.result!; return <div className="stack"><p className="goal">{r.now}{r.unit} instead of {r.goal}{r.unit}</p><LineChart label={r.metric} unit={r.unit} goal={r.goal} points={r.days.map((y, i) => ({ x: `Day ${1 + Math.round((i * 27) / (r.days.length - 1))}`, y }))} /><div><h3>What the factory suggests</h3><p>{r.why}</p></div></div>; };

const REVIEW = "The change does what the requirements say, and it reads only the notes of the signed-in person. I would escape titles that start with an equals sign. That is rare, so I do not stop the work for it.";
function Findings({ run }: { run: Run }) {
  const real = !!run.path;
  const checks = run.checks ?? [], first = checks.filter((c) => c.outcome !== "pass"), passed = checks.filter((c) => c.outcome === "pass"), remarks = run.remarks ?? [];
  return <div className="stack">{first.length + remarks.length ? <div><h3>Read this first</h3><ul className="finds">{first.map((c, i) => <li key={i}><Mark outcome={c.outcome} /><div><strong>{c.name}{c.outcome === "error" ? ": could not check" : ""}</strong><p className="why">{c.detail}</p></div></li>)}{remarks.map((r, i) => <li key={`r${i}`}><Mark outcome="warn" /><div><strong>{r.title}</strong> {r.proven ? <Badge tone="purple">Proven, but rare</Badge> : null}<p className="why">{r.text}</p></div></li>)}</ul></div> : null}
    {remarks.length && !real ? <div className="review"><h3>What the second agent says</h3><p>{REVIEW}</p><MessageActions text={REVIEW} actions={["copy", "feedback"]} quiet={false} reasons={["Too strict", "Missed something", "Hard to follow"]} label="The second agent's review" onFeedback={(k) => { if (k) tell("Thank you. This can become a lesson."); }} /></div> : null}
    {passed.length ? <div><h3>Passed: {passed.length}</h3><ul className="passed">{passed.map((c, i) => <li key={i}><Mark outcome="pass" /><strong>{c.name}</strong><span className="quiet">{c.detail}</span></li>)}</ul></div> : null}</div>;
}

const NEXT: Record<Question["kind"], string> = { problem: "The analyst turns your choice into requirements.", map: "Nothing in the product changes. After your approval, “factory product” and the name of this run give you the product file.", design: "Nothing is built yet. Next comes a plan.", result: "Your answer goes back to research, so the next idea starts from it.", requirements: "Nothing is built yet. Next comes a plan.", plan: "Nothing is merged yet. The builders start with the first phase.", change: "Your approval merges exactly this version.", help: "Without an answer, nothing happens and nothing is spent.", document: "Nothing goes on before you answer." };
/** What an approval is bound to. */
function Version({ run, version }: { run: Run; version: string }) {
  const [open, setOpen] = useState(false), files = (run.changes ?? []).flatMap((c) => c.files);
  return <span className="version">Version <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}><code>{version}</code></button><Popover open={open} onClose={() => setOpen(false)} title="This exact version" description="Your answer counts for this one only. If anything changes, you are asked again." width={300}><Separator /><ul className="plain">{files.length ? files.map((f) => <li key={f.path}><code>{f.path}</code></li>) : <li>{run.problems ? "The problems and their sources" : run.map ? "The map and its proofs" : run.sketches || run.question?.kind === "design" ? "The screens and the exact files of the prototype" : run.result ? "The numbers of the last four weeks" : run.plan ? "The plan and its phases" : "The requirements and the hidden tests"}</li>}</ul></Popover></span>;
}
const LABEL: Record<string, string> = { stop: "Stop the run", retry: "Try again", override: "Accept anyway", rollback: "Go back", continue: "Allow more budget" };
/** Without an answer to these, no other change of the same product goes live. */
const HOLDS = ["release failed", "release unclear", "rollback failed"], ON_LIVE = [...HOLDS, "release", "release blocked", "rolled back"];
/** Where something is live, in words. Only an address that people can open is a link. */
const Where = ({ product, component, environment }: { product: string; component: string; environment: string }) => <><strong>{productOf(product).title}</strong> ({component}) in {environment}</>;
const Address = ({ at }: { at?: string }) => at ? <a href={at} rel="noreferrer">{at}</a> : <span className="quiet">It has no public address yet</span>;
/** Said before the approval, because the merge is the last moment to say no. */
const GoesLive = ({ q, product }: { q: Question; product: string }) => <div className="outside why" role="note"><p><strong>{q.merges === "person" ? "When it is merged, it also goes live." : "Your approval also puts it live."}</strong> The factory then checks the live version, and goes back by itself if it does not work.</p><ul className="plain">{q.live!.map((x) => <li key={x.component}><Where product={product} component={x.component} environment={x.environment} />. <Address at={x.address} />{x.data.length ? <p><strong>This changes stored data</strong> ({x.data.slice(0, 5).join(", ")}{x.data.length > 5 ? ` and ${x.data.length - 5} more` : ""}). Going back would bring back the code and not the data, so the factory asks you instead of going back by itself.</p> : null}{x.first ? <p>This is the first release here, so there is no earlier version to go back to. If it does not work, the factory asks you.</p> : null}</li>)}</ul></div>;
const RELEASE: Record<string, [string, "success" | "warning" | "danger" | "info" | "neutral"]> = { deploying: ["Going live", "info"], held: ["Waits for your answer", "danger"], rolling_back: ["Going back", "warning"], live: ["Live", "success"], included: ["Was live already", "success"], rolled_back: ["Rolled back", "danger"], failed: ["Unknown", "danger"], dropped: ["Not put live", "neutral"] };
function Released({ run }: { run: Run }) {
  const r = run.release!, [text, tone] = RELEASE[r.state] ?? [r.state, "neutral"];
  return <section className="outside why" aria-label="On the live product"><p><Badge tone={tone}>{text}</Badge> <span className="quiet">{day(r.at)} {clock(r.at)}</span></p><ul className="plain">{r.parts.map((p) => <li key={p.component}><Where product={run.product} component={p.component} environment={p.environment} />: {r.state === "rolled_back" ? <>back to <code>{p.previous?.slice(0, 12)}</code>, without <code>{p.commit.slice(0, 12)}</code></> : r.state === "failed" ? <>tried <code>{p.commit.slice(0, 12)}</code>. Look at the product yourself</> : <><code>{p.commit.slice(0, 12)}</code>{p.previous && r.state !== "dropped" ? <>, before it <code>{p.previous.slice(0, 12)}</code></> : null}</>}. <Address at={p.address} /></li>)}</ul>{r.reason && !run.question?.reason ? <p>{r.reason}</p> : null}</section>;
}
/** The answers that the engine takes for this question. Each one is tied to what is on the screen. */
function Real({ run, q, onDone }: { run: Run; q: Question; onDone: (ok: boolean) => Promise<void> }) {
  const [open, setOpen] = useState<"changes" | "retry" | null>(null), [note, setNote] = useState(""), [busy, setBusy] = useState(false), can = (d: string) => q.answers!.includes(d as Decision), bad = (run.checks ?? []).filter((c) => c.outcome === "fail" || c.outcome === "error"), merges = q.kind === "change" && q.merges === "factory", onLive = ON_LIVE.includes(q.why ?? "");
  const give = (d: string, text = "", choice?: string) => { if (busy) return; setBusy(true); void answer(run, d, text, onDone, choice).then((ok) => { if (ok) setOpen(null); setBusy(false); }); }, send = () => { if (note.trim() && open) give(open, note.trim()); };
  const next = !can("approve") && !can("pick") && q.kind !== "help" ? "It cannot be approved from here." : q.kind === "change" ? (merges ? NEXT.change : q.merges === "person" ? "After your approval, somebody merges it on GitHub." : "Your approval lets the run go on.") : HOLDS.includes(q.why ?? "") ? "Until you answer, nothing else of this product goes live." : onLive ? "The change is merged. Only the live product is decided here." : NEXT[q.kind], title = open === "changes" ? "What should change?" : "Give the agent a hint";
  return <div className={can("pick") ? "sign tall" : "sign"}><div><p>{next}</p><p className="quiet">{q.version ? <Version run={run} version={q.version} /> : null}{q.more ? ` ${plural(q.more, "more question")} of this run` : ""}</p></div><div className="sign-buttons">
    {can("stop") ? <AlertDialog danger trigger={<Button variant="ghost" disabled={busy}>{LABEL.stop}</Button>} title="Stop this run?" description={aboutStop(run)} confirmLabel="Stop the run" onConfirm={() => give("stop")} /> : null}
    {can("override") ? <AlertDialog trigger={<Button variant="secondary" disabled={busy}>{LABEL.override}</Button>} title="Accept it although checks did not pass?" description="Checks that waited because of this run now on the same version, for example the independent review. If they find nothing, the work goes on. If they find a problem, it is repaired or you are asked again. Your answer is written into the log with your name." confirmLabel="Accept anyway" onConfirm={() => give("override")}><ul className="plain">{bad.map((c, i) => <li key={i}><strong>{c.name}</strong>: {c.outcome === "error" ? "could not check. " : ""}{c.detail}</li>)}</ul></AlertDialog> : null}
    {can("retry") && q.why !== "month" && q.why !== "fault" && !onLive ? <Button variant="secondary" disabled={busy} onClick={() => setOpen("retry")}>Give a hint</Button> : null}{can("changes") ? <Button variant="secondary" disabled={busy} onClick={() => setOpen("changes")}>Ask for changes</Button> : null}
    {can("retry") ? <Button disabled={busy} onClick={() => give("retry")}>{q.why === "month" || q.why === "release unclear" ? "Look again" : LABEL.retry}</Button> : null}{can("rollback") ? <AlertDialog danger trigger={<Button disabled={busy}>{LABEL.rollback}</Button>} title="Go back to the version from before?" description="The product's own pipeline puts it live again. This brings back the code and not the data." confirmLabel="Go back" onConfirm={() => give("rollback")} /> : null}{can("continue") ? <Button disabled={busy} onClick={() => give("continue")}>{LABEL.continue}</Button> : null}{can("pick") ? <Pick run={run} busy={busy} onPick={(id) => give("pick", "", id)} /> : null}{can("approve") ? <Button disabled={busy} onClick={() => give("approve")}>{busy ? "Saving" : merges ? (q.live ? "Approve and put live" : "Approve and merge") : q.why === "release" ? "Put it live" : "Approve"}</Button> : null}</div>
    <Dialog open={open !== null} onOpenChange={(o) => { if (!o) setOpen(null); }} title={title} description={open === "changes" ? "The agent gets your words and makes a new version. You are asked again about that one." : "The agent works again with your hint. Without one, the factory first looks whether the problem is gone."} footer={<><Button variant="secondary" onClick={() => setOpen(null)}>Cancel</Button><Button onClick={send} disabled={busy || !note.trim()}>Send</Button></>}><TextArea aria-label={title} value={note} onChange={(e) => setNote(e.target.value)} minRows={4} maxLength={4000} onSubmitShortcut={send} /></Dialog></div>;
}
/** A new version can arrive while somebody reads the old one. Then the buttons wait until the change was noticed. */
function Guarded({ run, q, onDone }: { run: Run; q: Question; onDone: (ok: boolean) => Promise<void> }) {
  const id = `${q.topic} ${q.artifact}`, [read, setRead] = useState(id);
  if (read !== id) return <div className="sign" role="alert"><div><p>This changed while you were reading. Please read it again before you answer.</p></div><div className="sign-buttons"><Button onClick={() => setRead(id)}>Show the answers</Button></div></div>;
  return <Real key={id} run={run} q={q} onDone={onDone} />;
}
/** Opens the change itself, before the answer. Whatever happens to it, the answer stays possible. */
function Preview({ run, again }: { run: Run; again: () => Promise<void> }) {
  const p = run.preview!, [busy, setBusy] = useState(false), open = () => { setBusy(true); void reopen(run).then(again).catch(() => {}).then(() => setBusy(false)); };
  return <div className="sign preview"><div aria-live="polite">{p.state === "starting" ? <ThinkingLoader variant="plain" size="sm" phases={["Starting a preview of this version"]} /> : <p><strong>{p.state === "ready" ? "This version is running." : p.state === "failed" ? "The preview did not work. You can answer without it." : "The preview is closed."}</strong>{p.state === "ready" ? ` It closes ${day(p.closes!)} at ${clock(p.closes!)}. Each visit gives it another hour, up to a day.` : p.state === "closed" ? ` ${p.reason}` : ""}</p>}
    {p.state === "ready" && p.about ? <p className="quiet">{p.about}</p> : null}{p.state === "failed" ? <details><summary>Why</summary><pre>{p.reason}</pre></details> : null}</div>
    {p.state === "ready" ? <div className="sign-buttons"><Button variant="secondary" onClick={() => window.open(p.url, "_blank", "noopener,noreferrer")}>Open preview</Button></div> : p.state === "starting" ? null : <div className="sign-buttons"><Button variant="secondary" disabled={busy} onClick={open}>{p.state === "failed" ? "Try again" : "Start a preview"}</Button></div>}</div>;
}
function Answer({ run, q }: { run: Run; q: Question }) {
  const [open, setOpen] = useState<"changes" | "retry" | null>(null), [note, setNote] = useState(""), give = (d: Decision, text = "") => { setOpen(null); decide(run.id, d, text); }, bad = (run.checks ?? []).filter((c) => c.outcome === "fail" || c.outcome === "error");
  const title = open === "changes" ? "What should change?" : "Give the agent a hint", send = () => { if (note.trim()) give(open!, note.trim()); };
  const [pick, setPick] = useState(run.problems?.[0]?.id);
  return <div className="sign"><div><p>{NEXT[q.kind]}</p><p className="quiet"><Version run={run} version={q.version} /></p></div><div className="sign-buttons">
    {q.kind === "problem" ? <Select aria-label="The problem to solve" options={run.problems!.map((p) => ({ value: p.id, label: p.title, description: p.people }))} value={pick} onChange={setPick} /> : null}
    {q.kind === "result" ? <><Button variant="secondary" onClick={() => give("remove")}>Remove it</Button><Button variant="secondary" onClick={() => give("keep")}>Keep it</Button></> : q.kind === "problem" ? null : q.kind === "help" ? <AlertDialog trigger={<Button variant="secondary">Accept anyway</Button>} title="Accept it although checks did not pass?" description="Checks that waited because of this run now, for example the independent review. If they find nothing, the change goes on to a pull request. This is written into the log with your name." confirmLabel="Accept anyway" onConfirm={() => give("override")}><ul className="plain">{bad.map((c) => <li key={c.name}><strong>{c.name}</strong>: {c.detail}</li>)}</ul></AlertDialog> : <Button variant="secondary" onClick={() => setOpen("changes")}>Ask for changes</Button>}
    {q.kind === "problem" ? <Button onClick={() => give("pick", run.problems!.find((p) => p.id === pick)!.title)}>Solve this one</Button> : q.kind === "result" ? <Button onClick={() => give("rework")}>One more round</Button> : q.kind === "help" ? <Button onClick={() => setOpen("retry")}>Give a hint</Button> : <Button onClick={() => give("approve")}>{q.kind === "change" ? "Approve and merge" : "Approve"}</Button>}</div>
    <Dialog open={open !== null} onOpenChange={(o) => { if (!o) setOpen(null); }} title={title} description={open === "changes" ? "The agent gets your words and makes a new version. You are asked again about that one." : "The agent works again with your hint. Do not name the hidden test itself."} footer={<><Button variant="secondary" onClick={() => setOpen(null)}>Cancel</Button><Button onClick={send} disabled={!note.trim()}>Send</Button></>}><TextArea aria-label={title} value={note} onChange={(e) => setNote(e.target.value)} minRows={4} maxLength={4000} onSubmitShortcut={send} /></Dialog></div>;
}

function Agents({ run }: { run: Run }) {
  return <div className="agents">{run.workers!.map((w) => <section key={w.component}><header><Avatar kind="agent" seed={w.component} name={`${w.role} for ${w.component}`} working /><div><h3>{w.role} for {w.component}</h3><p className="quiet">{w.model}</p></div><p className="spent"><strong>{usd(w.spent)}</strong> <span className="quiet">of {usd(w.budget)}</span></p></header><ToolCallGroup runningLabel={`${w.calls.length} tools, working`} defaultOpen>{w.calls.map((c, i) => <ToolCallCard key={i} name={c.name} summary={c.summary} status={c.status} args={c.args} result={c.status === "error" ? undefined : c.result} error={c.status === "error" ? String(c.result) : undefined} openOnError={false} duration={c.ms} />)}</ToolCallGroup></section>)}</div>;
}
const ago = (minutes: number) => Date.now() - minutes * 60_000, BUILDER = { name: "Builder", assistant: true }, SAM = { name: "Sam Example" };
const COMMENTS: Record<string, ThreadMessage[]> = { "run-1042": [
  { id: "c1", author: SAM, createdAt: ago(35), text: "Why is the test for “Exports are coming soon” gone?" },
  { id: "c2", author: BUILDER, createdAt: ago(33), text: "That sentence is no longer on the page, because the download button took its place. I replaced the test with one for the button.", status: "Read 2 files", details: ["src/pages/settings.ts", "test/settings.test.ts"] },
] };
const reply = () => new Promise<ThreadMessage>((done) => setTimeout(() => done({ id: `a${Date.now()}`, author: BUILDER, createdAt: Date.now(), text: "Noted. Press “Ask for changes” if I should change the code. A comment alone changes nothing." }), 1400));

/** One saved file. It loads for a moment, so that this state can be seen too. */
function Proof({ e, onClose }: { e: Evidence; onClose: () => void }) {
  const [ready, setReady] = useState(false);
  useEffect(() => { const t = setTimeout(() => setReady(true), 900); return () => clearTimeout(t); }, []);
  return <Dialog open onOpenChange={(o) => { if (!o) onClose(); }} title={e.name} description={`${stageName(e.stage)}, ${e.size}. Unchanged since it was saved.`} footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
    {ready ? <CodeBlock language="text" code={`saved    2026-12-30 10:31\nprint    ${e.print}\nsandbox  clean, second one\n\nThis is a preview. The real file is shown here.`} filename={`${e.name.toLowerCase().replace(/\W+/g, "-")}.txt`} /> : <Loading label="Loading the file"><div className="ghost"><Skeleton width="45%" /><Skeleton width="80%" /><Skeleton width="65%" /><Skeleton width="72%" /></div></Loading>}</Dialog>;
}
const Files = ({ run }: { run: Run }) => { const [at, setAt] = useState<Evidence | null>(null); return <><ul className="files">{run.evidence!.map((e, i) => <li key={i}><Icon name="file" /><span><strong>{e.name}</strong><span className="quiet">{stageName(e.stage)}{e.size ? `, ${e.size}` : ""}{e.at ? `, ${day(e.at)} ${clock(e.at)}. ${e.from}` : ""}</span></span><span className="quiet">{e.id ? "Fingerprint" : "Unchanged since it was saved"} <code>{e.print}</code></span><Button variant="secondary" size="sm" aria-label={`Open ${e.name}`} onClick={() => { if (e.id) location.hash = `${run.id}/evidence/${e.id}`; else setAt(e); }}>Open</Button></li>)}</ul>{at ? <Proof e={at} onClose={() => setAt(null)} /> : null}</>; };

const WHO = { told: "What the agent was told", agent: "The agent", did: "Did", got: "Result" };
/** A real saved file on its own page, so that it has an address and enough room. */
export function EvidencePage({ run, id }: { run: Run; id: string }) {
  const picture = run.evidence?.find((e) => e.id === id && e.picture); return picture ? <Picture run={run} e={picture} /> : <Text run={run} id={id} />;
}
const Way = ({ run, name }: { run: Run; name: string }) => <Breadcrumb items={[{ label: productOf(run.product).title, href: `#projects/${run.product}` }, { label: run.title, href: `#${run.id}` }, { label: "Evidence", href: `#${run.id}/evidence` }, { label: name }]} />;
function Picture({ run, e }: { run: Run; e: Evidence }) {
  const [lost, setLost] = useState(false);
  return <div className="run"><Way run={run} name={e.name} />{lost ? <EmptyState title="This picture cannot be shown" text="It is missing on the machine of the factory, or it is different from when it was saved." /> : <><header className="run-head"><div><h1>{e.name}</h1><p className="quiet">{e.from}. This picture is the same as when it was saved.</p></div></header><Panel className="pad"><img className="whole-shot" src={`data/runs/${run.id}/evidence/${e.id}`} alt={e.name} onError={() => setLost(true)} /></Panel></>}</div>;
}
function Text({ run, id }: { run: Run; id: string }) {
  const got = useData<Saved>(`data/runs/${run.id}/evidence/${id}`, id), [view, setView] = useState<string[]>([]);
  return <div className="run"><Way run={run} name={got.data?.name ?? "File"} />
    {got.lost ? <EmptyState title="This file cannot be opened" text="It is not on the machine of the factory, or the factory does not answer." /> : <Got of={got} label="Reading the file">{(f) => <><header className="run-head"><div><h1>{f.name}</h1>{f.intact ? <p className="quiet">This file is the same as when it was saved.</p> : null}</div></header>{f.intact ? null : <p className="outside failed" role="alert">This file is different from when it was saved. Do not rely on it.</p>}
      <Panel className="pad">{f.files ? <div className={view.includes("wrap") ? "diffs wrap" : "diffs"}><ToggleGroup size="sm" variant="buttons" aria-label="How the code is shown" items={VIEWS} value={view} onChange={setView} /><Code files={f.files} view={view} /></div> : f.talk ? <ol className="said-list">{f.talk.map((t, i) => <li key={i} className={t.kind}>{t.kind === "agent" ? <pre className="reading words">{t.text}</pre> : <details open={t.kind === "told" && i === 0}><summary>{t.title ?? WHO[t.kind]}</summary><pre className="reading">{t.text}</pre></details>}</li>)}</ol> : <pre className="reading">{f.text || "This file is empty."}</pre>}</Panel></>}</Got>}</div>;
}

const Log = ({ run }: { run: Run }) => <aside className="log" aria-label="What happened"><h2>What happened</h2><ScrollArea fade className="log-scroll" aria-label="Log">{[...new Set([...(run.path ?? STAGES), ...pathOf(run)])].map((s) => { const mine = run.log.filter((e) => e.stage === s); return mine.length ? <section key={s}><h3>{stageName(s)}{run.costs[s] ? <span className="quiet">{usd(run.costs[s])}</span> : null}</h3><ol>{mine.map((e, i) => <li key={i} className={e.tone}><time>{clock(e.at)}</time><div><p>{e.link ? <a href={e.link} rel="noreferrer">{e.text}</a> : e.text}</p>{e.detail ? (e.detail.length > 220 ? <details><summary className="quiet">Details</summary><p className="quiet why">{e.detail}</p></details> : <p className="quiet why">{e.detail}</p>) : null}</div></li>)}</ol></section> : null; })}</ScrollArea></aside>;

/** The list knows a run only in short, so its own page asks for the rest, again after each change. */
export function RunPage({ run: listed, part }: { run: Run; part?: string }) {
  const { live } = useWorld(), [full, setFull] = useState<Run | null>(null), [lost, setLost] = useState(false), at = live?.seq, [answered, setAnswered] = useState(0);
  useEffect(() => { if (!listed.short) return; let on = true; ask<Run>(`data/runs/${listed.id}`).then((r) => { if (on) { setFull(r); setLost(false); } }, () => { if (on) setLost(true); }); return () => { on = false; }; }, [listed.id, listed.short, at]);
  // Nothing in the log changes when a preview starts or closes, so the page looks itself.
  const shown = full?.preview?.state, wait = shown === "starting" ? 3000 : shown === "ready" ? 30_000 : 0;
  useEffect(() => { if (!wait) return; const t = setInterval(() => { void ask<Run>(`data/runs/${listed.id}`).then(setFull, () => {}); }, wait); return () => clearInterval(t); }, [listed.id, wait]);
  // After your own answer, the next question is expected. After a refusal it is not, so it has to be read first.
  const again = async (ok: boolean) => { const r = await ask<Run>(`data/runs/${listed.id}`); setFull(r); if (ok) setAnswered((n) => n + 1); };
  if (!listed.short) return <Whole run={listed} real={false} part={part} />;
  return full ? <Whole run={full} real part={part} answered={answered} again={again} /> : lost ? <EmptyState title="This run could not be read" text="The page tries again when something changes." /> : <Waiting label="Reading the run" />;
}
const aboutStop = (run: Run) => `${run.open ? `At least ${usd(costOf(run))}` : usd(costOf(run))} was spent so far. A stopped run cannot go on later. The log and the files are kept.${run.merged ? " What is merged stays merged." : run.pullUrl ? " The pull request stays as it is." : ""}`;
function Whole({ run, real, part, answered = 0, again = async () => {} }: { run: Run; real: boolean; part?: string; answered?: number; again?: (ok: boolean) => Promise<void> }) {
  const q = run.question, lines = (run.changes ?? []).flatMap((c) => c.files).flatMap((f) => f.lines).filter((l) => /^[+-]/.test(l)).length, tests = run.hidden ?? [];
  // What is said about a state of the design stands next to its pictures.
  const toRead = (run.checks ?? []).filter((c) => c.outcome !== "pass" && c.id !== "design-match").length + (run.remarks ?? []).filter((r) => !r.state).length;
  const design = run.design ? [{ value: "design", label: "Design", count: run.design.states.length }] : [], early = !!run.design?.compared || q?.kind === "design";
  const tabs = [
    ...(run.result ? [{ value: "result", label: "Result" }] : []), ...(run.problems ? [{ value: "problems", label: "Problems", count: run.problems.length }] : []), ...(early ? design : []), ...(run.map ? [{ value: "map", label: "Map", count: run.map.parts.length }] : []), ...(run.sketches ? [{ value: "design", label: "Design", count: run.sketches.length }] : []),
    ...(run.checks?.length && (real || run.changes || run.plan) ? [{ value: "checks", label: "Checks", count: run.checks.length }] : []), ...(run.workers ? [{ value: "agents", label: "Agents", count: run.workers.length }] : []), ...(run.changes ? [{ value: "changes", label: "Code", count: run.changes.flatMap((c) => c.files).length }] : []),
    ...(run.plan ? [{ value: "plan", label: "Plan" }] : []), ...(early ? [] : design), ...(run.document ? [{ value: "document", label: "Result" }] : []), ...(run.requirements ? [{ value: "requirements", label: "Requirements", count: run.requirements.acceptance.length }] : []), ...(run.evidence ? [{ value: "evidence", label: "Evidence", count: run.evidence.length }] : []), ...(real ? [{ value: "calls", label: "Model calls" }] : []), ...(!real && COMMENTS[run.id] ? [{ value: "comments", label: "Comments", count: COMMENTS[run.id]!.length }] : []),
  ];
  const first = q && q.kind === "problem" ? "problems" : q?.kind === "map" ? "map" : q && ["plan", "requirements", "document", "design"].includes(q.kind) && real ? q.kind : q?.kind === "plan" ? "plan" : run.workers ? "agents" : tabs[0]?.value ?? "", [tab, setTab] = useState(part ?? first), on = tabs.some((t) => t.value === tab) ? tab : first;
  return <div className="run">
    <Breadcrumb items={[{ label: productOf(run.product).title, href: `#projects/${run.product}` }, { label: "Runs", href: `#projects/${run.product}/runs` }, { label: run.title }]} />
    <header className="run-head"><div><h1>{run.title}{real ? null : <Made />}</h1><p className="facts"><StateBadge state={run.state} size="md" /><a href={`#projects/${run.product}/flows/${run.flow ?? "change"}`}>{flowNamed(run.flow).title}</a><span>{day(run.started)}</span>{run.pullUrl ? <a className="pull" href={run.pullUrl} rel="noreferrer"><Icon name="pull" size={14} />Pull request {run.pull}{run.merged ? ", merged" : ""}</a> : run.pull ? <span className="pull"><Icon name="pull" size={14} />Pull request {run.pull}{run.merged ? ", merged" : ""}</span> : null}</p></div>
      <dl><div><dt>Cost</dt><dd>{run.open ? costIn(run) : <NumberTicker value={costOf(run)} locale="en-US" format={{ style: "currency", currency: "USD" }} />}</dd></div><div><dt>{run.ended ? "Took" : "Running for"}</dt><dd>{minutes(between(run.started, run.ended ?? NOW))}</dd></div>{tests.some((t) => t.outcome) ? <div><dt>Hidden tests</dt><dd>{tests.filter((t) => t.outcome === "pass").length} of {tests.length}</dd></div> : null}{run.repairs ? <div><dt>Repairs</dt><dd>{run.repairs}</dd></div> : null}</dl></header>
    <Route run={run} />
    <div className="run-body"><div className="work">
      {q ? <section className="decision" aria-label="Your decision"><header><h2>{q.title ?? `${askOf(q)}${["release failed", "release unclear", "rollback failed", "rolled back"].includes(q.why ?? "") ? "" : "?"}`}</h2><span>Waiting {since(q.since)}</span></header>{q.reason ? <p className="why">{q.reason}</p> : run.changes && q.kind === "change" ? <p><strong>{run.changes[0]!.title}.</strong> {run.changes[0]!.summary} {plural(lines, "changed line")}.</p> : null}{real && q.kind === "change" ? (run.checks ?? []).filter((c) => c.name.endsWith("The second agent did not finish")).map((c, i) => <p key={i} className="why"><strong>{c.name}.</strong> {c.detail}</p>) : null}{q.kind === "change" && run.design?.compared ? <p className="why">{on === "design" ? (toRead ? `The checks also found ${plural(toRead, "thing")} to read. ` : "") : `${compared(run.design)} `}{on !== "design" ? <Button size="sm" variant="secondary" onClick={() => setTab("design")}>Compare the screens</Button> : toRead ? <Button size="sm" variant="secondary" onClick={() => setTab("checks")}>Read the checks</Button> : null}</p> : null}{q.live?.length ? <GoesLive product={run.product} q={q} /> : null}{real && run.preview ? <Preview run={run} again={() => again(false)} /> : null}{real ? <Guarded key={answered} run={run} q={q} onDone={again} /> : <Answer run={run} q={q} />}</section> : null}
      {run.release ? <Released run={run} /> : null}
      {run.outside && !run.ended ? <p className="outside">{run.state === "working" ? <ThinkingLoader variant="plain" size="sm" phases={[run.outside]} /> : run.outside}</p> : null}
      {run.end && run.state !== "finished" ? <p className={`outside why ${run.state}`}>{run.end}.</p> : null}
      {run.merged && run.ended && !real ? <div className="outside rate"><span>How good was this change?</span><Rating aria-label="How good was this change?" onValueChange={(v) => { if (v) tell(v < 3 ? "Thank you. The factory proposes a lesson from it." : "Thank you"); }} /></div> : null}
      {tabs.length ? <><div className="tabs">{tabs.length > 1 ? <SegmentedControl aria-label="Parts of this run" kind="tabs" variant="underline" options={tabs.map((t) => ({ ...t, controls: "part" }))} value={on} onChange={setTab} /> : null}</div>
        <div id="part" role={tabs.length > 1 ? "tabpanel" : undefined}><Panel className="pad">{on === "result" ? <Outcome run={run} /> : on === "problems" ? <Problems run={run} /> : on === "map" ? <ProductMap map={run.map!} /> : on === "design" && run.design ? <DesignTab run={run} /> : on === "design" ? <div className="sketches">{run.sketches!.map((s) => <Drawing key={s.name} s={s} />)}</div> : on === "checks" ? <Findings run={run} /> : on === "agents" ? <Agents run={run} /> : on === "changes" ? run.changes!.map((c) => <Diff key={c.version} change={c} />) : on === "plan" ? <Plan run={run} /> : on === "document" ? <pre className="reading">{run.document}</pre> : on === "requirements" ? <Requirements run={run} /> : on === "calls" ? <CallsOfRun id={run.id} /> : on === "comments" ? <CommentThread title="About the code" messages={COMMENTS[run.id]!} currentUser={SAM} assistant={BUILDER} onReply={reply} /> : <Files run={run} />}</Panel></div></>
        : <Panel className="pad"><h3>The request</h3><p>{run.request}</p>{run.ended ? null : <EmptyState bare title="Nothing to see yet" text="The first result shows up here." icon={<Icon name="hand" size={20} />} />}</Panel>}
      {run.ended || run.stopping ? null : <p className="end"><AlertDialog danger trigger={<Button variant="ghost" size="sm" icon={<Icon name="stop" />}>Stop this run</Button>} title="Stop this run?" description={aboutStop(run)} confirmLabel="Stop the run" onConfirm={() => halt(run.id)} /></p>}
    </div><Log run={run} /></div>
  </div>;
}
