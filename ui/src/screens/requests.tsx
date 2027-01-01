import { useCallback, useEffect, useState } from "react";
import { pretend, readAsked, sortOut } from "../asked.ts";
import { Badge, type BadgeTone } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Dialog } from "../components/ui/dialog.tsx";
import { DropdownMenu } from "../components/ui/dropdown-menu.tsx";
import { EmptyState } from "../components/ui/empty-state.tsx";
import { FilterMenu, type FilterValue } from "../components/ui/filter-menu.tsx";
import { IconButton } from "../components/ui/icon-button.tsx";
import { Pagination } from "../components/ui/pagination.tsx";
import { Popover } from "../components/ui/popover.tsx";
import { SegmentedControl } from "../components/ui/segmented-control.tsx";
import { Select } from "../components/ui/select.tsx";
import { TextArea } from "../components/ui/text-area.tsx";
import { TextField } from "../components/ui/text-field.tsx";
import { Icon, Page, Panel, plural, RunPeek, StateBadge } from "../parts.tsx";
import { ago, begin, flowNamed, productOf, runWith, tell, usd, useWorld } from "../store.ts";
import type { Asked, RequestGroup, Start } from "../types.ts";
import { Waiting } from "./calls.tsx";

const KIND = { fault: "Fault", wish: "Wish", question: "Question", other: "Other" } as const, TONE: Record<string, BadgeTone> = { fault: "danger", wish: "info", question: "purple", other: "neutral" };
const SUGGESTS = { run: "Ready for a run", research: "Research first", nothing: "Nothing to build" } as const, SIZE = 25;
const kindOf = (g: RequestGroup) => (g.sorted ? (g.kind ?? "other") : "new"), openRun = (g: RequestGroup) => { const run = g.run ? runWith(g.run) : undefined; return run && !run.ended ? run : undefined; };
/** The ways that can begin with a request. The likely one first: requirements for a run, problems for research. */
const waysOf = (starts: Start[], g: RequestGroup) => { const want = g.suggestion === "research" ? "problems" : "requirements"; return starts.filter((s) => s.product === g.product && s.takes).sort((a, b) => Number(b.takes === want) - Number(a.takes === want)); };

/** Reads the list now, every 15 seconds while somebody looks, and after each action. */
function useAsked() {
  const [got, set] = useState<{ data: Asked[] | null; lost: boolean }>({ data: null, lost: false }), read = useCallback(() => readAsked().then((data) => set({ data, lost: false }), () => set((x) => ({ ...x, lost: true }))), []);
  useEffect(() => { void read(); const t = setInterval(() => { if (!document.hidden) void read(); }, 15_000); return () => clearInterval(t); }, [read]);
  return { ...got, read };
}

/** Says when the issues were read, what is not sorted, and why something does not go on. */
const How = ({ a, all }: { a: Asked; all: boolean }) => <><ul className="asked-how quiet">{all ? <li><strong>{productOf(a.product).title}</strong></li> : null}{a.sources.map((s) => <li key={s.name}>{s.name}: {s.read ? `read ${ago(s.read)}` : s.trouble ? "never read whole" : "not read yet"}</li>)}{a.unsorted ? <li>{plural(a.unsorted, "request")} not sorted yet</li> : null}{a.failed ? <li>{plural(a.failed, "request")} could not be sorted</li> : null}</ul>
  {a.sources.filter((s) => s.trouble).map((s) => <p key={s.name} className="outside off" role="status">{s.name} could not be read, so new issues may be missing: {s.trouble!.replace(/\.$/, "")}. The factory tries again by itself.</p>)}{a.stuck ? <p className="outside off" role="status">Sorting waits. {a.stuck}</p> : null}{a.uncompared ? <p className="outside off" role="status">New requests were not compared with all others, so some may stand here twice. {a.uncompared}</p> : null}</>;

