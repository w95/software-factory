import { useState } from "react";
import { Badge } from "../components/ui/badge.tsx";
import { EmptyState } from "../components/ui/empty-state.tsx";
import { NumberTicker } from "../components/ui/number-ticker.tsx";
import { Pagination } from "../components/ui/pagination.tsx";
import { Select } from "../components/ui/select.tsx";
import { Bars, Columns, Meter, Stat } from "../charts.tsx";
import { NOW } from "../data.ts";
import { Panel, plural, Section, Tile } from "../parts.tsx";
import { ago, between, day, inOrder, minutes, monthName, ofLimit, productOf, stageName, usd, useWorld } from "../store.ts";
import type { Live, MonthOf, Paid, Run } from "../types.ts";

const sum = <T,>(list: T[], f: (x: T) => number) => list.reduce((n, x) => n + f(x), 0);
const middle = (list: number[]) => { const s = [...list].sort((a, b) => a - b); return s.length ? (s[Math.floor((s.length - 1) / 2)]! + s[Math.ceil((s.length - 1) / 2)]!) / 2 : 0; };
const cents = (n: number) => (n > 0 && n < 0.1 ? `$${n.toFixed(3)}` : usd(n));
const inWords = (m: string) => `${monthName(m)} ${m.slice(0, 4)}`;
const many = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

/** The same sums as on the present page: what a month cost, and what was merged in it. */
function sumOf(m: MonthOf | undefined, project: string) {
  const mine = (m?.products ?? []).filter((p) => project === "all" || p.id === project), cost = project === "all" ? (m?.usd ?? 0) : sum(mine, (p) => p.usd), merged = sum(mine, (p) => p.merged), unknown = sum(mine, (p) => p.unknown);
  return { cost, merged, unknown, without: sum(mine, (p) => p.without), waited: sum(mine, (p) => p.waited), each: merged > unknown ? cost / (merged - unknown) : null };
}
const BY = { stage: "Stage", project: "Project", model: "Model", role: "Agent" } as const;

export function LiveMoney({ live, project }: { live: Live; project: string }) {
  const { projects } = useWorld(), current = NOW.slice(0, 7), [month, setMonth] = useState(current), [by, setBy] = useState<keyof typeof BY>("stage");
  if (!live.costsRead) return <EmptyState title="The costs are not read yet" text="The engine copies them from the model gateway about once a minute while it runs." />;
  const m = sumOf(live.months.find((x) => x.month === month), project), paid = live.paid.filter((l) => l.day.startsWith(month) && (project === "all" || l.product === project)), limit = project === "all" ? live.month : (projects.find((p) => p.id === project)?.budget ?? null);
  const last = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 0)).getUTCDate(), today = +NOW.slice(8, 10), forecast = month === current ? (m.cost / today) * last : m.cost, input = sum(paid, (l) => l.input), other = project === "all" ? (live.months.find((x) => x.month === month)?.other ?? 0) : 0;
  const days = Array.from({ length: last }, (_, i) => ({ name: `${i + 1} ${monthName(month)}`, value: sum(paid.filter((l) => +l.day.slice(8, 10) === i + 1), (l) => l.usd), tick: i === 0 || (i + 1) % 5 === 0 ? String(i + 1) : "" }));
  const key = (l: Paid) => (!l.run ? "Outside of runs" : by === "stage" ? (l.stage ? stageName(l.stage) : "Not labelled") : by === "project" ? productOf(l.product).title : by === "model" ? l.model : l.role ? stageName(l.role) : "Not labelled"), groups = [...new Set(paid.map(key))].map((name) => ({ name, parts: [sum(paid.filter((l) => key(l) === name), (l) => l.usd)] })).sort((a, b) => b.parts[0]! - a.parts[0]!);
  return <><div className="hero"><div><p className="hero-num">{m.each !== null ? <NumberTicker value={m.each} locale="en-US" format={{ style: "currency", currency: "USD" }} /> : m.merged ? "Not known" : "None yet"}</p><p>for each merged pull request, with failed attempts included</p></div><Select className="month" aria-label="Month" options={live.months.map((x) => ({ value: x.month, label: inWords(x.month) }))} value={month} onChange={setMonth} /></div>
    <div className="stats"><Stat name="Spent" value={usd(m.cost)} more={limit === null ? "No limit is set" : `of $${limit}`} /><Stat name={month === current ? "Likely at the end" : "At the end"} value={usd(forecast)} {...(limit === null ? { more: "At the same pace" } : { more: forecast > limit ? "Over the limit" : "Inside the limit", good: forecast <= limit })} /><Stat name="Without a merge" value={usd(m.without)} more="Runs that ended for nothing" /><Stat name="Read from the cache" value={input ? `${Math.round((100 * sum(paid, (l) => l.cached)) / input)}%` : "Nothing yet"} more="Costs a small part of new input" /></div>
    <p className="quiet under count">{plural(m.merged, "merged pull request")} in {inWords(month)}. {m.unknown ? `The gateway has no cost for ${m.unknown} of them, so they are not in the average. ` : ""}{other ? `${usd(other)} went into work outside of runs. ` : ""}Read from the gateway {ago(live.costsRead)}. Months are in UTC.</p>
    <div className="cost-top"><Panel className="pad"><Columns title="Spent by day" said="By the day of the model call" columns={days} show={cents} /></Panel><Panel className="pad"><Bars title="Where it went" bars={groups} show={cents} tool={<Select size="sm" aria-label="Split by" options={(Object.keys(BY) as (keyof typeof BY)[]).filter((k) => project === "all" || k !== "project").map((k) => ({ value: k, label: `By ${BY[k].toLowerCase()}` }))} value={by} onChange={(v) => setBy(v as keyof typeof BY)} />} /></Panel></div>
    <Section title="Projects" end={<span className="quiet">{inWords(month)}</span>}><Panel><ul className="budgets real">{projects.filter((p) => project === "all" || p.id === project).map((p) => { const x = sumOf(live.months.find((y) => y.month === month), p.id); return <li key={p.id}><Tile project={p} size={28} /><strong>{p.title}</strong>{p.budget ? <Meter part={x.cost / p.budget} label={ofLimit(x.cost, p.budget)} /> : <span className="quiet">No limit of its own</span>}<span>{ofLimit(x.cost, p.budget)}</span><span className="quiet">{plural(x.merged, "merge")}</span></li>; })}</ul></Panel></Section>
    <Ledger key={month + project} paid={paid} /></>;
}

