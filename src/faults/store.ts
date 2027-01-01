import type pg from "pg";
import { hashOf } from "../engine/hash.ts";
import type { Event, Store } from "../engine/store.ts";
import type { Report } from "./clean.ts";
import type { Issue } from "./sentry.ts";

/**
 * open: nobody works on it. started: a run looks for the cause or repairs it. merged: the repair is in the main branch. fixed: that commit is live.
 * back: seen again on a version that has the repair. down: the live address does not answer. closed: it is over, without a repair by the factory.
 */
export type State = "open" | "started" | "merged" | "fixed" | "back" | "down" | "closed";
/** What is said about an address that does not answer. */
export interface Silence { component: string; place: string; }
export interface Fault {
  id: string; product: string; source: "sentry" | "health"; /** The number of the issue, or the name of the component. */ number: string; state: State; body: Report | Silence; events: number; users: number; first_seen: Date; last_seen: Date;
  /** The newest run. It may have ended without a repair. */ run: string | null; tries: number; /** The commits of the main branch that hold the repair, by component. */ fixes: Record<string, string> | null; fixed_at: Date | null; back_at: Date | null;
  news: "new" | "back" | "down" | null; news_n: number; begun_at: Date | null; sent_at: Date | null; error: string | null;
}
export interface Reading { product: string; source: string; /** Faults from before this moment are not news. */ since: Date; read_at: Date | null; trouble: string | null; }
/** Only one of them may start runs at a time. See src/engine/store.ts for the other locks. */
const LOCK = 727276;
export const idOf = (product: string, source: string, number: string) => `fault-${hashOf([product, source, number]).slice(0, 10)}`;
const ENDED = "EXISTS (SELECT 1 FROM factory.events e WHERE e.run = f.run AND e.type = 'run.ended')";

export class Faults {
  readonly store: Store; private pool: pg.Pool;
  constructor(store: Store) { this.store = store; this.pool = store.pool; }
  private rows = async (sql: string, values: unknown[] = []): Promise<Fault[]> => (await this.pool.query(sql, values)).rows.map((r) => ({ ...r, events: Number(r.events), users: Number(r.users) }));
  list = (product: string | null = null) => this.rows("SELECT * FROM factory.faults WHERE $1::text IS NULL OR product = $1 ORDER BY last_seen DESC, id", [product]);
  one = async (id: string): Promise<Fault | null> => (await this.rows("SELECT * FROM factory.faults WHERE id = $1", [id]))[0] ?? null;
  find = async (product: string, source: string, number: string) => (await this.rows("SELECT * FROM factory.faults WHERE product = $1 AND source = $2 AND number = $3", [product, source, number]))[0] ?? null;

  /** Notes when this source was looked at first. Twice is harmless. */
  async begin(product: string, source: string): Promise<Reading> { await this.pool.query("INSERT INTO factory.faults_read (product, source) VALUES ($1,$2) ON CONFLICT DO NOTHING", [product, source]); return (await this.pool.query("SELECT * FROM factory.faults_read WHERE product = $1 AND source = $2", [product, source])).rows[0]; }
  async readWhole(product: string, source: string) { await this.pool.query("UPDATE factory.faults_read SET read_at = now(), trouble = NULL WHERE product = $1 AND source = $2", [product, source]); }
  async trouble(product: string, source: string, text: string) { await this.pool.query("UPDATE factory.faults_read SET trouble = $3 WHERE product = $1 AND source = $2", [product, source, text]); }
  async readings(): Promise<Reading[]> { return (await this.pool.query("SELECT * FROM factory.faults_read ORDER BY product, source")).rows; }