/** A fact for a run that began with these requests, and a guess of the model for another one. It hides and closes nothing. */
const Built = ({ g }: { g: RequestGroup }) => { if (!g.built) return null; const run = runWith(g.built.run); return <p className="asked-run"><Badge tone={g.built.sure ? "success" : "warning"}>{g.built.sure ? "Built already" : "Probably built already"}</Badge><RunPeek id={g.built.run}><a href={`#${g.built.run}`}>{run ? run.title : g.built.run}</a></RunPeek>{g.built.sure ? null : <span className="quiet">The model thinks so. Look before you start.</span>}</p>; };

function StartDialog({ g, onClose }: { g: RequestGroup; onClose: (changed: boolean) => void }) {
  const { live, flows } = useWorld(), ways = live ? waysOf(live.starts, g) : [], ids = live ? ways.map((w) => w.flow) : flows.map((f) => f.id), [flow, setFlow] = useState(ids[0]), [words, setWords] = useState(g.wording), [busy, setBusy] = useState(false), [problem, setProblem] = useState(""), way = ways.find((w) => w.flow === flow), steps = flow ? flowNamed(flow).steps : [];
  const go = () => {
    if (busy || !flow || !words.trim()) return; if (!live) { const id = pretend(g, words.trim(), flow); onClose(true); location.hash = id; return; }
    setBusy(true); setProblem(""); begin(words.trim(), way!.target, { from: g.id, mark: g.mark }).then((id) => { tell("The run is started"); location.hash = id; }, (e: Error) => { setProblem(e.message); setBusy(false); });
  };
  return <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(!!problem); }} title="Start this run?" description={`${g.built ? `${g.built.sure ? "This was built already" : "This was probably built already"} by ${g.built.run}. ` : ""}${plural(g.issues.length, "issue")} of ${productOf(g.product).title} ${g.issues.length === 1 ? "stands" : "stand"} behind it. The first agent reads what people wrote there.`} footer={<><Button variant="secondary" disabled={busy} onClick={() => onClose(!!problem)}>Cancel</Button><Button onClick={go} disabled={busy || !flow || !words.trim()}>{busy ? "Starting" : "Start"}</Button></>}><div className="stack begin">
    {ids.length ? <><TextArea label="What should be done" hint="These words name the run, its commits and its pull request." value={words} maxLength={300} minRows={2} onChange={(e) => setWords(e.target.value)} />
      <Select label="Flow" options={ids.map((id) => ({ value: id, label: flowNamed(id).title }))} value={flow} onChange={setFlow} /><ol className="path">{steps.map((s) => <li key={s.id} className={s.ask === "always" ? "you" : undefined}>{s.name}{s.ask === "always" ? <Icon name="person" size={12} /> : null}</li>)}</ol><p className="quiet key"><Icon name="person" size={12} /> asks you</p>
      {way ? <p className="quiet">You are asked before it costs more than {usd(way.askAt)}. {way.merges === "factory" ? "After your approval, the factory merges." : way.merges === "person" ? "After your approval, somebody merges on GitHub." : "This flow merges nothing."}{live!.engine ? "" : " The engine is off, so it begins when the engine is back."}</p> : null}</>
      : <p>No flow of this project can begin with a request. Its first stage must write requirements or look for problems. If nobody has mapped this project yet, that comes first.</p>}
    {problem ? <p role="alert" className="why alarm">{problem}</p> : null}</div></Dialog>;
}