/** What each attempt cost. The gateway counts by key and day, and every attempt has its own key. */
function Ledger({ paid }: { paid: Paid[] }) {
  const { runs } = useWorld(), [run, setRun] = useState("all"), [page, setPage] = useState(1), [size, setSize] = useState(10), all = [...paid].sort((a, b) => b.day.localeCompare(a.day)), shown = all.filter((l) => run === "all" || l.run === run), ids = [...new Set(all.map((l) => l.run).filter(Boolean))], title = (id: string) => runs.find((r) => r.id === id)?.title ?? "Outside of runs";
  return <Section title="Every attempt" end={<span className="quiet">{plural(shown.length, "line")}, {usd(sum(shown, (l) => l.usd))}</span>}>
    {all.length ? <><div className="ledger-tools"><Select aria-label="Run" options={[{ value: "all", label: "All runs" }, ...ids.map((id) => ({ value: id, label: title(id) }))]} value={run} onChange={(v) => { setRun(v); setPage(1); }} /></div>
      <Panel><div className="scroll"><table className="table nums ledger"><thead><tr><th>Work</th><th>Agent and model</th><th>Input</th><th>From cache</th><th>Output</th><th>Cost</th></tr></thead><tbody>{shown.slice((page - 1) * size, page * size).map((l, i) => <tr key={i}><th scope="row">{l.run ? <a href={`#${l.run}`}>{title(l.run)}</a> : title("")}<span className="quiet">{l.stage ? `${stageName(l.stage)}, ` : ""}{day(l.day)}</span></th><td>{l.role ? stageName(l.role) : "Not labelled"}<span className="quiet">{l.model}</span></td><td>{many(l.input)}</td><td>{l.input ? `${Math.round((100 * l.cached) / l.input)}%` : ""}</td><td>{many(l.output)}</td><td>{cents(l.usd)}</td></tr>)}</tbody></table></div><Pagination className="pages" aria-label="Pages of attempts" page={page} onPageChange={setPage} total={shown.length} pageSize={size} pageSizes={[10, 25, 50]} onPageSizeChange={setSize} /></Panel></> : <EmptyState title="Nothing spent in this month" />}</Section>;
}

