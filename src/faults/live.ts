import type { Store } from "../engine/store.ts";
import type { Product } from "../engine/types.ts";

/**
 * The one place that reads what deploying writes down: the rule "live" of a component, and the table factory.releases. Without one of
 * them nothing is known about the live product. Then no address is watched, and a repair stays "merged".
 */
interface Rule { environment: string; url: string; ready: string; }
interface Release { seq: number; run: string; component: string; commit: string; state: string; ended_at: Date | null; }
export interface Live { /** Something is happening to the live product right now. What breaks in the middle of it is no fault yet. */ busy: boolean; /** False after a release that failed: nobody knows which version runs. */ sure: boolean; /** The oldest first. */ releases: Release[]; }

const rules = (p: Product): [string, Rule][] => Object.entries(p.components).flatMap(([id, c]) => { const r = (c as { live?: Rule }).live; return r?.url && r.ready && r.environment ? [[id, r] as [string, Rule]] : []; });
/** The addresses that answer with 200 while the product works. */
export const healthOf = (p: Product) => rules(p).map(([component, r]) => ({ component, url: `${r.url}${r.ready}` }));
export async function liveOf(store: Store, p: Product): Promise<Live | null> {
  const own = rules(p); if (!own.length || !(await store.pool.query("SELECT to_regclass('factory.releases') AS t")).rows[0].t) return null;
  const all = (await store.pool.query("SELECT seq, run, component, environment, commit, state, ended_at FROM factory.releases WHERE product = $1 ORDER BY seq", [p.id])).rows.filter((r) => own.some(([id, x]) => id === r.component && x.environment === r.environment)).map((r): Release => ({ ...r, seq: Number(r.seq) }));
  const last = (id: string) => all.findLast((r) => r.component === id && r.ended_at && !["dropped", "included"].includes(r.state));
  return { busy: all.some((r) => !r.ended_at), sure: own.every(([id]) => last(id)?.state !== "failed"), releases: all };
}
/** Live now, or brought along by a newer version that is. */
const there = (r: Release) => r.ended_at !== null && ["live", "included", "replaced"].includes(r.state);
const rowOf = (l: Live, run: string | null, component: string, commit: string) => l.releases.findLast((r) => r.component === component && (commit ? r.commit === commit : r.run === run));
/** Since when every part of the repair is live. Null: it is not, or nobody knows. */
export function liveSince(l: Live, run: string | null, fixes: Record<string, string>): Date | null {
  const rows = Object.entries(fixes).map(([component, commit]) => rowOf(l, run, component, commit));
  return rows.length && rows.every((r) => r && there(r)) ? new Date(Math.max(...rows.map((r) => +r!.ended_at!))) : null;
}
/**
 * Does the version that reported a fault hold the repair? Old versions can go on reporting for a while, for example from a page that
 * somebody left open. "release" is what the product told Sentry. Only if it names no commit, the time decides.
 */
export function hasRepair(l: Live, run: string | null, fixes: Record<string, string>, release: string | null, at: Date | null): boolean {
  const since = liveSince(l, run, fixes); if (!since || !at || at <= since) return false;
  const named = (release?.match(/(?<![0-9a-z])[0-9a-f]{7,40}(?![0-9a-z])/g) ?? []).filter((x) => x.length === 40 || (/\d/.test(x) && /[a-f]/.test(x)));
  if (!named.length) return true;
  return named.some((x) => l.releases.some((r) => r.commit.startsWith(x) && there(r) && Object.entries(fixes).some(([component, commit]) => r.component === component && r.seq >= (rowOf(l, run, component, commit)?.seq ?? Infinity))));
}
