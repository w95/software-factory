import { createHash } from "node:crypto";
import type pg from "pg";
import type { NoRoom, Store } from "../engine/store.ts";
import { Groups } from "./groups.ts";

/** One issue. What strangers wrote is in "title" and "text". No name of a person is kept. */
export interface Issue { id: string; source: string; url: string; title: string; text: string; state: "open" | "closed"; comments: number; created_at: Date; updated_at: Date; }
export interface Request extends Issue {
  product: string; /** Of title and text, as they are now and as they were sorted. */ hash: string; sorted_hash: string | null; tries: number;
  kind: string | null; wording: string | null; same_as: string | null; suggestion: string | null; why: string | null; apart: string[]; hidden_at: Date | null;
  /** The wording that was held against all others. */ compared: string | null; /** The run that probably built it already, as the sorter sees it. */ built: string | null;
}
export type Listed = Omit<Request, "text">;
/** The sorter's answer about one request, after our code has checked it. */
export interface Sorted { id: string; kind: string; wording: string; same_as: string | null; suggestion: string; why: string; }
/** A finished run of this factory that merged something. "goal" is from the requirements that a person approved. Nothing else of them is read, above all no hidden test. */
export interface Merged { id: string; title: string; goal: string | null; /** The requests that it began with. */ ids: string[]; }
/** What one look at the finished wordings found, after our code has checked it. */
export interface Compared { same: string[][]; built: { id: string; run: string }[]; }
export interface Sort { id: string; product: string; ids: string[]; /** Null for a batch. For a look at the finished wordings: what it was about, and the new runs in it. */ pass: string | null; runs: string[] | null; begun_at: Date; ended_at: Date | null; cost_usd: number; error: string | null; }
export interface Read { product: string; source: string; read_at: Date | null; trouble: string | null; }

/** So many at once. What could not be sorted in a big batch gets one more try in a small one, so that one bad text does not hold up the others. */
export const SIZES = [20, 5];
/** Only this much of a text is kept. */
const KEPT = 20_000;
/** Cuts without leaving half a character, which the database would refuse. */
export const cut = (t: string, n: number) => (t.length > n ? t.slice(0, n).replace(/[\ud800-\udbff]$/, "") : t);
const clean = (t: string) => t.replaceAll("\0", "").replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "\ufffd");
export const hashText = (x: Pick<Issue, "title" | "text">) => createHash("sha256").update(`${x.title}\n${x.text}`).digest("hex").slice(0, 32);
const ALL = "id, product, source, url, title, state, comments, created_at, updated_at, hash, sorted_hash, tries, kind, wording, same_as, suggestion, why, apart, hidden_at, compared, built";
const STOPPED = "The engine stopped in the middle of it";

export class Requests {
  private store: Store;
  constructor(store: Store) { this.store = store; }
  private get db() { return this.store.pool; }
  private async whole<T>(lock: string, fn: (db: pg.PoolClient) => Promise<T>): Promise<T> {
    const db = await this.db.connect();
    try { await db.query("BEGIN"); await db.query(`SELECT pg_advisory_xact_lock(${lock})`); const r = await fn(db); await db.query("COMMIT"); return r; }
    catch (e) { await db.query("ROLLBACK").catch(() => {}); throw e; } finally { db.release(); }
  }
  /** Changes groups. The page and the sorter may do it at the same time, so one waits for the other. */
  private change = <T>(product: string, fn: (g: Groups<Listed>, db: pg.PoolClient) => Promise<T> | T) => this.whole(`727275, hashtext(${this.quote(product)})`, async (db) => {
    const g = new Groups<Listed>((await db.query(`SELECT ${ALL} FROM factory.requests WHERE product = $1`, [product])).rows), r = await fn(g, db);
    for (const x of g.changed) await db.query("UPDATE factory.requests SET same_as = $3, apart = $4, hidden_at = $5 WHERE product = $1 AND id = $2", [product, x.id, x.same_as, JSON.stringify(x.apart), x.hidden_at]);
    return r;
  });
  private quote = (s: string) => `'${s.replaceAll("'", "''")}'`;