/** The last eight Mondays, the oldest first. */
const weeksOf = (now: string) => { const d = new Date(now), back = (d.getUTCDay() + 6) % 7; return Array.from({ length: 8 }, (_, i) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back - 7 * (7 - i))).toISOString().slice(0, 10)); };
export function LiveSpeed({ all }: { all: Run[] }) {
  const done = all.filter((r) => r.merged && r.ended), took = (r: Run) => between(r.started, r.ended!), waited = sum(done, (r) => r.waited ?? 0), whole = sum(done, took), first = done.filter((r) => !r.repairs).length, ended = all.filter((r) => r.ended), starts = weeksOf(NOW);
  if (!done.length) return <EmptyState title="Nothing merged yet" text="The first numbers come with the first merged change." />;
  const weeks = starts.map((w, i) => { const mine = done.filter((r) => r.ended! >= w && (!starts[i + 1] || r.ended! < starts[i + 1]!)); return { name: `Week of ${day(w)}`, value: mine.length, tick: day(w), more: mine.map((r) => r.title).join(", ") }; });
  const stages = inOrder(done.map((r) => r.path ?? [])).map((s) => { const mine = done.filter((r) => r.times?.[s]); return { name: stageName(s), parts: [0, 1].map((k) => sum(mine, (r) => r.times![s]![k]!) / Math.max(1, mine.length)) }; }), slow = [...stages].sort((a, b) => b.parts[1]! - a.parts[1]!)[0];
  return <><div className="hero"><div><p className="hero-num">{minutes(middle(done.map(took)))}</p><p>from your request to the end of the run, for the change in the middle</p></div></div>
    <div className="stats"><Stat name="Time spent waiting for you" value={`${Math.round((100 * waited) / Math.max(1, whole))}%`} more={`${minutes(waited / done.length)} for each change`} /><Stat name="Right the first time" value={`${Math.round((100 * first) / done.length)}%`} more={`${first} of ${plural(done.length, "change")}, one attempt each`} /><Stat name="Merged in eight weeks" value={sum(weeks, (w) => w.value)} more={`${done.length} in all`} /><Stat name="Runs without a merge" value={ended.filter((r) => !r.merged).length} more={`of ${ended.length} that ended`} /></div>
    <div className="cost-top even"><Panel className="pad"><Bars title="The newest changes" legend={["Working", "Waiting for you"]} bars={done.slice(0, 10).map((r) => ({ name: r.title, href: `#${r.id}`, parts: [Math.max(0, took(r) - (r.waited ?? 0)), r.waited ?? 0] }))} show={minutes} /></Panel><Panel className="pad"><Bars title="A stage on average" legend={["Working", "Waiting for you"]} bars={stages} show={minutes} /></Panel></div>
    <Section title="Changes each week"><Panel className="pad"><Columns title="Merged" said="The last eight weeks" columns={weeks} show={(n) => plural(n, "change")} /></Panel></Section>
    {slow && slow.parts[1]! >= 1 ? <p className="quiet under">{slow.name} waits for you the longest: {minutes(slow.parts[1]!)} on average. “Working” includes the time in the queue.</p> : null}</>;
}

export function LiveQuality({ all, live, project }: { all: Run[]; live: Live; project: string }) {
  const done = all.filter((r) => r.merged), whole = done.filter((r) => !r.repairs).length, rows = new Map<string, Live["checks"][number]>();
  for (const c of live.checks) if (project === "all" || c.product === project) { const r = rows.get(c.name) ?? { ...c, ran: 0, stopped: 0, warned: 0, unsure: 0 }; rows.set(c.name, { ...r, ran: r.ran + c.ran, stopped: r.stopped + c.stopped, warned: r.warned + c.warned, unsure: r.unsure + c.unsure }); }
  const checks = [...rows.values()].sort((a, b) => b.stopped - a.stopped || b.ran - a.ran), over = sum(Object.entries(live.overrides).filter(([p]) => project === "all" || p === project), ([, n]) => n), ended = all.filter((r) => r.ended), top = Math.max(0, ...ended.map((r) => r.repairs ?? 0));
  if (!checks.length) return <EmptyState title="No check ran yet" text="Checks are counted from the first one on." />;
  return <><div className="hero"><div><p className="hero-num">{whole} of {done.length}</p><p>merged changes needed one attempt only</p></div></div>
    <div className="stats"><Stat name="Checks that ran" value={sum(checks, (c) => c.ran)} more="Each version counts again" /><Stat name="Stopped the work" value={sum(checks, (c) => c.stopped)} more="Faults found before a merge" /><Stat name="Could not check" value={sum(checks, (c) => c.unsure)} more="Never counts as passed" /><Stat name="You overrode a check" value={over} more="Each one is in the log" /></div>
    <div className="cost-top even"><Panel className="pad"><Bars title="What stopped the work" bars={checks.filter((c) => c.stopped).map((c) => ({ name: c.name, parts: [c.stopped] }))} said={checks.some((c) => c.stopped) ? undefined : "Nothing so far"} show={(n) => String(Math.round(n))} /></Panel><Panel className="pad"><Bars title="Extra attempts a run needed" said="Runs that ended" bars={Array.from({ length: Math.min(top, 5) + 1 }, (_, n) => ({ name: n === 0 ? "None" : n === 5 ? "Five or more" : String(n), parts: [ended.filter((r) => (n === 5 ? (r.repairs ?? 0) >= 5 : (r.repairs ?? 0) === n)).length] }))} show={(n) => plural(Math.round(n), "run")} /></Panel></div>
    <Section title="All checks"><Panel><div className="scroll"><table className="table nums all"><thead><tr><th>Check</th><th>Ran</th><th>Stopped the work</th><th>Warned</th><th>Could not check</th></tr></thead><tbody>{checks.map((c) => <tr key={c.name}><th scope="row">{c.name}</th><td>{c.ran}</td><td>{c.stopped || "Never"}</td><td>{c.warned || "Never"}</td><td>{c.unsure ? <Badge tone="warning">{c.unsure}</Badge> : "Never"}</td></tr>)}</tbody></table></div></Panel></Section></>;
}
