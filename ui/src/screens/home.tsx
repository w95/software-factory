import { useState } from "react";
import { Button } from "../components/ui/button.tsx";
import { EmptyState } from "../components/ui/empty-state.tsx";
import { Select } from "../components/ui/select.tsx";
import { TextArea } from "../components/ui/text-area.tsx";
import { PRODUCTS } from "../data.ts";
import { askOf, Icon, Panel, plural, Row, Section, Track } from "../parts.tsx";
import { costOf, productOf, since, start, stageName, usd, useWorld } from "../store.ts";
import type { Run } from "../types.ts";

/** What a person needs to know before opening it. */
const why = (r: Run) => {
  const q = r.question!, warnings = (r.checks ?? []).filter((c) => c.outcome !== "pass").length + (r.remarks?.length ?? 0);
  if (q.kind === "help") return q.title;
  if (q.kind === "requirements") return `${plural(r.requirements!.acceptance.length, "requirement")} and ${plural(r.hidden!.length, "hidden test")}. Nothing is built yet.`;
  if (q.kind === "plan") return `${plural(r.plan!.length, "phase")}, ${plural(r.plan!.flatMap((p) => p.changes).length, "service")}.`;
  return `All blocking checks passed. ${warnings ? `${plural(warnings, "thing")} to read first.` : ""} Your approval merges it.`;
};

export function Home() {
  const { runs } = useWorld(), [text, setText] = useState(""), [product, setProduct] = useState(PRODUCTS[0]!.id), [missing, setMissing] = useState(false);
  const holds = runs.filter((r) => r.question).sort((a, b) => a.question!.since.localeCompare(b.question!.since)), busy = runs.filter((r) => ["working", "queued"].includes(r.state)), done = runs.filter((r) => r.ended).sort((a, b) => b.ended!.localeCompare(a.ended!));
  const p = productOf(product);
  const go = () => { if (!text.trim()) return setMissing(true); location.hash = start(text, product); };
  return <div className="home">
    <form className="ask" onSubmit={(e) => { e.preventDefault(); go(); }}>
      <h1>What should be built?</h1>
      <TextArea aria-label="Your request" placeholder="For example: let people sort their notes by hand" value={text} onChange={(e) => { setText(e.target.value); setMissing(false); }} minRows={2} maxRows={10} maxLength={8000} onSubmitShortcut={go} error={missing ? "Say in a sentence what you want." : undefined} />
      <div className="ask-row"><Select aria-label="Product" options={PRODUCTS.map((x) => ({ value: x.id, label: x.title, description: x.about }))} value={product} onChange={setProduct} /><p className="quiet">{p.path.map(stageName).join(", then ").replace(/, then (?=.*, then )/g, ", ")}. You are asked before it costs more than {usd(p.askAt)}.</p><Button type="submit" iconRight={<Icon name="arrow" />}>Start</Button></div>
    </form>
    <Section title={holds.length ? `Waits for you: ${holds.length}` : "Waits for you"}>
      {holds.length ? <ul className="holds">{holds.map((r) => <li key={r.id}><a href={`#${r.id}`} className={r.question!.kind === "help" ? "hold-card help" : "hold-card"}>
        <span className="hold-ask">{askOf(r.question!)}</span><strong>{r.title}</strong><span className="hold-why">{why(r)}</span>
        <span className="hold-foot"><Track run={r} /><span>{productOf(r.product).title}</span><span>{usd(costOf(r))}</span><span>Waiting {since(r.question!.since)}</span></span>
      </a></li>)}</ul> : <EmptyState icon={<Icon name="check" size={20} />} title="Nothing waits for you" text="When a run needs a decision, it shows up here." />}
    </Section>
    {busy.length ? <Section title="In work"><Panel><ul className="rows">{busy.map((r) => <Row key={r.id} run={r} />)}</ul></Panel></Section> : null}
    <Section title="Done lately" end={<a href="#runs">All runs</a>}><Panel><ul className="rows">{done.slice(0, 4).map((r) => <Row key={r.id} run={r} />)}</ul></Panel></Section>
  </div>;
}
