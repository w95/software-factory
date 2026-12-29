import pg from "pg";
import type { Body, Decision, Definition } from "./types.ts";

const SCHEMA = `
CREATE SCHEMA IF NOT EXISTS factory;
CREATE TABLE IF NOT EXISTS factory.definitions (version text PRIMARY KEY, body jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS factory.runs (
  id text PRIMARY KEY, definition text NOT NULL REFERENCES factory.definitions, pipeline text NOT NULL,
  product text NOT NULL, feature text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS factory.events (
  seq bigserial PRIMARY KEY, run text NOT NULL REFERENCES factory.runs, key text NOT NULL, type text NOT NULL,
  data jsonb NOT NULL, at timestamptz NOT NULL DEFAULT now(), UNIQUE (run, key));
CREATE TABLE IF NOT EXISTS factory.decisions (
  id text PRIMARY KEY, run text NOT NULL REFERENCES factory.runs, topic text NOT NULL, workflow text NOT NULL,
  body jsonb NOT NULL, delivered boolean NOT NULL DEFAULT false, at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS factory.lessons (
  id text PRIMARY KEY, product text NOT NULL, component text, text text NOT NULL, evidence jsonb NOT NULL,
  status text NOT NULL DEFAULT 'proposed', decided_by text, at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS factory.current (name text PRIMARY KEY, version text NOT NULL REFERENCES factory.definitions, at timestamptz NOT NULL DEFAULT now());
CREATE OR REPLACE FUNCTION factory.no_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'the event log cannot be changed'; END $$;
CREATE OR REPLACE TRIGGER events_append_only BEFORE UPDATE OR DELETE ON factory.events FOR EACH ROW EXECUTE FUNCTION factory.no_change();`;

export interface Run { id: string; definition: string; pipeline: string; product: string; feature: string; }
export interface Event { seq: number; run: string; key: string; type: string; data: Body; at: Date; }

export class Store {
  readonly pool: pg.Pool;
  constructor(url: string) { this.pool = new pg.Pool({ connectionString: url, max: 10 }); this.pool.on("error", () => {}); }
  migrate = async () => { await this.pool.query(`SELECT pg_advisory_xact_lock(727272); ${SCHEMA}`); };
  close = () => this.pool.end();

  async saveDefinition(version: string, d: Definition) { await this.pool.query("INSERT INTO factory.definitions (version, body) VALUES ($1, $2) ON CONFLICT DO NOTHING", [version, JSON.stringify(d)]); }
  async definition(version: string): Promise<Definition> { return (await this.pool.query("SELECT body FROM factory.definitions WHERE version = $1", [version])).rows[0].body; }
  /** The newest version of each factory folder. New runs from the web page use it. */
  async publish(version: string, d: Definition) { await this.saveDefinition(version, d); await this.pool.query("INSERT INTO factory.current (name, version) VALUES ($1, $2) ON CONFLICT (name) DO UPDATE SET version = $2, at = now()", [d.name, version]); }
  async current(): Promise<string[]> { return (await this.pool.query("SELECT version FROM factory.current ORDER BY at DESC")).rows.map((r) => r.version); }
  /** Grows with every event and every new run. */
  async last(run: string | null): Promise<number> { return Number((await this.pool.query("SELECT coalesce(max(seq), 0) + (SELECT count(*) FROM factory.runs WHERE $1::text IS NULL) AS n FROM factory.events WHERE $1::text IS NULL OR run = $1", [run])).rows[0].n); }
  async engineRuns(): Promise<boolean> { return (await this.pool.query("SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND objid = 727273 AND granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())")).rowCount! > 0; }
  async waitsFor(run: string, topic: string): Promise<boolean> { return !(await this.pool.query("SELECT 1 FROM factory.events WHERE run = $1 AND type IN ('decision.made', 'withdrawn') AND data->>'topic' = $2 LIMIT 1", [run, topic])).rowCount; }
  async createRun(r: Run) { await this.pool.query("INSERT INTO factory.runs (id, definition, pipeline, product, feature) VALUES ($1,$2,$3,$4,$5)", [r.id, r.definition, r.pipeline, r.product, r.feature]); }
  async run(id: string): Promise<Run | null> { return (await this.pool.query("SELECT * FROM factory.runs WHERE id = $1", [id])).rows[0] ?? null; }
  async runs(): Promise<Run[]> { return (await this.pool.query("SELECT * FROM factory.runs ORDER BY created_at, id")).rows; }
  async unstarted(): Promise<string[]> { return (await this.pool.query("SELECT id FROM factory.runs r WHERE NOT EXISTS (SELECT 1 FROM factory.events e WHERE e.run = r.id) ORDER BY created_at")).rows.map((r) => r.id); }

