import type { Asked, RequestGroup } from "../../ui/src/types.ts";
import type { NoRoom, Store } from "../engine/store.ts";
import { outsideStage } from "../engine/system.ts";
import type { Body, Definition, Product } from "../engine/types.ts";
import { problemRefs } from "../runner/refs.ts";
import { sourceOf } from "./github.ts";
import { toLook } from "./sorter.ts";
import { cut, markOf, SIZES, type Listed, type Merged, type Read, type Requests, type Sort } from "./store.ts";

/** What one run may get from outside, and the part of it for the list of all groups. */
const OUTSIDE = 24_000, LIST = 12_000;
const oneLine = (t: string) => t.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim();
interface Group { /** Keeps its words also when it is closed or its repository is no longer read. */ first: Listed; members: Listed[]; /** Also those of repositories that are no longer read. */ whole: Listed[]; }
export const wordingOf = (g: Group) => cut(oneLine(g.first.wording ?? g.first.title), 200);
const isOpen = (g: Group) => g.members.some((r) => r.state === "open"), votes = (g: Group) => g.members.filter((r) => r.state === "open").length;

/** The most asked for first: by open issues, then by all of them, then by comments. "sources" are the ones to show. */
export function groupsOf(all: Listed[], sources: string[]): Group[] {
  const groups = new Map<string, Listed[]>(); for (const r of all) { const k = r.same_as ?? r.id; groups.set(k, [...(groups.get(k) ?? []), r]); }
  const talk = (g: Group) => g.members.reduce((n, r) => n + r.comments, 0);
  return [...groups].map(([id, rows]) => ({ first: rows.find((r) => r.id === id) ?? rows[0]!, members: rows.filter((r) => sources.includes(r.source)), whole: rows })).filter((g) => g.members.length)
    .sort((a, b) => votes(b) - votes(a) || b.members.length - a.members.length || talk(b) - talk(a) || +b.first.created_at - +a.first.created_at);
}

/** A due request that is not given up. */
const waits = (r: Listed) => r.state === "open" && r.sorted_hash !== r.hash;
export function askedOf(o: { p: Product; all: Listed[]; reads: Read[]; last: Sort | null; lastPass: Sort | null; noRoom: NoRoom | null; runs: { id: string; ids: string[]; ended: boolean }[]; merged: Merged[]; known: Set<string> }): Asked {
  const { p, all, runs } = o, from = p.requests!.github, sources = from.map(sourceOf), shown = all.filter((r) => sources.includes(r.source)), left = shown.filter(waits), due = left.filter((r) => r.tries < SIZES.length);
  const uncompared = !due.length && toLook(all, o.merged, o.known) ? o.noRoom?.text ?? (o.lastPass?.error ? `${o.lastPass.error}.` : undefined) : undefined;
  const groups = groupsOf(all, sources).map((g): RequestGroup => {
    const mine = (x: { ids: string[] }) => x.ids.some((id) => g.members.some((m) => m.id === id)), run = runs.findLast(mine);
    // What began with these requests and was merged is a fact. What the sorter says is a guess, and only counts for a run that is still known.
    const done = o.merged.find(mine), guess = g.whole.find((m) => o.merged.some((x) => x.id === m.built))?.built, built = done ? { run: done.id, sure: true } : guess ? { run: guess, sure: false } : null;
    return {
      id: g.first.id, product: p.id, mark: markOf(g.whole), wording: wordingOf(g), sorted: g.first.wording !== null, kind: g.first.kind as RequestGroup["kind"], suggestion: g.first.suggestion as RequestGroup["suggestion"], why: g.first.why ?? "",
      open: isOpen(g), hidden: g.members.some((m) => m.hidden_at !== null), issues: g.members.map((m) => ({ id: m.id, name: `#${m.id.split("#")[1]}`, url: m.url, title: cut(oneLine(m.title), 200), open: m.state === "open", comments: m.comments })), ...(run ? { run: run.id } : {}), ...(built ? { built } : {}),
    };
  });
  return {
    product: p.id, groups, unsorted: due.length, failed: left.length - due.length,
    sources: from.map((name) => { const r = o.reads.find((x) => x.source === sourceOf(name)); return { name, read: r?.read_at ? new Date(r.read_at).toISOString() : null, ...(r?.trouble ? { trouble: r.trouble } : {}) }; }),
    ...(due.length && o.noRoom ? { stuck: o.noRoom.text } : o.last?.error && left.length ? { stuck: `The last batch could not be sorted: ${o.last.error}.` } : {}), ...(uncompared ? { uncompared } : {}),
  };
}
/** The page Requests: everything about every product that has them. */
export const askedFor = (store: Store, r: Requests, found: { d: Definition; p: Product }[]): Promise<Asked[]> => Promise.all(found.map(async ({ d, p }) => {
  const [all, reads, last, lastPass, noRoom, runs, { merged, known }] = await Promise.all([r.list(p.id), r.reads(p.id), r.lastSort(p.id), r.lastPass(p.id), store.noRoom(p.id, d.roles[p.requests!.sorter]!.budget_usd), r.runs(p.id), r.merged(p.id)]);
  return askedOf({ p, all, reads, last, lastPass, noRoom, runs, merged, known });
}));