  /** Saves what was read. A closed issue is only of interest if it was open before. An older copy never replaces a newer one. */
  async save(product: string, issues: Issue[]) {
    if (!issues.length) return;
    const rows = [...new Map(issues.map((x) => { const y = { ...x, title: clean(x.title), text: clean(x.text) }; return [x.id, { ...y, hash: hashText(y), text: cut(y.text, KEPT) }] as const; })).values()];
    await this.db.query(`INSERT INTO factory.requests AS r (id, product, source, url, title, text, state, comments, created_at, updated_at, hash)
      SELECT x.id, $1, x.source, x.url, x.title, x.text, x.state, x.comments, x.created_at, x.updated_at, x.hash FROM jsonb_to_recordset($2::jsonb) AS x(id text, source text, url text, title text, text text, state text, comments int, created_at timestamptz, updated_at timestamptz, hash text)
      WHERE x.state = 'open' OR EXISTS (SELECT 1 FROM factory.requests k WHERE k.product = $1 AND k.id = x.id)
      ON CONFLICT (product, id) DO UPDATE SET url = excluded.url, title = excluded.title, text = excluded.text, state = excluded.state, comments = excluded.comments, updated_at = excluded.updated_at, hash = excluded.hash, tries = CASE WHEN r.hash = excluded.hash THEN r.tries ELSE 0 END
      WHERE excluded.updated_at >= r.updated_at`, [product, JSON.stringify(rows)]);
  }
  async reads(product: string): Promise<Read[]> { return (await this.db.query("SELECT * FROM factory.requests_read WHERE product = $1", [product])).rows; }
  /** "at" is when the reading began, and it is saved only after all pages arrived. */
  async readWhole(product: string, source: string, at: Date) { await this.db.query("INSERT INTO factory.requests_read (product, source, read_at) VALUES ($1,$2,$3) ON CONFLICT (product, source) DO UPDATE SET read_at = $3, trouble = NULL", [product, source, at]); }
  async readFailed(product: string, source: string, trouble: string) { await this.db.query("INSERT INTO factory.requests_read (product, source, trouble) VALUES ($1,$2,$3) ON CONFLICT (product, source) DO UPDATE SET trouble = $3", [product, source, clean(trouble).slice(0, 500)]); }

  /** Everything of a product, without the texts. */
  async list(product: string): Promise<Listed[]> { return (await this.db.query(`SELECT ${ALL} FROM factory.requests WHERE product = $1 ORDER BY created_at, id`, [product])).rows; }
  async texts(product: string, ids: string[]): Promise<Map<string, string>> { return new Map((await this.db.query("SELECT id, text FROM factory.requests WHERE product = $1 AND id = ANY($2)", [product, ids])).rows.map((r) => [r.id, r.text])); }

