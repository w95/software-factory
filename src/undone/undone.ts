/** One step of the main branch: a commit, or a merge with the commits that it brought in, oldest first. Its own commit is the last one. */
export interface Entry { id: string; at: Date; commits: { id: string; text: string }[]; }
/** Where a merge stands in the main branch, and every step after it, oldest first. */
export interface Place { entry: Entry; later: Entry[]; }

interface Claim { commit?: string; number?: number; }
/** Only at the start of a line, where Git and GitHub write it. A quote, or a sentence that mentions a revert, undoes nothing. */
function claimsIn(text: string, repository: string): Claim[] {
  return [
    ...[...text.matchAll(/^This reverts commit ([0-9a-f]{7,40})\b/gim)].map((m) => ({ commit: m[1]!.toLowerCase() })),
    ...[...text.matchAll(/^Reverts ([\w.-]+\/[\w.-]+)#(\d+)\b/gim)].filter((m) => m[1]!.toLowerCase() === repository.toLowerCase()).map((m) => ({ number: Number(m[2]) })),
  ];
}
/** The pull request that a step of the main branch came from, as GitHub writes it there. */
function numberOf(e: Entry): number | null {
  const text = e.commits.at(-1)!.text, m = text.match(/^Merge pull request #(\d+) from /) ?? text.split("\n")[0]!.match(/\(#(\d+)\)\s*$/);
  return m ? Number(m[1]) : null;
}
/** What a step says that it undoes. A commit of a pull request that a later one of the same pull request took back says nothing. */
function claimsOf(e: Entry, repository: string): Claim[] {
  const all = e.commits.map((c) => ({ id: c.id, claims: claimsIn(c.text, repository) }));
  const counts = (n: number): boolean => !all.some((x, k) => k > n && x.claims.some((c) => c.commit && all[n]!.id.startsWith(c.commit)) && counts(k));
  return all.flatMap((x, n) => (counts(n) ? x.claims : []));
}

/** The step that undid this merge, and that nobody undid in turn. Null: the change is still there. */
export function undoneBy(p: Place, number: number | null, repository: string): Entry | null {
  const claims = p.later.map((e) => claimsOf(e, repository)), known = new Map<number, number | null>();
  const hits = (c: Claim, e: Entry, n: number | null) => (c.commit ? e.commits.some((x) => x.id.startsWith(c.commit!)) : c.number === n);
  /** Looks only at later steps, so it ends. */
  const undo = (e: Entry, n: number | null, after: number): number | null => {
    if (known.has(after)) return known.get(after)!;
    let found: number | null = null;
    for (let k = after + 1; k < p.later.length && found === null; k++) if (claims[k]!.some((c) => hits(c, e, n)) && undo(p.later[k]!, numberOf(p.later[k]!), k) === null) found = k;
    known.set(after, found); return found;
  };
  const at = undo(p.entry, number, -1);
  return at === null ? null : p.later[at]!;
}
