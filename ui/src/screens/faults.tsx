import { useCallback, useEffect, useState } from "react";
import { Badge, type BadgeTone } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Dialog } from "../components/ui/dialog.tsx";
import { EmptyState } from "../components/ui/empty-state.tsx";
import { SegmentedControl } from "../components/ui/segmented-control.tsx";
import { MADE_FAULTS } from "../faults.ts";
import { Icon, Page, Panel, plural, RunPeek, StateBadge } from "../parts.tsx";
import { ago, ask, findCause, productOf, runWith, tell, usd, useWorld } from "../store.ts";
import type { Faulted, FaultRow, Run } from "../types.ts";

const STATE: Record<FaultRow["state"], [string, BadgeTone]> = { open: ["Open", "danger"], started: ["In work", "info"], merged: ["Fix merged", "purple"], fixed: ["Fixed", "success"], back: ["Came back", "danger"], down: ["Down", "danger"], closed: ["Closed", "neutral"] };
const OPEN = ["open", "back", "down", "started", "merged"];
const text = (e: unknown) => (e as Error).message;

/** Reads the list now, every 15 seconds while somebody looks, and after each start. */
function useFaults() {
  const { live } = useWorld(), real = !!live, [got, set] = useState<{ data: Faulted | null; lost: boolean }>({ data: null, lost: false });
  const read = useCallback(() => (real ? ask<Faulted>("data/faults") : Promise.resolve(MADE_FAULTS)).then((data) => set({ data, lost: false }), () => set((x) => ({ ...x, lost: true }))), [real]);
  useEffect(() => { void read(); const t = setInterval(() => { if (!document.hidden) void read(); }, 15_000); return () => clearInterval(t); }, [read]);
  return { ...got, read };
}

function Begin({ f, askAt, onClose }: { f: FaultRow; askAt: number; onClose: () => void }) {
  const { live } = useWorld(), [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
  const go = () => { if (busy) return; if (!live) { tell("This is an example. Nothing was started."); return onClose(); } setBusy(true); findCause(f.id).then((id) => { tell("The run is started"); location.hash = id; }, (e) => { setProblem(text(e)); setBusy(false); }); };
  return <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }} title="Find the cause?" description={f.title} footer={<><Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button><Button onClick={go} disabled={busy}>{busy ? "Starting" : "Find the cause"}</Button></>}><div className="stack begin">
    <p>An agent reads this report and the code, and repeats the fault with a test. Then you read the cause and the plan. Nothing is repaired before you approve it.</p><p className="quiet">If it cannot repeat the fault, it asks you. You are asked before it costs more than {usd(askAt)}.{live && !live.engine ? " The engine is off, so it begins when the engine is back." : ""}</p>
    {problem ? <p role="alert" className="why alarm">{problem}</p> : null}</div></Dialog>;
}

function Row({ f, all, onStart }: { f: FaultRow; all: boolean; onStart: () => void }) {
  const [open, setOpen] = useState(false), [name, tone] = STATE[f.state], run = f.run ? runWith(f.run) : undefined, can = ["open", "back"].includes(f.state);
  return <li className="fault"><div className="fault-main"><h3>{f.title}</h3>
    <p className="fault-line"><Badge tone={tone} dot>{name}</Badge>{all ? <span className="quiet">{productOf(f.product).title}</span> : null}<span className="quiet">{f.source === "health" ? `${f.state === "down" ? "Since" : "Last seen"} ${ago(f.state === "down" ? f.first : f.last)}` : `Seen ${f.events === 1 ? "once" : `${f.events} times`}${f.users ? ` by ${plural(f.users, "person", "people")}` : ""}, last ${ago(f.last)}`}</span>{f.href ? <a href={f.href} target="_blank" rel="noreferrer">Sentry</a> : null}{f.message || f.code ? <button type="button" className="fault-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide the report" : "Show the report"}</button> : null}</p>
    {f.run ? <p className="fault-line"><RunPeek id={f.run}><a href={`#${f.run}`}>{run?.title ?? "Its run"}</a></RunPeek>{run ? <StateBadge state={run.state} /> : null}</p> : null}
    {can && f.no ? <p className="quiet">{f.no}</p> : null}
    {open ? <div className="fault-report">{f.message ? <p>The message, which visitors can have written in part: <q className="verbatim">{f.message}</q></p> : null}<p className="quiet">{[f.request, f.release ? `Version ${f.release}` : "", `First seen ${ago(f.first)}`].filter(Boolean).join(" · ")}</p>{f.code ? <><p><code>{f.code.at}</code></p><pre className="reading">{f.code.lines.map(([n, l]) => `${n === f.code!.line ? "→" : " "} ${String(n).padStart(4)}  ${l}`).join("\n")}</pre></> : null}</div> : null}</div>
    {can && !f.no ? <Button size="sm" variant="secondary" onClick={onStart}>Find the cause</Button> : null}</li>;
}