  /** The next requests to sort: open, and new or with another text than before. Those that failed come last and in small batches. After that they stay unsorted. */
  async due(product: string, sources: string[]): Promise<Request[]> {
    const { rows } = await this.db.query(`SELECT ${ALL}, text FROM factory.requests WHERE product = $1 AND source = ANY($2) AND state = 'open' AND sorted_hash IS DISTINCT FROM hash AND tries < $3 ORDER BY tries, tried_at NULLS FIRST, created_at, id LIMIT $4`, [product, sources, SIZES.length, SIZES[0]]);
    const tries = rows[0]?.tries ?? 0; return rows.filter((r) => r.tries === tries).slice(0, SIZES[tries]);
  }
  /** Writes the batch down before anything is paid, and sets the most that it can cost aside. A crash from here on has used one of the tries. */
  begin = (id: string, product: string, usd: number, ids: string[], pass?: { key: string; runs: string[] }): Promise<NoRoom | null> => this.whole("727274", async (db) => {
    const no = await this.store.noRoom(product, usd, db); if (no) return no;
    await db.query("INSERT INTO factory.sorts (id, product, ids, cost_usd, error, pass, runs) VALUES ($1,$2,$3,$4,$5,$6,$7)", [id, product, JSON.stringify(ids), usd, STOPPED, pass?.key ?? null, pass ? JSON.stringify(pass.runs) : null]);
    if (!pass) await db.query("UPDATE factory.requests SET tries = tries + 1, tried_at = now() WHERE product = $1 AND id = ANY($2)", [product, ids]);
    return null;
  });
  /** Saves the answers. "hashes" are the texts that were sorted: one that changed in the meantime is sorted again. */
  sorted = (sort: string, product: string, answers: Sorted[], hashes: Map<string, string>) => this.change(product, async (g, db) => {
    for (const a of answers) {
      g.put(a.id, a.same_as);
      await db.query("UPDATE factory.requests SET kind = $3, wording = $4, suggestion = $5, why = $6, sorted_hash = $7, built = CASE WHEN wording = $4 THEN built END WHERE product = $1 AND id = $2", [product, a.id, a.kind, a.wording, a.suggestion, a.why, hashes.get(a.id)]);
    }
    await db.query("UPDATE factory.sorts SET error = NULL WHERE id = $1", [sort]);
  });
  /** Saves what a look at the wordings "said" found. Groups can only grow here, and what a person took apart in the meantime stays apart. */
  compared = (sort: string, product: string, found: Compared, said: Map<string, string>) => this.change(product, async (g, db) => {
    for (const ids of found.same) g.joinAll(ids);
    for (const b of found.built) await db.query("UPDATE factory.requests SET built = $3 WHERE product = $1 AND id = $2", [product, b.id, b.run]);
    for (const [id, wording] of said) await db.query("UPDATE factory.requests SET compared = $3 WHERE product = $1 AND id = $2", [product, id, wording]);
    await db.query("UPDATE factory.sorts SET error = NULL WHERE id = $1", [sort]);
  });
  /** How often a look at exactly this was paid for without a result. */
  failures = async (product: string, key: string): Promise<number> => Number((await this.db.query("SELECT count(*) AS n FROM factory.sorts WHERE product = $1 AND pass = $2 AND error IS NOT NULL", [product, key])).rows[0].n);
  async sortFailed(sort: string, error: string) { await this.db.query("UPDATE factory.sorts SET error = $2 WHERE id = $1", [sort, clean(error).slice(0, 1000)]); }
  /** The batch is over. Its cost is known now, or null: then the most that it can cost stays. If no model was called, the try did not count. */
  async settle(s: Pick<Sort, "id" | "product" | "ids">, usd: number | null, called: boolean) {
    await this.whole("727274", async (db) => {
      const { rows } = await db.query("UPDATE factory.sorts SET cost_usd = coalesce($2, cost_usd), ended_at = now() WHERE id = $1 AND ended_at IS NULL RETURNING error, runs", [s.id, usd]);
      if (!rows[0]?.error || called) return;
      if (rows[0].runs) await db.query("UPDATE factory.sorts SET pass = NULL WHERE id = $1", [s.id]);
      else await db.query("UPDATE factory.requests SET tries = greatest(tries - 1, 0) WHERE product = $1 AND id = ANY($2)", [s.product, s.ids]);
    });
  }
  private sorts = async (where: string, values: unknown[] = []): Promise<Sort[]> => (await this.db.query(`SELECT * FROM factory.sorts ${where}`, values)).rows.map((r) => ({ ...r, cost_usd: Number(r.cost_usd) }));
  /** Batches whose cost nobody has looked up yet. After a start, these are from an engine that was stopped. */
  unsettled = () => this.sorts("WHERE ended_at IS NULL ORDER BY begun_at");
  lastSort = async (product: string): Promise<Sort | null> => (await this.sorts("WHERE product = $1 AND ended_at IS NOT NULL AND runs IS NULL ORDER BY begun_at DESC LIMIT 1", [product]))[0] ?? null;
  lastPass = async (product: string): Promise<Sort | null> => (await this.sorts("WHERE product = $1 AND ended_at IS NOT NULL AND runs IS NOT NULL ORDER BY begun_at DESC LIMIT 1", [product]))[0] ?? null;

