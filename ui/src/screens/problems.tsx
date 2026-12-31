import { useState } from "react";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Select } from "../components/ui/select.tsx";
import type { Problem, Run } from "../types.ts";

/** What strangers wrote stands in quotation marks, next to what the researcher says about it, so that both can be compared. */
const Source = ({ s }: { s: Problem["sources"][number] }) => <li><strong>{s.href ? <a href={s.href} target="_blank" rel="noreferrer">{s.from}</a> : s.from}</strong><span>{s.claim ? <>{s.claim}<q className="verbatim">{s.says}</q></> : s.says}</span></li>;
export const Problems = ({ run }: { run: Run }) => <ol className="problems">{run.problems!.map((p, i) => <li key={p.id}><span className="rank">{i + 1}</span><div>
  <h3>{p.title} {p.chosen ? <Badge tone="success">Chosen</Badge> : null}</h3><p>{p.text}</p><p className="people">{p.people}</p>
  <ul>{p.sources.map((s, n) => <Source key={n} s={s} />)}{p.today ? <Source s={p.today} /> : null}</ul></div></li>)}</ol>;

/** The answer to "which problem". Nothing is chosen beforehand, so that nobody starts the first one by accident. */
export function Pick({ run, busy, onPick }: { run: Run; busy: boolean; onPick: (id: string) => void }) {
  const [id, setId] = useState<string | undefined>();
  return <><Select aria-label="The problem to solve" placeholder="Choose a problem" options={run.problems!.map((p) => ({ value: p.id, label: p.title, description: p.people }))} value={id} onChange={setId} /><Button disabled={busy || !id} onClick={() => { if (id) onPick(id); }}>{busy ? "Saving" : "Solve this one"}</Button></>;
}