function Group({ g, onStart, onDone }: { g: RequestGroup; onStart: () => void; onDone: () => void }) {
  const [all, setAll] = useState(false), [busy, setBusy] = useState(false), many = g.issues.length > 1, run = g.run ? runWith(g.run) : undefined, act = (what: "apart" | "hide" | "show", id?: string) => { if (busy) return; setBusy(true); void sortOut(what, g, id).then(() => { setBusy(false); onDone(); }); };
  return <li className="asked"><div className="asked-main"><h3>{g.wording}</h3>
    <p className="asked-line">{g.sorted ? <Badge tone={TONE[kindOf(g)]}>{KIND[g.kind ?? "other"]}</Badge> : <Badge>Not sorted</Badge>}{g.open ? null : <Badge>Closed</Badge>}<span className="quiet of">{productOf(g.product).title}</span><span className="asked-links">{g.issues.slice(0, 5).map((i) => <a key={i.id} href={i.url} target="_blank" rel="noreferrer" title={i.title} className={i.open ? undefined : "shut"}>{i.name}</a>)}{g.issues.length > 5 ? <span className="quiet">and {g.issues.length - 5} more</span> : null}</span>{many ? <button type="button" className="asked-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Hide the issues" : "Show the issues"}</button> : null}</p>
    {g.suggestion ? <p className="asked-why"><strong>{SUGGESTS[g.suggestion]}.</strong> <span className="quiet">{g.why}</span></p> : null}
    <Built g={g} />
    {g.run && g.run !== g.built?.run ? <p className="asked-run"><RunPeek id={g.run}><a href={`#${g.run}`}>{run && run.title !== g.wording ? run.title : "Its run"}</a></RunPeek>{run ? <StateBadge state={run.state} /> : <span className="quiet">{g.run}</span>}</p> : null}
    {all && many ? <ul className="asked-issues">{g.issues.map((i) => <li key={i.id}><a href={i.url} target="_blank" rel="noreferrer">{i.name}</a><span>{i.title}<span className="quiet"> {[i.open ? "" : "closed", i.comments ? plural(i.comments, "comment") : ""].filter(Boolean).join(", ")}</span></span><Button size="sm" variant="secondary" disabled={busy} aria-label={`${i.name} is not the same`} onClick={() => act("apart", i.id)}>Not the same</Button></li>)}</ul> : null}</div>
    <p className="asked-count"><strong>{g.issues.length}</strong><span className="quiet">{g.issues.length === 1 ? "issue" : "issues"}</span></p>
    <div className="asked-do">{g.open && !g.hidden && !openRun(g) ? <Button size="sm" variant="secondary" onClick={onStart}>Start</Button> : null}<DropdownMenu align="end" items={[g.hidden ? { label: "Show it again", description: "It goes back into the list", icon: <Icon name="up" />, onSelect: () => act("show") } : { label: "Not now", description: "Hides it. You can take this back.", icon: <Icon name="hand" />, onSelect: () => act("hide") }]} trigger={({ triggerProps }) => <IconButton size="sm" icon={<Icon name="dots" size={16} />} label={`More for: ${g.wording}`} {...triggerProps} />} /></div></li>;
}

