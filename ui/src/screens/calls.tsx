import { useEffect, useState, type ReactNode } from "react";
import { Breadcrumb } from "../components/ui/breadcrumb.tsx";
import { EmptyState } from "../components/ui/empty-state.tsx";
import { Pagination } from "../components/ui/pagination.tsx";
import { Loading, Skeleton } from "../components/ui/skeleton.tsx";
import { Icon, Page, Panel, plural, Section } from "../parts.tsx";
import { ago, ask, day, minutes, monthName, productOf, stageName, useWorld } from "../store.ts";
import type { CallRow, MonthCosts, RunCalls, Sums } from "../types.ts";

/** Reads one part of the factory's data, and again when "at" changes. The old answer stays until the new one is here. */
export function useData<T>(from: string, at: unknown): { data: T | null; lost: boolean } {
  const [got, set] = useState<{ from: string; data: T | null; lost: boolean }>({ from, data: null, lost: false });
  useEffect(() => { let on = true; ask<T>(from).then((data) => { if (on) set({ from, data, lost: false }); }, () => { if (on) set((x) => ({ from, data: x.from === from ? x.data : null, lost: true })); }); return () => { on = false; }; }, [from, at]);
  return got.from === from ? got : { data: null, lost: false };
}
export const Waiting = ({ label }: { label: string }) => <Loading label={label}><div className="ghost"><Skeleton width="45%" /><Skeleton width="80%" /><Skeleton width="65%" /></div></Loading>;
/** Shows the data, or says that it is on its way or could not be read. */
export const Got = <T,>({ of, label, children }: { of: { data: T | null; lost: boolean }; label: string; children: (data: T) => ReactNode }) => (of.data ? children(of.data) : of.lost ? <EmptyState title="This could not be read" text="The page tries again when something changes." /> : <Waiting label={label} />);

const EXPLAIN = "Counted is LiteLLM's number: tokens times the list price. Charged is what the provider says that it took. Where it did not say so, the price is not known, which does not mean that it is the same.";
const SumCells = ({ s }: { s: Sums }) => <><td>{s.calls}</td><td>{s.counted}</td><td>{s.charged}</td><td>{s.read}</td><td>{s.cached}</td><td>{s.written}</td></>;
const SUMS = <><th>Calls</th><th>Counted</th><th>Charged</th><th>Tokens read</th><th>From cache</th><th>Tokens written</th></>;

const When = ({ at }: { at: string }) => <time dateTime={at}>{at.slice(0, 19).replace("T", " ")}</time>;
const Row = ({ c }: { c: CallRow }) => <tr><th scope="row"><When at={c.at} /><span className="quiet">{c.id}</span></th><td>{c.counted}<span className="quiet">{c.parts}</span></td><td>{c.charged}</td><td>{c.model}<span className="quiet">{c.by}</span></td><td>{c.result}</td><td>{c.took}</td><td>{c.read}<span className="quiet">{c.cache}</span></td><td>{c.written}<span className="quiet">{c.thinking}</span></td></tr>;
function Rows({ calls }: { calls: CallRow[] }) {
  const [page, setPage] = useState(1), [size, setSize] = useState(25);
  return <><div className="scroll"><table className="table nums calls"><thead><tr><th>Began (UTC)</th><th>Counted</th><th>Charged</th><th>Model</th><th>Result</th><th>Took</th><th>Tokens read</th><th>Tokens written</th></tr></thead><tbody>{calls.slice((page - 1) * size, page * size).map((c) => <Row key={c.id} c={c} />)}</tbody></table></div>{calls.length > 25 ? <Pagination className="pages" aria-label="Pages of calls" page={page} onPageChange={setPage} total={calls.length} pageSize={size} pageSizes={[25, 100, 500]} onPageSizeChange={setSize} /> : null}</>;
}
const Attempts = ({ all }: { all: RunCalls }) => <div className="stack"><p>{all.words}</p>{all.attempts.map((a, i) => <details key={i} className="attempt" open={all.attempts.length === 1}><summary><strong>{stageName(a.name)}</strong><span>{[a.outcome, a.role].filter(Boolean).join(", ")}</span><span className="quiet">{a.words}</span></summary><Rows calls={a.calls} /></details>)}<p className="quiet">{EXPLAIN} Under each time is the name of the call in LiteLLM, for its page Logs. The price of what was read includes the cache.</p></div>;

