import { useState } from "react";
import { EmptyState } from "../components/ui/empty-state.tsx";
import { SegmentedControl } from "../components/ui/segmented-control.tsx";
import { Select } from "../components/ui/select.tsx";
import { TextField } from "../components/ui/text-field.tsx";
import { PRODUCTS } from "../data.ts";
import { Icon, nowOf, Page, Panel, plural, Row, Section, StateBadge } from "../parts.tsx";
import { costOf, productOf, stageName, usd, useWorld } from "../store.ts";
import { STAGES, type Run, type State } from "../types.ts";

const GROUPS: [string, State[]][] = [["Waits for you", ["waiting"]], ["In work", ["working", "queued"]], ["Ended", ["finished", "stopped", "failed"]]];
const Card = ({ run }: { run: Run }) => <a className="tile" href={`#${run.id}`}><strong>{run.title}</strong><span className="quiet">{productOf(run.product).title}</span><span className="tile-foot"><StateBadge state={run.state} /><span className="quiet">{usd(costOf(run))}</span></span>{run.workers ? <span className="quiet">{nowOf(run)}</span> : null}</a>;

export function Runs() {
  const { runs } = useWorld(), [look, setLook] = useState("list"), [find, setFind] = useState(""), [product, setProduct] = useState("all");
  const shown = runs.filter((r) => (product === "all" || r.product === product) && `${r.title} ${r.id} ${r.pull ?? ""}`.toLowerCase().includes(find.trim().toLowerCase()));
  const open = shown.filter((r) => !r.ended);
  return <Page title="Runs" lead={`${plural(shown.length, "run")}, ${plural(shown.filter((r) => r.state === "finished").length, "merged", "merged")}`}>
    <div className="tools"><TextField type="search" aria-label="Search runs" placeholder="Search runs" prefix={<Icon name="search" />} clearable value={find} onChange={(e) => setFind(e.target.value)} onClear={() => setFind("")} />
      <Select aria-label="Product" options={[{ value: "all", label: "All products" }, ...PRODUCTS.map((p) => ({ value: p.id, label: p.title }))]} value={product} onChange={setProduct} />
      <SegmentedControl aria-label="View" options={[{ value: "list", label: "List" }, { value: "board", label: "Board" }]} value={look} onChange={setLook} /></div>
    {!shown.length ? <EmptyState icon={<Icon name="search" size={20} />} title="No run fits" text="Try another word or all products." /> : look === "list" ? GROUPS.map(([name, states]) => { const mine = shown.filter((r) => states.includes(r.state)); return mine.length ? <Section key={name} title={`${name}: ${mine.length}`}><Panel><ul className="rows">{mine.map((r) => <Row key={r.id} run={r} />)}</ul></Panel></Section> : null; })
      : <div className="board" role="region" aria-label="Runs by stage" tabIndex={0}>{STAGES.map((s) => { const mine = open.filter((r) => r.stage === s); return <section key={s}><h2>{stageName(s)} <span className="quiet">{mine.length}</span></h2>{mine.length ? mine.map((r) => <Card key={r.id} run={r} />) : <p className="quiet none">Nothing here</p>}</section>; })}<section><h2>Ended <span className="quiet">{shown.length - open.length}</span></h2>{shown.filter((r) => r.ended).slice(0, 4).map((r) => <Card key={r.id} run={r} />)}{shown.length - open.length > 4 ? <p className="quiet none">{shown.length - open.length - 4} more in the list</p> : null}</section></div>}
  </Page>;
}
