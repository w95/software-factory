import type { Release, Store } from "../engine/store.ts";
import type { LiveRule, Product } from "../engine/types.ts";

/** What deploying wrote down about a product: the rule "live" of each component, and its releases. Without such a rule nothing is known about the live product. Then no address is watched, and a repair stays "merged". */
export interface Live { /** Something is happening to the live product right now. What breaks in the middle of it is no fault yet. */ busy: boolean; /** False after a release that failed: nobody knows which version runs. */ sure: boolean; /** The oldest first. */ releases: Release[]; }

const rules = (p: Product): [string, LiveRule][] => Object.entries(p.components).flatMap(([id, c]) => (c.live ? [[id, c.live] as [string, LiveRule]] : []));
/** The addresses that answer with 200 while the product works. */
export const healthOf = (p: Product) => rules(p).map(([component, r]) => ({ component, url: `${r.url}${r.ready}` }));
export async function liveOf(store: Store, p: Product): Promise<Live | null> {
  const own = rules(p); if (!own.length) return null;
  const all = (await store.releases(p.id)).filter((r) => own.some(([id, x]) => id === r.component && x.environment === r.environment)).reverse();
  // A run that was stopped in the middle leaves its release open until the next one begins. Nothing happens there any more, and nobody knows what runs.
  for (const [n, r] of all.entries()) if (!r.ended_at) { const end = (await store.events(r.run)).find((e) => e.type === "run.ended"); if (end) all[n] = { ...r, state: "failed", ended_at: end.at }; }
  const last = (id: string) => all.findLast((r) => r.component === id && r.ended_at && !["dropped", "included"].includes(r.state));
  return { busy: all.some((r) => !r.ended_at), sure: own.every(([id]) => last(id)?.state !== "failed"), releases: all };
}
/** Live now, or brought along by a newer version that is. */
const there = (r: Release) => r.ended_at !== null && ["live", "included", "replaced"].includes(r.state);
/** The release that brought this commit to people. If a live version had it already, that is the release of that version. */
function broughtBy(l: Live, run: string | null, component: string, commit: string): Release | undefined {
  const live = l.releases.filter((r) => r.component === component && there(r)), own = live.findLast((r) => (commit ? r.commit === commit : r.run === run));
  return own?.state === "included" ? live.findLast((r) => r.commit === own.previous && r.state !== "included") ?? own : own;
}
/** Since when every part of the repair is live. Null: it is not, or nobody knows. */
export function liveSince(l: Live, run: string | null, fixes: Record<string, string>): Date | null {
  const rows = Object.entries(fixes).map(([component, commit]) => broughtBy(l, run, component, commit));
  return rows.length && rows.every((r) => r) ? new Date(Math.max(...rows.map((r) => +r!.ended_at!))) : null;
}
/**
 * Does the version that reported a fault hold the repair? Old versions can go on reporting for a while, for example from a page that
 * somebody left open. "release" is what the product told Sentry. Only if it names no commit, the time decides.
 */
export function hasRepair(l: Live, run: string | null, fixes: Record<string, string>, release: string | null, at: Date | null): boolean {
  const since = liveSince(l, run, fixes); if (!since || !at || at <= since) return false;
  const named = (release?.match(/(?<![0-9a-z])[0-9a-f]{7,40}(?![0-9a-z])/g) ?? []).filter((x) => x.length === 40 || (/\d/.test(x) && /[a-f]/.test(x)));
  if (!named.length) return true;
  return named.some((x) => l.releases.some((r) => r.commit.startsWith(x) && there(r) && Object.entries(fixes).some(([component, commit]) => r.component === component && r.seq >= (broughtBy(l, run, component, commit)?.seq ?? Infinity))));
}
