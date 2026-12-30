import { useEffect, useRef, useState } from "react";
import { Button } from "../components/ui/button.tsx";
import { DatePicker } from "../components/ui/date-picker.tsx";
import { EmptyState } from "../components/ui/empty-state.tsx";
import { FilterMenu, type FilterValue } from "../components/ui/filter-menu.tsx";
import { Kbd } from "../components/ui/kbd.tsx";
import { Pagination } from "../components/ui/pagination.tsx";
import { Popover } from "../components/ui/popover.tsx";
import { SegmentedControl } from "../components/ui/segmented-control.tsx";
import { TextField } from "../components/ui/text-field.tsx";
import { NOW } from "../data.ts";
import { pathOf } from "../flows.ts";
import { Icon, nowOf, Page, plural, RunPeek, RunRows, Section, StateBadge, stateName } from "../parts.tsx";
import { costOf, inOrder, productOf, stageName, usd, useWorld } from "../store.ts";
import { STAGES, type Flow, type Run, type State } from "../types.ts";

const GROUPS: [string, State[]][] = [["Waits for you", ["waiting"]], ["In work", ["working", "queued"]], ["Ended", ["finished", "stopped", "failed"]]], PER_PAGE = 6;
const filtersOf = (stages: readonly string[], flows: Flow[]) => [
  { id: "state", label: "State", options: (["waiting", "working", "queued", "finished", "stopped", "failed"] as const).map((s) => ({ id: s, label: stateName(s) })) },
  { id: "stage", label: "Stage", options: stages.map((s) => ({ id: s, label: stageName(s) })) },
  { id: "flow", label: "Flow", options: flows.map((f) => ({ id: f.id, label: f.title })) },
  { id: "more", label: "More", options: [{ id: "repaired", label: "Needed a repair" }, { id: "dear", label: "Cost more than $2" }] },
];
const Tile = ({ run }: { run: Run }) => <RunPeek id={run.id} side="right"><a className="tile" href={`#${run.id}`}><strong>{run.title}</strong><span className="quiet of">{productOf(run.product).title}</span><span className="tile-foot"><StateBadge state={run.state} /><span className="quiet">{usd(costOf(run))}</span></span>{run.workers ? <span className="quiet">{nowOf(run)}</span> : null}</a></RunPeek>;

export function Runs({ product }: { product?: string }) {
  const w = useWorld(), runs = product ? w.runs.filter((r) => r.product === product) : w.runs, stages = w.live ? inOrder(runs.map((r) => [...pathOf(r)])) : STAGES, own = filtersOf(stages, w.flows), filters = product ? own : [{ id: "product", label: "Project", options: w.projects.map((p) => ({ id: p.id, label: p.title })) }, ...own], [look, setLook] = useState("list"), [find, setFind] = useState(""), [picked, setPicked] = useState<FilterValue>({}), [from, setFrom] = useState<Date | null>(null), [open, setOpen] = useState(false), [page, setPage] = useState(1), search = useRef<HTMLInputElement>(null);
  useEffect(() => { const on = (e: KeyboardEvent) => { if (e.key === "/" && !(e.target as HTMLElement).closest("input,textarea")) { e.preventDefault(); search.current?.focus(); } }; addEventListener("keydown", on); return () => removeEventListener("keydown", on); }, []);
  useEffect(() => setPage(1), [find, picked, from]);
  const has = (group: string, value: string) => !picked[group]?.length || picked[group]!.includes(value), more = picked.more ?? [], count = Object.values(picked).flat().length;
  const shown = runs.filter((r) => has("product", r.product) && has("state", r.state) && has("stage", r.stage) && has("flow", r.flow ?? "change") && (!more.includes("repaired") || r.repairs) && (!more.includes("dear") || costOf(r) > 2) && (!from || new Date(r.started) >= from) && `${r.title} ${r.id} ${r.pull ?? ""}`.toLowerCase().includes(find.trim().toLowerCase()));
  const going = shown.filter((r) => !r.ended), clear = () => { setPicked({}); setFind(""); setFrom(null); };
  return <Page title="Runs" lead={`${plural(shown.length, "run")}, ${plural(shown.filter((r) => r.state === "finished").length, "done", "done")}`}>
    <div className="tools"><TextField ref={search} type="search" aria-label="Search runs" placeholder="Search runs" prefix={<Icon name="search" />} suffix={find ? undefined : <Kbd keys="/" />} clearable value={find} onChange={(e) => setFind(e.target.value)} onClear={() => setFind("")} />
      <DatePicker aria-label="Started on or after" placeholder="Started since" value={from} onChange={setFrom} max={new Date(NOW)} today={new Date(NOW)} locale="en-GB" />
      <span className="filter"><Button variant="secondary" icon={<Icon name="filter" />} aria-expanded={open} onClick={() => setOpen(!open)}>{count ? `Filter: ${count}` : "Filter"}</Button><Popover open={open} onClose={() => setOpen(false)} align="end" unstyled aria-label="Filter the runs"><FilterMenu groups={filters} value={picked} onChange={setPicked} title="Show only" /></Popover></span>
      <SegmentedControl aria-label="View" options={[{ value: "list", label: "List" }, { value: "board", label: "Board" }]} value={look} onChange={setLook} /></div>
    {!runs.length ? <EmptyState icon={<Icon name="runs" size={20} />} title="No runs yet" text={w.live ? "Start one on the present page, under “New run”." : "A run starts when you ask for work in a chat."} /> : !shown.length ? <EmptyState icon={<Icon name="search" size={20} />} title="No run fits" text="Try another word or fewer filters." action={<Button variant="secondary" onClick={clear}>Show all runs</Button>} /> : look === "list" ? GROUPS.map(([name, states]) => {
      const mine = shown.filter((r) => states.includes(r.state)), paged = name === "Ended" && mine.length > PER_PAGE;
      return mine.length ? <Section key={name} title={`${name}: ${mine.length}`}><RunRows runs={paged ? mine.slice((page - 1) * PER_PAGE, page * PER_PAGE) : mine} />{paged ? <Pagination className="pages" aria-label="Pages of ended runs" page={page} onPageChange={setPage} total={mine.length} pageSize={PER_PAGE} /> : null}</Section> : null;
    }) : <div className="board" role="region" aria-label="Runs by stage" tabIndex={0}>{stages.map((s) => { const mine = going.filter((r) => r.stage === s); return <section key={s}><h2>{stageName(s)} <span className="quiet">{mine.length}</span></h2>{mine.length ? mine.map((r) => <Tile key={r.id} run={r} />) : <p className="quiet none">Nothing here</p>}</section>; })}<section><h2>Ended <span className="quiet">{shown.length - going.length}</span></h2>{shown.filter((r) => r.ended).slice(0, 4).map((r) => <Tile key={r.id} run={r} />)}{shown.length - going.length > 4 ? <p className="quiet none">{shown.length - going.length - 4} more in the list</p> : null}</section></div>}
  </Page>;
}