  /** The key makes writing the same fact twice harmless, which is what lets a step run again after a crash. */
  async append(run: string, key: string, type: string, data: object) { await this.pool.query("INSERT INTO factory.events (run, key, type, data) VALUES ($1,$2,$3,$4) ON CONFLICT (run, key) DO NOTHING", [run, key, type, JSON.stringify(data)]); }
  async event(run: string, key: string): Promise<Body | null> { return (await this.pool.query("SELECT data FROM factory.events WHERE run = $1 AND key = $2", [run, key])).rows[0]?.data ?? null; }
  /** Seconds since a fact was written. */
  async age(run: string, key: string): Promise<number> { return Number((await this.pool.query("SELECT extract(epoch FROM now() - at) AS s FROM factory.events WHERE run = $1 AND key = $2", [run, key])).rows[0]?.s ?? 0); }
  async decisionIds(run: string): Promise<string[]> { return (await this.pool.query("SELECT id FROM factory.decisions WHERE run = $1", [run])).rows.map((r) => r.id); }
  async runsWithFailure(product: string, component: string | null, gate: string): Promise<string[]> {
    return (await this.pool.query("SELECT DISTINCT e.run FROM factory.events e JOIN factory.runs r ON r.id = e.run WHERE e.type = 'gate.failed' AND r.product = $1 AND e.data->>'component' IS NOT DISTINCT FROM $2 AND e.data->>'gate' = $3 ORDER BY 1", [product, component, gate])).rows.map((r) => r.run);
  }
  async events(run: string): Promise<Event[]> { return (await this.pool.query("SELECT * FROM factory.events WHERE run = $1 ORDER BY seq", [run])).rows.map((r) => ({ ...r, seq: Number(r.seq) })); }
  async spent(run: string): Promise<{ usd: number; allowances: number }> {
    const { rows } = await this.pool.query("SELECT coalesce(sum((data->>'cost_usd')::numeric) FILTER (WHERE type IN ('agent.finished', 'gate.result')), 0) AS usd, count(*) FILTER (WHERE type = 'decision.made' AND data->>'decision' = 'continue') AS more FROM factory.events WHERE run = $1", [run]);
    return { usd: Number(rows[0].usd), allowances: 1 + Number(rows[0].more) };
  }

  async addDecision(run: string, topic: string, workflow: string, d: Decision) { await this.pool.query("INSERT INTO factory.decisions (id, run, topic, workflow, body) VALUES ($1,$2,$3,$4,$5)", [d.id, run, topic, workflow, JSON.stringify(d)]); }
  async undelivered(): Promise<{ id: string; topic: string; workflow: string; body: Decision }[]> { return (await this.pool.query("SELECT id, topic, workflow, body FROM factory.decisions WHERE NOT delivered ORDER BY at")).rows; }
  async delivered(id: string) { await this.pool.query("UPDATE factory.decisions SET delivered = true WHERE id = $1", [id]); }

  async proposeLesson(id: string, product: string, component: string | null, text: string, evidence: object) { await this.pool.query("INSERT INTO factory.lessons (id, product, component, text, evidence) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING", [id, product, component, text, JSON.stringify(evidence)]); }
  async lessons(status: string): Promise<{ id: string; product: string; component: string | null; text: string; evidence: Body }[]> { return (await this.pool.query("SELECT * FROM factory.lessons WHERE status = $1 ORDER BY at", [status])).rows; }
  async decideLesson(id: string, status: "accepted" | "rejected", by: string): Promise<boolean> { return (await this.pool.query("UPDATE factory.lessons SET status = $2, decided_by = $3 WHERE id = $1 AND status = 'proposed'", [id, status, by])).rowCount === 1; }
}