/** What is wrong with a title that a person confirmed. It goes into commits, pull requests and messages, where everybody can read it. */
export const titleErrors = (title: string) => problemRefs(title);

/** The texts behind one group, for the agent that writes the requirements or looks for the problems. */
async function texts(r: Requests, product: string, group: Listed[], room: number): Promise<string[]> {
  const all = await r.texts(product, group.map((x) => x.id)), each = Math.max(600, Math.min(6000, Math.floor(room / group.length) - 300)), out: string[] = [];
  for (const [n, x] of group.entries()) {
    const text = (all.get(x.id) ?? "").trim(), head = `Issue ${n + 1} of ${group.length}: ${x.url}\nOpened ${x.created_at.toISOString().slice(0, 10)}, ${x.state === "open" ? "still open" : "closed"}, ${x.comments} comments\nTitle: ${oneLine(cut(x.title, 300))}`;
    const whole = `${head}\n\n${text.length > each ? `${cut(text, each)}\n(cut off here)` : text || "(no text)"}`; room -= whole.length;
    if (room < 0 && n) { out.push(`${group.length - n} more issues ask for the same: ${group.slice(n).map((y) => y.url).join(" ")}`.slice(0, 4000)); break; }
    out.push(whole);
  }
  return out;
}
/** One line for each group of a product. Only repositories that research may read, because it has to open them. */
function lines(groups: Group[], room: number): { lines: string[]; listed: Group[] } {
  const out: string[] = [], listed: Group[] = [];
  for (const g of groups) {
    const l = `${wordingOf(g)} (${g.first.kind ?? "not sorted"}, ${votes(g) === 1 ? "one open issue" : `${votes(g)} open issues`}): ${g.members.map((m) => `${m.url}${m.state === "open" ? "" : " (closed)"}`).join(" ")}`;
    if ((room -= l.length + 1) < 0) { out.push(`${groups.length - listed.length} more, which fewer people ask for, are not listed.`); break; }
    out.push(l); listed.push(g);
  }
  return { lines: out, listed };
}

/**
 * What a run is for, with everything that the factory knows from outside. "from" is the group that a person chose on the page.
 * A run that looks for problems also gets the list of all open groups. Null: this path cannot begin with a request.
 */
export async function featureFor(r: Requests, d: Definition, o: { id: string; product: string; pipeline: string; title?: string; from?: Listed[] }): Promise<Body | null> {
  const first = outsideStage(d, o.pipeline), p = d.products[o.product]!, base = { id: o.id, product: o.product, ...(o.title ? { title: o.title } : {}) };
  if (!first) return o.from ? null : base;
  const research = d.stages[first]!.output === "problems", allowed = (p.requests?.github ?? []).filter((x) => p.research?.repositories.some((y) => y.toLowerCase() === x.toLowerCase())).map(sourceOf);
  const open = research && allowed.length ? groupsOf(await r.list(o.product), allowed).filter((g) => isOpen(g) && !g.members.some((m) => m.hidden_at) && !o.from?.some((x) => x.id === g.first.id)) : [], list = lines(open, LIST);
  const outside = [...(o.from ? await texts(r, o.product, o.from, open.length ? OUTSIDE - LIST : OUTSIDE) : []), ...(list.lines.length ? [`What people asked for${o.from ? " besides that" : ""}, the most wanted first:\n${list.lines.join("\n")}`] : [])];
  // Only ids. The check of the sources reads them, and it must see no words of strangers.
  const groups = list.listed.filter((g) => g.members.length > 1).map((g) => g.members.map((m) => m.id));
  return { ...base, ...(o.from ? { requests: o.from.map((x) => x.id) } : {}), ...(outside.length ? { outside } : {}), ...(groups.length ? { groups } : {}) } as Body;
}