  /** The whole group that a request belongs to, the oldest first. Empty when there is no such request. */
  group = async (product: string, id: string): Promise<Listed[]> => new Groups(await this.list(product)).of(id);
  /** What a person says on the page. "mark" is the group they saw. False when it is not that group any more. */
  apart = (product: string, id: string, mark: string) => this.change(product, (g) => { if (markOf(g.of(id)) !== mark || g.of(id).length < 2) return false; g.leave(id, true); return true; });
  hide = (product: string, id: string, mark: string, hidden: boolean) => this.change(product, (g) => { if (markOf(g.of(id)) !== mark) return false; g.hide(id, hidden ? new Date() : null); return true; });

  /** Runs of a product that began with requests, the newest last. */
  async runs(product: string): Promise<{ id: string; ids: string[]; ended: boolean }[]> {
    return (await this.db.query(`SELECT r.id, d.body->'features'->r.feature->'requests' AS ids, EXISTS (SELECT 1 FROM factory.events e WHERE e.run = r.id AND e.type = 'run.ended') AS ended
      FROM factory.runs r JOIN factory.definitions d ON d.version = r.definition WHERE r.product = $1 AND d.body->'features'->r.feature ? 'requests' ORDER BY r.created_at, r.id`, [product])).rows;
  }
  /** What the factory itself finished and merged in a product and nobody undid, as far as src/undone/ knows, the newest first, and which of these runs the requests were held against already. */
  async merged(product: string): Promise<{ merged: Merged[]; known: Set<string> }> {
    const { rows } = await this.db.query(`SELECT r.id, coalesce(d.body->'features'->r.feature->>'title', '') AS title, coalesce(d.body->'features'->r.feature->'requests', '[]') AS ids,
      (SELECT a.data#>>'{artifact,body,outcome,goal}' FROM factory.events a JOIN factory.events y ON y.run = a.run AND y.type = 'decision.made' AND y.data->>'decision' = 'approve' AND y.data->>'artifact' = a.data#>>'{artifact,hash}'
        WHERE a.run = r.id AND a.type = 'agent.finished' AND a.data#>>'{artifact,type}' = 'requirements' ORDER BY y.seq DESC LIMIT 1) AS goal
      FROM factory.runs r JOIN factory.definitions d ON d.version = r.definition WHERE r.product = $1 AND EXISTS (SELECT 1 FROM factory.events e WHERE e.run = r.id AND e.type = 'run.ended' AND e.data->>'result' = 'finished')
      AND EXISTS (SELECT 1 FROM factory.events e WHERE e.run = r.id AND e.type = 'effect.applied' AND e.data->>'effect' = 'merge')
      AND NOT EXISTS (SELECT 1 FROM factory.undone u WHERE u.run = r.id AND u.commit IS NOT NULL) ORDER BY r.created_at DESC, r.id`, [product]);
    const known = await this.db.query("SELECT DISTINCT jsonb_array_elements_text(runs) AS run FROM factory.sorts WHERE product = $1 AND runs IS NOT NULL AND error IS NULL", [product]);
    return { merged: rows.filter((r) => r.title || r.goal), known: new Set(known.rows.map((r) => r.run)) };
  }
  /** Calls "create" unless one of these requests has a run that is still open. Then it returns that run. Two at the same moment make one. */
  once = (product: string, ids: string[], create: () => Promise<void>): Promise<string | null> => this.whole(`727276, hashtext(${this.quote(product)})`, async () => {
    const open = (await this.runs(product)).find((r) => !r.ended && r.ids.some((x) => ids.includes(x))); if (open) return open.id;
    await create(); return null;
  });
}
/** Says which requests a group holds, so that an answer about an old picture of it can be refused. */
export const markOf = (group: Pick<Listed, "id">[]) => createHash("sha256").update(group.map((r) => r.id).sort().join("\n")).digest("hex").slice(0, 12);