export function Requests({ product }: { product?: string }) {
  const w = useWorld(), { data, lost, read } = useAsked(), [look, setLook] = useState("open"), [find, setFind] = useState(""), [picked, setPicked] = useState<FilterValue>({}), [open, setOpen] = useState(false), [page, setPage] = useState(1), [starts, setStarts] = useState<RequestGroup | null>(null);
  useEffect(() => setPage(1), [look, find, picked]);
  const mine = (data ?? []).filter((a) => !product || a.product === product), has = (id: string, v: string) => !picked[id]?.length || picked[id]!.includes(v), word = find.trim().toLowerCase(), count = Object.values(picked).flat().length;
  const all = mine.flatMap((a) => a.groups), votes = (g: RequestGroup) => g.issues.filter((i) => i.open).length, fits = all.filter((g) => has("product", g.product) && has("kind", kindOf(g)) && has("suggestion", g.suggestion ?? "none") && (!word || `${g.wording} ${g.issues.map((i) => `${i.name} ${i.title}`).join(" ")}`.toLowerCase().includes(word))), sees = { open: (g: RequestGroup) => g.open && !g.hidden, hidden: (g: RequestGroup) => g.hidden, closed: (g: RequestGroup) => !g.open && !g.hidden } as Record<string, (g: RequestGroup) => boolean>;
  // Each project comes in its order. Only for several of them the numbers are compared once more.
  const shown = fits.filter(sees[look]!), rows = mine.length > 1 ? [...shown].sort((a, b) => votes(b) - votes(a) || b.issues.length - a.issues.length) : shown, last = Math.max(1, Math.ceil(rows.length / SIZE)), at = Math.min(page, last), size = (k: string) => fits.filter(sees[k]!).length;
  const filters = [...(product || mine.length < 2 ? [] : [{ id: "product", label: "Project", options: mine.map((a) => ({ id: a.product, label: productOf(a.product).title })) }]), { id: "kind", label: "Kind", options: [...Object.entries(KIND).map(([id, label]) => ({ id, label })), { id: "new", label: "Not sorted" }] }, { id: "suggestion", label: "Suggestion", options: Object.entries(SUGGESTS).map(([id, label]) => ({ id, label })) }], clear = () => { setPicked({}); setFind(""); };
  return <Page title="Requests" lead="What people ask for in GitHub issues. A model puts the same ones together and suggests what to do. You start the work.">
    {!data ? lost ? <EmptyState title="This could not be read" text="The page tries again by itself." /> : <Waiting label="Reading the requests" /> : !mine.length ? <EmptyState icon={<Icon name="requests" size={20} />} title="No issues are read here" text={product ? "The factory file of this project does not say where its requests come from. Add “requests” to it." : "No factory file says where requests come from. Add “requests” to the file of a product."} /> : <>
      {lost ? <p className="outside off" role="alert">The factory does not answer. This is what it said last.</p> : null}<div className="asked-top">{mine.map((a) => <How key={a.product} a={a} all={!product && mine.length > 1} />)}</div>
      <div className="tools asked-tools"><TextField type="search" aria-label="Search requests" placeholder="Search requests" prefix={<Icon name="search" />} clearable value={find} onChange={(e) => setFind(e.target.value)} onClear={() => setFind("")} />
        <SegmentedControl aria-label="Which requests" options={[{ value: "open", label: `Open ${size("open")}` }, { value: "hidden", label: `Not now ${size("hidden")}` }, { value: "closed", label: `Closed ${size("closed")}` }]} value={look} onChange={setLook} />
        <span className="filter"><Button variant="secondary" icon={<Icon name="filter" />} aria-expanded={open} onClick={() => setOpen(!open)}>{count ? `Filter: ${count}` : "Filter"}</Button><Popover open={open} onClose={() => setOpen(false)} align="end" unstyled aria-label="Filter the requests"><FilterMenu groups={filters} value={picked} onChange={setPicked} title="Show only" /></Popover></span></div>
      {rows.length ? <><Panel><ul className="rows">{rows.slice((at - 1) * SIZE, at * SIZE).map((g) => <Group key={g.id} g={g} onStart={() => setStarts(g)} onDone={() => void read()} />)}</ul></Panel>{rows.length > SIZE ? <Pagination className="pages" aria-label="Pages of requests" page={at} onPageChange={(n) => { setPage(n); scrollTo(0, 0); }} total={rows.length} pageSize={SIZE} /> : null}</>
        : count || word ? <EmptyState icon={<Icon name="search" size={20} />} title="No request fits" text="Try another word or fewer filters." action={<Button variant="secondary" onClick={clear}>Clear the filters</Button>} /> : <EmptyState icon={<Icon name="requests" size={20} />} title={look === "open" ? "Nobody asks for anything" : look === "hidden" ? "Nothing is hidden" : "Nothing is closed"} text={look === "open" ? (mine.some((a) => a.sources.some((s) => !s.read)) ? "The issues were not read yet." : "New issues appear here within ten minutes.") : look === "hidden" ? "What you put off with “Not now” waits here." : "Requests come here when all of their issues are closed."} />}
    </>}
    {starts ? <StartDialog key={starts.id} g={starts} onClose={(changed) => { setStarts(null); if (changed) void read(); }} /> : null}
  </Page>;
}