  /** One row for each issue, however often it is recorded. */
  async record(product: string, i: Issue, report: Report, news: boolean): Promise<string> {
    const id = idOf(product, "sentry", i.number);
    await this.pool.query(`INSERT INTO factory.faults (id, product, source, number, state, body, events, users, first_seen, last_seen, news, news_n) VALUES ($1,$2,'sentry',$3,'open',$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING`, [id, product, i.number, JSON.stringify(report), i.events, i.users, i.first_seen, i.last_seen, news ? "new" : null, news ? 1 : 0]);
    return id;
  }
  /** Seen again. Somebody can have opened an issue again that was closed in Sentry. */
  async seen(id: string, i: Issue) { await this.pool.query("UPDATE factory.faults SET events = $2, users = $3, last_seen = greatest(last_seen, $4), state = CASE WHEN state = 'closed' THEN 'open' ELSE state END, at = now() WHERE id = $1", [id, i.events, i.users, i.last_seen]); }
  /** Its text stays the old one until now, because the new one comes from a version that has the repair. */
  async back(id: string, i: Issue, report: Report) { await this.pool.query("UPDATE factory.faults SET state = 'back', body = $5, events = $2, users = $3, last_seen = greatest(last_seen, $4), back_at = now(), news = 'back', news_n = news_n + 1, begun_at = NULL, sent_at = NULL, ref = NULL, error = NULL, at = now() WHERE id = $1 AND state = 'fixed'", [id, i.events, i.users, i.last_seen, JSON.stringify(report)]); }
  async close(ids: string[]) { await this.pool.query("UPDATE factory.faults SET state = 'closed', at = now() WHERE id = ANY($1) AND state IN ('open', 'back')", [ids]); }

  /** True when this is news: the address answered before. */
  async down(product: string, component: string): Promise<string> {
    const id = idOf(product, "health", component);
    await this.pool.query(`INSERT INTO factory.faults (id, product, source, number, state, body, first_seen, last_seen, news, news_n) VALUES ($1,$2,'health',$3,'down',$4,now(),now(),'down',1)
      ON CONFLICT (product, source, number) DO UPDATE SET last_seen = now(), at = now(),
        events = faults.events + (faults.state <> 'down')::int, state = 'down', news_n = faults.news_n + (faults.state <> 'down')::int,
        begun_at = CASE WHEN faults.state = 'down' THEN faults.begun_at END, sent_at = CASE WHEN faults.state = 'down' THEN faults.sent_at END, ref = CASE WHEN faults.state = 'down' THEN faults.ref END`, [id, product, component, JSON.stringify({ component, place: component })]);
    return id;
  }
  async up(product: string, component: string) { await this.pool.query("UPDATE factory.faults SET state = 'closed', at = now() WHERE product = $1 AND source = 'health' AND number = $2 AND state = 'down'", [product, component]); }

