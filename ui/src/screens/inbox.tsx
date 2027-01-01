import { useState } from "react";
import { DecisionInbox } from "../components/ui/decision-inbox.tsx";
import { EmptyState } from "../components/ui/empty-state.tsx";
import { NotificationStack } from "../components/ui/notification-stack.tsx";
import { SegmentedControl } from "../components/ui/segmented-control.tsx";
import { HoldCard, Icon, Page, plural, RunRows, Section } from "../parts.tsx";
import { tell, useWorld } from "../store.ts";
import type { QuestionKind } from "../types.ts";

/** Small questions. No approval hangs on them, so no version is shown. */
const ASKED = [
  { id: "d1", product: "shop", title: "Give back the shipping cost too?", detail: "Refund part of an order. The request does not say it.", primary: "Yes", secondary: "No" },
  { id: "d2", product: "notes", title: "Keep the old address of the export page?", detail: "Export notes as CSV. Two pages still link to it.", primary: "Keep it", secondary: "Remove it" },
  { id: "d3", product: "notes", title: "Use the system's setting for dark mode?", detail: "Dark mode for the reader, still in the queue.", primary: "Yes", secondary: "Add a switch", collapsed: true },
];
const NEWS = [
  { id: "n1", badge: "Checks", title: "The security scan did not answer", text: "One run says “could not check”. It counts as not passed until the scan answers.", action: { label: "Open the run", href: "#run-1044" }, pattern: "rays" as const },
  { id: "n2", badge: "Knowledge", title: "Three lessons are proposed", text: "Agents get them only after you accept them.", action: { label: "Read them", href: "#knowledge" }, pattern: "orbit" as const },
  { id: "n3", badge: "Money", title: "A cheaper model fits small changes", text: "It passed on the first try 18 of 20 times. You decide.", action: { label: "See the proof", href: "#metrics/money" }, pattern: "grid" as const },
];
const KINDS: Record<string, QuestionKind[]> = { idea: ["problem", "map", "requirements", "design", "result"], build: ["plan", "change", "help", "document"] };

export function Inbox({ project }: { project?: string }) {
  const w = useWorld(), runs = w.runs.filter((r) => !project || r.product === project), asked = ASKED.filter((a) => !project || a.product === project), [show, setShow] = useState("all"), all = runs.filter((r) => r.question).sort((a, b) => a.question!.since.localeCompare(b.question!.since)), holds = all.filter((r) => show === "all" || KINDS[show]!.includes(r.question!.kind)), busy = runs.filter((r) => ["working", "queued"].includes(r.state)), count = (k: string) => all.filter((r) => KINDS[k]!.includes(r.question!.kind)).length;
  return <Page title="Inbox" lead={all.length ? `${plural(all.length, "run")} cannot go on without you. The oldest comes first.` : "Everything runs by itself."} action={<SegmentedControl aria-label="Which decisions" options={[{ value: "all", label: "All", count: all.length }, { value: "idea", label: "Product", count: count("idea") }, { value: "build", label: "Code", count: count("build") }]} value={show} onChange={setShow} />}>
    {holds.length ? <ul className="holds">{holds.map((r) => <li key={r.id}><HoldCard run={r} /></li>)}</ul> : <EmptyState icon={<Icon name="check" size={20} />} title="Nothing waits for you" text="When a run needs a decision, it shows up here." />}
    {asked.length || !project ? <div className="pair">{asked.length ? <Section title="Quick questions" made><DecisionInbox decisions={asked} onDecide={(d, a) => tell(`${d.title} ${a === "primary" ? d.primary : d.secondary}`)} /></Section> : null}{project ? null : <Section title="News" made><NotificationStack notices={NEWS} /></Section>}</div> : null}
    {busy.length ? <Section title="In work"><RunRows runs={busy} /></Section> : null}
  </Page>;
}
