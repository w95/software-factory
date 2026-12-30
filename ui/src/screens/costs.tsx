import { useState } from "react";
import { ChangeSummary, type MetricChange } from "../components/ui/change-summary.tsx";
import { NumberTicker } from "../components/ui/number-ticker.tsx";
import { Pagination } from "../components/ui/pagination.tsx";
import { Select } from "../components/ui/select.tsx";
import { SmartRecommendation } from "../components/ui/smart-recommendation.tsx";
import { LIMITS, PRODUCTS } from "../data.ts";
import { Page, Panel, plural, RunPeek, Section, stateName } from "../parts.tsx";
import { costOf, minutes, spentIn, stageName, tell, usd, useWorld } from "../store.ts";
import { STAGES, type Run } from "../types.ts";

const MONTHS = [["2026-12", "December 2026"], ["2026-11", "November 2026"]] as const;
/** One bar for each day on which a run started. The same numbers are in the table below. */
function Days({ days }: { days: { day: number; usd: number; runs: string[] }[] }) {
  const [at, setAt] = useState<number | null>(null), top = Math.max(1, Math.ceil(Math.max(...days.map((d) => d.usd)))), one = days.find((d) => d.day === at);
  return <figure className="days"><figcaption>{one ? <><strong>{usd(one.usd)}</strong> on day {one.day}{one.runs.length ? `: ${one.runs.join(", ")}` : ", no run started"}</> : <>Cost of the runs by the day they started. The highest line is ${top}.</>}</figcaption><div className="bars" onMouseLeave={() => setAt(null)}>{days.map((d) => <button type="button" key={d.day} aria-label={`Day ${d.day}: ${usd(d.usd)}`} onMouseEnter={() => setAt(d.day)} onFocus={() => setAt(d.day)} onBlur={() => setAt(null)} onClick={() => setAt(d.day)}><i style={{ height: `${(100 * d.usd) / top}%` }} /><span>{d.day === 1 || d.day % 5 === 0 ? d.day : ""}</span></button>)}</div></figure>;
}
const each = (runs: Run[]) => { const m = runs.filter((r) => r.merged); return m.length ? m.reduce((n, r) => n + costOf(r), 0) / m.length : 0; };
/** This month next to the one before. Less money, fewer repairs and shorter waits are good. */
function compare(now: Run[], before: Run[]): MetricChange[] {
  const row = (label: string, a: number, b: number, show: (n: number) => string): MetricChange => ({ label, tone: Math.abs(a - b) < 0.005 ? "neutral" : a > b ? "bad" : "good", direction: a > b ? "up" : "down", change: Math.abs(a - b) < 0.005 ? `Still ${show(a)}` : `${a > b ? "Up" : "Down"} from ${show(b)} to ${show(a)}` });
  const per = (runs: Run[], f: (r: Run) => number) => runs.reduce((n, r) => n + f(r), 0) / Math.max(1, runs.length);
  return [row("Cost of a merged change", each(now), each(before), usd), row("Repairs in a run", per(now, (r) => r.repairs ?? 0), per(before, (r) => r.repairs ?? 0), (n) => n.toFixed(1)), row("Your answer took", per(now, (r) => r.waited ?? 0), per(before, (r) => r.waited ?? 0), minutes)];
}
const SAVE = [
  { id: "analyst", label: "smaller analyst", reason: "Give the analyst a smaller model. Its requirements were approved without a change in 9 of 10 runs. This would save about $2 a month.", signal: 3 as const },
  { id: "split", label: "smaller requests", reason: "Runs with more than one service needed twice as many repairs.", signal: 2 as const },
  { id: "one", label: "one repair", reason: "The second repair helped in one of three runs.", signal: 1 as const },
];
export function Costs() {
  const all = useWorld().runs, [month, setMonth] = useState<string>(MONTHS[0][0]), runs = all.filter((r) => r.started.startsWith(month)), total = spentIn(all, month), merged = runs.filter((r) => r.merged), lost = runs.filter((r) => r.ended && !r.merged).reduce((n, r) => n + costOf(r), 0), waited = runs.reduce((n, r) => n + (r.waited ?? 0), 0);
  const last = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 0)).getUTCDate(), days = Array.from({ length: last }, (_, i) => { const mine = runs.filter((r) => +r.started.slice(8, 10) === i + 1); return { day: i + 1, usd: mine.reduce((n, r) => n + costOf(r), 0), runs: mine.map((r) => r.title) }; });
  const stages = STAGES.map((s) => ({ s, usd: runs.reduce((n, r) => n + (r.costs[s] ?? 0), 0) })).filter((x) => x.usd), most = Math.max(...stages.map((x) => x.usd), 0.01), left = LIMITS.month - total, [page, setPage] = useState(1), [size, setSize] = useState(8), before = all.filter((r) => r.started.startsWith(MONTHS[1][0]));
  return <Page title={merged.length ? <><NumberTicker value={each(runs)} locale="en-US" format={{ style: "currency", currency: "USD" }} /> for each merged change</> : "Nothing merged this month"} lead={`${usd(total)} spent on ${plural(runs.length, "run")}. ${usd(lost)} of it went into runs that ended without a merge. Runs waited ${minutes(waited)} for your answers.`} action={<Select className="month" aria-label="Month" options={MONTHS.map(([value, label]) => ({ value, label }))} value={month} onChange={(m) => { setMonth(m); setPage(1); }} />}>
    <div className="cost-top"><Panel className="pad"><Days key={month} days={days} /></Panel><Panel className="pad limits"><h2>Limit for the month</h2><p className="big">{usd(left)} <span className="quiet">left of ${LIMITS.month}</span></p><div className="meter" role="img" aria-label={`${Math.round((100 * total) / LIMITS.month)}% used`}><i style={{ width: `${Math.min(100, (100 * total) / LIMITS.month)}%` }} /></div><h2>By stage</h2><ul className="split">{stages.map((x) => <li key={x.s}><span>{stageName(x.s)}</span><span className="meter"><i style={{ width: `${(100 * x.usd) / most}%` }} /></span><strong>{usd(x.usd)}</strong></li>)}</ul></Panel></div>
    <div className="pair">{month === MONTHS[0][0] ? <ChangeSummary title="What changed" period="Against November" changes={compare(runs, before)} /> : null}<SmartRecommendation title="A way to spend less" options={SAVE} onAccept={(o) => tell(`A pull request for the factory\u2019s files is prepared: ${o.label}`)} /></div>
    <Section title="Products"><Panel><div className="scroll"><table className="table nums all"><thead><tr><th>Product</th><th>Cost</th><th>Merged</th><th>Without a merge</th><th>Waited for you</th></tr></thead><tbody>{PRODUCTS.map((p) => { const mine = runs.filter((r) => r.product === p.id); return <tr key={p.id}><th scope="row">{p.title}</th><td>{usd(mine.reduce((n, r) => n + costOf(r), 0))}</td><td>{mine.filter((r) => r.merged).length}</td><td>{usd(mine.filter((r) => r.ended && !r.merged).reduce((n, r) => n + costOf(r), 0))}</td><td>{minutes(mine.reduce((n, r) => n + (r.waited ?? 0), 0))}</td></tr>; })}</tbody></table></div></Panel></Section>
    <Section title="Runs"><Panel><div className="scroll"><table className="table nums"><thead><tr><th>Run</th><th>Result</th><th>Cost</th><th>Repairs</th><th>Waited for you</th></tr></thead><tbody>{runs.slice((page - 1) * size, page * size).map((r) => <tr key={r.id}><th scope="row"><RunPeek id={r.id} side="right"><a href={`#${r.id}`}>{r.title}</a></RunPeek></th><td>{stateName(r.state)}</td><td>{usd(costOf(r))}</td><td>{r.repairs ?? 0}</td><td>{minutes(r.waited ?? 0)}</td></tr>)}</tbody></table></div>{runs.length > 8 ? <Pagination className="pages" page={page} onPageChange={setPage} total={runs.length} pageSize={size} pageSizes={[8, 20]} onPageSizeChange={setSize} /> : null}</Panel></Section>
  </Page>;
}
