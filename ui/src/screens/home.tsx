import { useState } from "react";
import { Button } from "../components/ui/button.tsx";
import { DecisionInbox } from "../components/ui/decision-inbox.tsx";
import { EmptyState } from "../components/ui/empty-state.tsx";
import { NotificationStack } from "../components/ui/notification-stack.tsx";
import { Select } from "../components/ui/select.tsx";
import { TextArea } from "../components/ui/text-area.tsx";
import { PRODUCTS } from "../data.ts";
import { askOf, Icon, plural, RunRows, Section, Track } from "../parts.tsx";
import { costOf, productOf, since, start, stageName, tell, usd, useWorld } from "../store.ts";
import type { Run } from "../types.ts";

/** What a person needs to know before opening it. */
const why = (r: Run) => {
  const q = r.question!, warnings = (r.checks ?? []).filter((c) => c.outcome !== "pass").length + (r.remarks?.length ?? 0);
  if (q.kind === "help") return q.title;
  if (q.kind === "requirements") return `${plural(r.requirements!.acceptance.length, "requirement")} and ${plural(r.hidden!.length, "hidden test")}. Nothing is built yet.`;
  if (q.kind === "plan") return `${plural(r.plan!.length, "phase")}, ${plural(r.plan!.flatMap((p) => p.changes).length, "service")}.`;
  return `All blocking checks passed. ${warnings ? `${plural(warnings, "thing")} to read first.` : ""} Your approval merges it.`;
};

/** Small questions. No approval hangs on them, so no version is shown. */
const ASKED = [
  { id: "d1", title: "Give back the shipping cost too?", detail: "Refund part of an order. The request does not say it.", primary: "Yes", secondary: "No" },
  { id: "d2", title: "Keep the old address of the export page?", detail: "Export notes as CSV. Two pages still link to it.", primary: "Keep it", secondary: "Remove it" },
  { id: "d3", title: "Use the system's setting for dark mode?", detail: "Dark mode for the reader, still in the queue.", primary: "Yes", secondary: "Add a switch", collapsed: true },
];
const NEWS = [
  { id: "n1", badge: "Checks", title: "The security scan did not answer", text: "One run says “could not check”. It counts as not passed until the scan answers.", action: { label: "Open the run", href: "#run-1044" }, pattern: "rays" as const },
  { id: "n2", badge: "Lessons", title: "Three lessons are proposed", text: "Agents get them only after you accept them.", action: { label: "Read them", href: "#lessons" }, pattern: "orbit" as const },
  { id: "n3", badge: "Costs", title: "A third of the month's limit is used", text: "No new run starts once the limit is reached.", action: { label: "See the costs", href: "#costs" }, pattern: "grid" as const },
];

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
    <div className="pair"><Section title="Quick questions"><DecisionInbox decisions={ASKED} onDecide={(d, a) => tell(`${d.title} ${a === "primary" ? d.primary : d.secondary}`)} /></Section><Section title="News"><NotificationStack notices={NEWS} /></Section></div>
    {busy.length ? <Section title="In work"><RunRows runs={busy} /></Section> : null}
    <Section title="Done lately" end={<a href="#runs">All runs</a>}><RunRows runs={done.slice(0, 4)} /></Section>
  </div>;
}