/** What broke in the live products, and what became of it. */
export function FaultList({ product }: { product?: string }) {
  const { live } = useWorld(), { data, lost, read } = useFaults(), [show, setShow] = useState("open"), [asked, setAsked] = useState<FaultRow | null>(null);
  const mine = (data?.faults ?? []).filter((f) => !product || f.product === product), watched = (data?.products ?? []).filter((p) => !product || p.product === product), open = mine.filter((f) => OPEN.includes(f.state)), rows = show === "open" ? open : mine;
  return <Page title="Faults" made={!live} lead="What broke in the live product. The factory sees it by itself, and repairs it only after you approve." action={mine.length ? <SegmentedControl aria-label="Which faults" options={[{ value: "open", label: "Open", count: open.length }, { value: "all", label: "All", count: mine.length }]} value={show} onChange={setShow} /> : undefined}>
    {lost ? <p className="outside off" role="status">The list could not be read. This page tries again by itself.</p> : null}
    {watched.length ? <ul className="fault-how quiet">{watched.map((p) => <li key={p.product}>{product ? "" : `${productOf(p.product).title}: `}{p.read ? `read ${ago(p.read)}` : p.trouble ? "never read whole" : "not read yet"}. {p.starts === "factory" ? "Repairs begin by themselves, one at a time." : "You start each repair."}{p.health ? "" : " No live address is watched."}</li>)}</ul> : null}
    {watched.filter((p) => p.trouble).map((p) => <p key={p.product} className="outside off" role="status">{product ? "" : `${productOf(p.product).title}: `}New faults may be missing. {p.trouble!.replace(/\.$/, "")}.</p>)}
    {!data ? <p className="quiet" role="status">{lost ? "" : "Reading the faults…"}</p> : rows.length ? <Panel><ul className="faults">{rows.map((f) => <Row key={f.id} f={f} all={!product} onStart={() => setAsked(f)} />)}</ul></Panel>
      : watched.length ? <EmptyState icon={<Icon name="check" size={20} />} title={mine.length ? "No open fault" : "No fault yet"} text="When the live product breaks, it shows up here." /> : <EmptyState icon={<Icon name="faults" size={20} />} title="Nothing is watched yet" text="Write under “watch” in the product file where its faults are reported." />}
    {asked ? <Begin f={asked} askAt={data?.products.find((p) => p.product === asked.product)?.askAt ?? 0} onClose={() => { setAsked(null); void read(); }} /> : null}
  </Page>;
}

/** Next to the plan of a repair: why it broke, and the test that showed it. */
export function Cause({ run }: { run: Run }) {
  const d = run.diagnosis!;
  return <div className="cause"><h3>{d.sure ? "The cause" : "What the agent supposes"}</h3><p>{d.cause}</p><h3>Who meets it</h3><p>{d.who}</p><h3>Where</h3><p><code>{d.file}</code></p><pre className="reading">{d.quote}</pre>
    <h3>The test that shows it</h3><p className="quiet">{d.sure ? "The factory ran it on the main branch. Look under Checks for the result. You approve this test together with the plan: the repair has to pass it. Look whether the exception really comes from the product and not from the test itself." : "No test repeats the fault yet."}</p>{d.proof ? <><p><code>{d.path}</code></p><pre className="reading">{d.proof}</pre></> : null}</div>;
}
