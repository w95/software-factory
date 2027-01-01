/** What a request needs so that it can be put into groups. "same_as" is null for the first of a group, and else always the first itself, never another one in between. */
export interface Linked { id: string; created_at: Date; same_as: string | null; /** Requests that a person took it away from. */ apart: string[]; hidden_at: Date | null; }
const number = (id: string) => Number(id.split("#")[1] ?? 0);
const older = (a: Linked, b: Linked) => +a.created_at - +b.created_at || number(a.id) - number(b.id) || (a.id < b.id ? -1 : 1);

/**
 * The groups of one product. A group has a first request, the oldest one, and the others point at it. So there are no chains and no
 * circles, whatever the model says. "a is the same as b" and "b is the same as a" say one thing, and make one group.
 */
export class Groups<T extends Linked> {
  private all: Map<string, T>;
  readonly changed = new Set<T>();
  constructor(rows: T[]) { this.all = new Map(rows.map((r) => [r.id, r])); }
  get = (id: string): T | undefined => this.all.get(id);
  /** All of the group that this request belongs to, the oldest first. */
  of(id: string): T[] { const x = this.all.get(id); if (!x) return []; const first = x.same_as ?? x.id; return [...this.all.values()].filter((r) => (r.same_as ?? r.id) === first).sort(older); }
  private tie(members: T[]) { const [first, ...rest] = [...members].sort(older); if (!first) return; this.set(first, { same_as: null }); for (const r of rest) this.set(r, { same_as: first.id }); }
  private set(r: T, to: Partial<Linked>) { for (const [k, v] of Object.entries(to)) if ((r as any)[k] !== v) { (r as any)[k] = v; this.changed.add(r); } }
  /** Takes one out. The others stay together, also if it was the first. "forever": a person said so, and it never comes back. */
  leave(id: string, forever = false) {
    const x = this.all.get(id), rest = this.of(id).filter((r) => r !== x); if (!x || !rest.length) return;
    this.set(x, { same_as: null, hidden_at: null, ...(forever ? { apart: [...new Set([...x.apart, ...rest.map((r) => r.id)])] } : {}) }); this.tie(rest);
  }
  /** Makes one group out of two. False when a person said that some of them are not the same. */
  join = (a: string, b: string): boolean => this.joinAll([a, b]);
  /** The same for several. If a person took only two of them apart, none is joined: nobody knows then to which of the two the others belong. */
  joinAll(ids: string[]): boolean {
    const groups = [...new Map(ids.map((id) => { const g = this.of(id); return [g[0]?.id, g] as const; })).values()], all = groups.flat(); if (groups.some((g) => !g.length)) return false; if (groups.length < 2) return true;
    if (groups.some((x) => x.some((p) => all.some((q) => !x.includes(q) && p.apart.includes(q.id))))) return false;
    this.tie(all);
    // "Not now" was said about what they want, so it also counts for one more who wants it.
    const hidden = all.map((r) => r.hidden_at).filter((d) => d !== null).sort((p, q) => +p - +q)[0]; if (hidden) this.hide(all[0]!.id, hidden);
    return true;
  }
  hide(id: string, at: Date | null) { for (const r of this.of(id)) this.set(r, { hidden_at: at }); }
  /** What the sorter says about one request. A first one keeps those that point at it. Another one goes where it belongs now. */
  put(id: string, same: string | null) {
    const x = this.all.get(id); if (!x) return;
    if (same !== null && this.of(id).some((r) => r.id === same)) return;
    if (x.same_as !== null) this.leave(id);
    if (same !== null) this.join(id, same);
  }
}