/** Every model call of one run, attempt by attempt. */
export function CallsOfRun({ id }: { id: string }) {
  const { live } = useWorld(), got = useData<RunCalls>(`data/runs/${id}/calls`, `${live?.seq} ${live?.costsRead}`);
  return <Got of={got} label="Reading the calls">{(all) => all.attempts.length ? <Attempts all={all} /> : <EmptyState bare title="No calls yet" text="The engine copies them from the model gateway about once a minute while it runs." />}</Got>;
}
/** Calls of a month that belong to no run, such as a comparison of models. */
export function OtherCalls({ month }: { month: string }) {
  const { live } = useWorld(), got = useData<RunCalls>(`data/costs/${month}/other`, live?.costsRead);
  return <><Breadcrumb items={[{ label: "Metrics", href: "#metrics" }, { label: `${monthName(month)} ${month.slice(0, 4)}` }]} /><Page title="Calls outside of runs"><Got of={got} label="Reading the calls">{(all) => <Panel className="pad"><Attempts all={all} /></Panel>}</Got></Page></>;
}

/** What each run of a month cost, and what stands behind it. */
export function MonthLedger({ month, project }: { month: string; project: string }) {
  const { live } = useWorld(), got = useData<MonthCosts>(`data/costs/${month}`, `${live?.seq} ${live?.costsRead}`);
  return <Got of={got} label="Reading the costs of each run">{(m) => <Months m={m} project={project} />}</Got>;
}
function Months({ m, project }: { m: MonthCosts; project: string }) {
  const [page, setPage] = useState(1), [size, setSize] = useState(10), [open, setOpen] = useState<string[]>([]), mine = <T extends { product: string }>(list: T[]) => list.filter((x) => project === "all" || x.product === project), runs = mine(m.runs), paid = mine(m.paid), merged = mine(m.merged), merges = mine(m.merges);
  const [at, setAt] = useState(1), toggle = (id: string) => setOpen(open.includes(id) ? open.filter((x) => x !== id) : [...open, id]);
  const name = (r: { id: string; title: string; product: string }) => <><a href={`#${r.id}`}>{r.title}</a><span className="quiet">{productOf(r.product).title}</span></>;
  return <><Section title="Runs" end={<span className="quiet">The whole run, also when it began in another month</span>}>{runs.length ? <Panel><div className="scroll"><table className="table nums all ledger with-result"><thead><tr><th>Run</th><th>Result</th><th>Cost</th><th>From cache</th><th>Lines changed</th><th>Extra attempts</th><th>Waited for you</th><th>Took</th></tr></thead><tbody>{runs.slice((page - 1) * size, page * size).map((r) => <tr key={r.id}><th scope="row">{name(r)}</th><td>{r.urls.length ? r.urls.map((u, i) => <span key={u}>{i ? ", " : ""}<a href={u} rel="noreferrer">Merged {u.split("/").at(-1)}</a></span>) : r.result}</td><td>{r.cost}</td><td>{r.cached}</td><td>{r.lines || ""}</td><td>{r.extra || ""}</td><td>{r.waited ? minutes(r.waited) : ""}</td><td>{r.took === null ? "" : minutes(r.took)}</td></tr>)}</tbody></table></div>{runs.length > 10 ? <Pagination className="pages" aria-label="Pages of runs" page={page} onPageChange={setPage} total={runs.length} pageSize={size} pageSizes={[10, 25, 50]} onPageSizeChange={setSize} /> : null}</Panel> : <EmptyState title="No run in this month" />}</Section>
    <Section title="Every call" end={m.read ? <span className="quiet">Read {ago(m.read)}</span> : null}>
      {project === "all" || !m.read ? <p>{m.words}</p> : null}{m.gap ? <p className="outside failed" role="alert">{m.gap}</p> : null}{m.read ? <p className="quiet under count">{EXPLAIN}</p> : null}
      {paid.length ? <Panel><div className="scroll"><table className="table nums ledger by-run"><thead><tr><th>Run, stage and try</th><th>Result</th>{SUMS}</tr></thead>{paid.slice((at - 1) * 10, at * 10).map((r) => { const on = open.includes(r.id); return <tbody key={r.id}><tr><th scope="row"><div className="fold"><button type="button" aria-expanded={on} aria-label={`Attempts of ${r.title}`} onClick={() => toggle(r.id)}><Icon name="fold" size={14} /></button><span><a href={r.trial ? "#agents" : `#${r.id}/calls`}>{r.title}</a><span className="quiet">{plural(r.attempts.length, "attempt")}</span></span></div></th><td>{r.result}</td><SumCells s={r.sums} /></tr>{on ? r.attempts.map((a, i) => <tr key={i} className="part"><th scope="row">{stageName(a.name)}<span className="quiet">{a.role}</span></th><td>{a.outcome}</td><SumCells s={a.sums} /></tr>) : null}</tbody>; })}</table></div>{paid.length > 10 ? <Pagination className="pages" aria-label="Pages of paid runs" page={at} onPageChange={setAt} total={paid.length} pageSize={10} /> : null}</Panel> : null}
      {m.other && project === "all" ? <p className="under"><a href={`#calls/${m.month}`}>{m.other}</a></p> : null}</Section>
    {merges.length ? <Section title="What became of each merge" end={m.looked ? <span className="quiet">Looked {ago(m.looked)}</span> : null}><p className="quiet under count">Undone means that a later commit of the main branch says that it reverts the change. Not known means that nobody could look yet. A repair that only replaces the change does not count as undone.</p><Panel><div className="scroll"><table className="table nums all ledger brief"><thead><tr><th>Merge</th><th>Now</th><th>Cost of the run</th><th>Waited for you</th><th>Extra attempts</th></tr></thead><tbody>{merges.map((x) => <tr key={x.id + x.at}><th scope="row"><a href={`#${x.id}`}>{x.title}</a><span className="quiet">{productOf(x.product).title}{x.url ? <>, <a href={x.url} rel="noreferrer">pull request {x.url.split("/").at(-1)}</a></> : null}</span></th><td>{x.end === "undone" ? <>Undone<span className="quiet">{day(x.undone!)}, {x.by}</span></> : x.end === "kept" ? "Kept" : "Not known"}</td>{x.part ? <td colSpan={3} className="quiet">Merge {x.part} of the same run, counted with its first</td> : <><td>{x.cost}</td><td>{x.waited ? minutes(x.waited) : ""}</td><td>{x.extra || ""}</td></>}</tr>)}</tbody></table></div></Panel></Section> : null}
    {merged.length ? <Section title="What each merged change cost"><p className="quiet under count">The whole run, with the attempts that did not pass, and with calls from other months. Not known: the log cannot say to which attempt the calls belong, for example because their key had no labels.</p><Panel><div className="scroll"><table className="table nums all ledger"><thead><tr><th>Merged change</th><th>Counted</th><th>Charged</th><th>Counted for attempts that did not pass</th></tr></thead><tbody>{merged.map((x) => <tr key={x.id}><th scope="row"><a href={`#${x.id}/calls`}>{x.title}</a><span className="quiet">{productOf(x.product).title}</span></th><td>{x.counted}</td><td>{x.charged}</td><td>{x.failed}</td></tr>)}</tbody></table></div></Panel></Section> : null}</>;
}