  /** Makes the run and ties it to the fault in one step, so a crash leaves both or none. "make" says what is saved. */
  async start(id: string, alone: boolean, make: (f: Fault) => { run: string; version: string; definition: string; pipeline: string; feature: string }): Promise<{ run: string } | { open: string } | { no: State } | null> {
    const db = await this.pool.connect();
    try {
      await db.query("BEGIN"); await db.query("SELECT pg_advisory_xact_lock($1)", [LOCK]);
      const r = (await db.query(`SELECT f.*, f.run IS NOT NULL AND NOT ${ENDED} AS busy FROM factory.faults f WHERE id = $1`, [id])).rows[0];
      const stop = async <T>(x: T) => { await db.query("ROLLBACK"); return x; };
      if (!r) return await stop(null);
      if (r.busy) return await stop({ open: r.run as string });
      if (!["open", "back"].includes(r.state)) return await stop({ no: r.state as State });
      if (alone) { const other = (await db.query(`SELECT f.run FROM factory.faults f WHERE f.product = $1 AND f.run IS NOT NULL AND NOT ${ENDED} LIMIT 1`, [r.product])).rows[0]; if (other) return await stop({ open: other.run as string }); }
      const m = make({ ...r, events: Number(r.events), users: Number(r.users) });
      await db.query("INSERT INTO factory.definitions (version, body) VALUES ($1, $2) ON CONFLICT DO NOTHING", [m.version, m.definition]);
      await db.query("INSERT INTO factory.runs (id, definition, pipeline, product, feature) VALUES ($1,$2,$3,$4,$5)", [m.run, m.version, m.pipeline, r.product, m.feature]);
      await db.query("UPDATE factory.faults SET state = 'started', run = $2, tries = tries + 1, fixes = NULL, fixed_at = NULL, at = now() WHERE id = $1", [id, m.run]);
      await db.query("COMMIT"); return { run: m.run };
    } catch (e) { await db.query("ROLLBACK").catch(() => {}); throw e; } finally { db.release(); }
  }
  /** Looks what became of the runs. */
  async settle() {
    for (const f of await this.rows("SELECT * FROM factory.faults WHERE state = 'started'")) {
      const o = outcomeOf(await this.store.events(f.run!)); if (!o) continue;
      if (o.fixes) await this.pool.query("UPDATE factory.faults SET state = 'merged', fixes = $3, at = now() WHERE id = $1 AND run = $2 AND state = 'started'", [f.id, f.run, JSON.stringify(o.fixes)]);
      else await this.pool.query("UPDATE factory.faults SET state = CASE WHEN back_at IS NULL THEN 'open' ELSE 'back' END, at = now() WHERE id = $1 AND run = $2 AND state = 'started'", [f.id, f.run]);
    }
  }
  repaired = (product: string) => this.rows("SELECT * FROM factory.faults WHERE product = $1 AND state IN ('merged', 'fixed')", [product]);
  async live(id: string, at: Date) { await this.pool.query("UPDATE factory.faults SET state = 'fixed', fixed_at = $2, at = now() WHERE id = $1 AND state = 'merged'", [id, at]); }
  async gone(id: string) { await this.pool.query("UPDATE factory.faults SET state = 'merged', fixed_at = NULL, at = now() WHERE id = $1 AND state = 'fixed'", [id]); }

  /** Known by now and not told yet. What is over is no news any more. */
  due = () => this.rows("SELECT * FROM factory.faults WHERE news IS NOT NULL AND sent_at IS NULL AND state NOT IN ('closed', 'fixed') ORDER BY first_seen, id");
  /** Written before sending. "first" is false when an earlier try may have sent it already. */
  async beginNews(f: Fault): Promise<{ since: Date; first: boolean }> {
    const made = await this.pool.query("UPDATE factory.faults SET begun_at = now() WHERE id = $1 AND news_n = $2 AND begun_at IS NULL RETURNING begun_at", [f.id, f.news_n]);
    return { first: made.rowCount === 1, since: (made.rowCount ? made : await this.pool.query("SELECT coalesce(begun_at, now()) AS begun_at FROM factory.faults WHERE id = $1", [f.id])).rows[0].begun_at };
  }
  async newsSent(f: Fault, ref: string) { await this.pool.query("UPDATE factory.faults SET sent_at = now(), ref = $3, error = NULL WHERE id = $1 AND news_n = $2", [f.id, f.news_n, ref]); }
  async newsFailed(f: Fault, error: string) { await this.pool.query("UPDATE factory.faults SET error = $3 WHERE id = $1 AND news_n = $2 AND sent_at IS NULL", [f.id, f.news_n, error]); }
}

/** Null while the run goes on. The repair counts as merged when every part of the plan is, or when the run ended after a part of it. */
export function outcomeOf(events: Event[]): { fixes: Record<string, string> | null } | null {
  const plan = events.findLast((e) => e.type === "agent.finished" && (e.data.artifact as any)?.type === "plan")?.data as any, parts = (plan?.artifact.body.phases ?? []).reduce((n: number, p: any) => n + (p.changes?.length ?? 0), 0);
  const merged = events.filter((e) => e.type === "effect.applied" && e.data.effect === "merge").map((e) => e.data as any), ended = events.some((e) => e.type === "run.ended");
  if (!ended && !(merged.length && merged.length >= parts)) return null;
  return { fixes: merged.length ? Object.fromEntries(merged.map((m) => [String(m.component), String(m.result?.merged_as ?? "")])) : null };
}
