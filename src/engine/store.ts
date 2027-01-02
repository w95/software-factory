import pg from "pg";
import { FAULT_TABLES } from "../faults/tables.ts";
import { REQUEST_TABLES, SORTS_MONEY } from "../requests/tables.ts";
import type { Counted } from "./status.ts";
import { STAYS_OPEN, TRIAL } from "./types.ts";
import type { Arm, Body, Component, Decision, Definition, Limits, Product, ReleaseState, Rule } from "./types.ts";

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
ALTER TABLE factory.current ADD COLUMN IF NOT EXISTS no_image jsonb NOT NULL DEFAULT '{}';
CREATE TABLE IF NOT EXISTS factory.limits (one boolean PRIMARY KEY DEFAULT true CHECK (one), body jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS factory.work (key text PRIMARY KEY, run text NOT NULL REFERENCES factory.runs, product text NOT NULL, usd numeric NOT NULL, engine text NOT NULL, at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS factory.messages (run text NOT NULL REFERENCES factory.runs, key text NOT NULL, begun_at timestamptz NOT NULL DEFAULT now(), sent_at timestamptz, ref text, error text, PRIMARY KEY (run, key));
CREATE TABLE IF NOT EXISTS factory.costs (key text NOT NULL, day text NOT NULL, model text NOT NULL, run text NOT NULL, body jsonb NOT NULL, PRIMARY KEY (key, day, model));
CREATE TABLE IF NOT EXISTS factory.costs_read (one boolean PRIMARY KEY DEFAULT true CHECK (one), at timestamptz NOT NULL);
ALTER TABLE factory.costs_read ADD COLUMN IF NOT EXISTS calls_at timestamptz;
CREATE TABLE IF NOT EXISTS factory.calls (id text PRIMARY KEY, run text NOT NULL, start timestamptz NOT NULL, body jsonb NOT NULL);
CREATE INDEX IF NOT EXISTS calls_run ON factory.calls (run);
CREATE INDEX IF NOT EXISTS calls_start ON factory.calls (start);
CREATE TABLE IF NOT EXISTS factory.previews (run text NOT NULL REFERENCES factory.runs, topic text NOT NULL, artifact text NOT NULL, name text NOT NULL UNIQUE, url text NOT NULL,
  sandbox text, address text, state text NOT NULL, reason text NOT NULL DEFAULT '', asked boolean NOT NULL DEFAULT false, started_at timestamptz NOT NULL, visited_at timestamptz, PRIMARY KEY (run, topic, artifact));
CREATE TABLE IF NOT EXISTS factory.releases (id text PRIMARY KEY, seq bigserial, run text NOT NULL REFERENCES factory.runs, artifact text NOT NULL, product text NOT NULL, component text NOT NULL, environment text NOT NULL, url text NOT NULL,
  commit text NOT NULL, previous text, state text NOT NULL, reason text NOT NULL DEFAULT '', started_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz);
CREATE UNIQUE INDEX IF NOT EXISTS releases_one_open ON factory.releases (product, component, environment) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS releases_one_live ON factory.releases (product, component, environment) WHERE state = 'live';
CREATE TABLE IF NOT EXISTS factory.undone (run text NOT NULL REFERENCES factory.runs, key text NOT NULL, commit text, at timestamptz, PRIMARY KEY (run, key));
CREATE TABLE IF NOT EXISTS factory.undone_read (repository text PRIMARY KEY, at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS factory.trials (id text PRIMARY KEY, body jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS factory.trial_runs (run text PRIMARY KEY REFERENCES factory.runs, trial text NOT NULL REFERENCES factory.trials, task text NOT NULL, arm text NOT NULL, nr integer NOT NULL, UNIQUE (trial, task, arm, nr));
CREATE TABLE IF NOT EXISTS factory.product_keys (product text NOT NULL, name text NOT NULL, address text NOT NULL, state text NOT NULL, at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (product, name, address));
CREATE INDEX IF NOT EXISTS events_type_at ON factory.events (type, at);${FAULT_TABLES}
CREATE OR REPLACE FUNCTION factory.no_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'the event log cannot be changed'; END $$;
CREATE OR REPLACE TRIGGER events_append_only BEFORE UPDATE OR DELETE ON factory.events FOR EACH ROW EXECUTE FUNCTION factory.no_change();${REQUEST_TABLES}`;

/** What the gateway counted for the attempts of one run, under their labels. */
export type Paid = Map<string, number>;
export interface Run { id: string; definition: string; pipeline: string; product: string; feature: string; }
export interface Event { seq: number; run: string; key: string; type: string; data: Body; at: Date; }

/** What is in force when no factory folder was put in force yet. */
export const DEFAULT_LIMITS: Limits = { max_sandboxes: 3 };
/** Why work cannot start for lack of money. "ask": waiting for other work does not help, so a person has to know. */
export interface NoRoom { ask: boolean; text: string; }
export interface Usage { limits: Limits; working: number; spent: number; held: number; }
const usd = (n: number) => `$${n.toFixed(2)}`;
/**
 * A run costs what its log says, or what the gateway counted for its calls if that is more: an attempt whose end nobody saw is only there.
 * Both are LiteLLM's price, and a call that failed is in neither.
 */
const LOGGED = "coalesce(sum((e.data->>'cost_usd')::numeric) FILTER (WHERE e.type IN ('agent.finished', 'gate.result')), 0)", CALLED = "coalesce(sum((c.body->>'usd')::numeric) FILTER (WHERE c.body->>'ok' IS DISTINCT FROM 'false'), 0)";
const MONTH = "date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'";

/** A running copy of one version that waits for approval. It is not part of the log, because nothing is decided by it. */
export interface Preview {
  run: string; topic: string; artifact: string; /** Random, and part of the address. */ name: string; url: string;
  /** The label of its sandbox. Null once the sandbox is known to be gone. */
  sandbox: string | null; /** Where the proxy finds it. */ address: string | null;
  state: "starting" | "ready" | "failed" | "closed"; /** Why it failed or closed. */ reason: string; /** A person wants it opened again. */ asked: boolean; started_at: Date; visited_at: Date | null;
}
/** One try to put one component live. "ended_at" is null while it is open: then something is happening to the live product. */
export interface Release { id: string; seq: number; run: string; artifact: string; product: string; component: string; environment: string; url: string; commit: string; previous: string | null; state: ReleaseState; reason: string; started_at: Date; ended_at: Date | null; }
type NewRelease = Omit<Release, "seq" | "started_at" | "ended_at" | "state" | "reason">;
/** A merge in the log that names the commit it became. */
export interface Merge { run: string; key: string; commit: string; url: string; component: Component; }
/** What became of a merge. Without a commit it is still in the main branch. */
export interface Undone { run: string; key: string; commit: string | null; at: Date | null; }
/** One run of a trial. "task" is the old run that it repeats. */
export interface TrialRow { run: string; trial: string; task: string; arm: Arm; nr: number; }
/** What was fixed before the first run of a trial: the two versions of the role, the tasks, the money and the rule. */
export interface Trial {
  id: string; role: string; product: string; /** The id of the check that runs the hidden tests. */ gate: string; tasks: { run: string; title: string }[]; rule: Rule; max_usd: number;
  /** The fingerprints of both versions, and the file of the new one. */ now: string; new: string; text: string; at?: Date;
}
/** Whether a test key that a plan names is in the vault. Never the key. */
export interface SavedKey { product: string; name: string; address: string; state: "saved" | "missing" | /** Saved for another address. */ "elsewhere" | "unusable"; at: Date; }
type Which = Pick<Preview, "run" | "topic" | "artifact">;

export class Store {
  readonly pool: pg.Pool;
  /** The test keys in all plans of runs that have not ended. */
  keysWanted = async (): Promise<Pick<SavedKey, "product" | "name" | "address">[]> => (await this.pool.query(`
    SELECT DISTINCT r.product, h->'key'->>'name' AS name, h->>'name' AS address FROM factory.events e JOIN factory.runs r ON r.id = e.run,
      jsonb_path_query(e.data, 'lax $.artifact.body.phases[*].changes[*].hosts[*] ? (@.key.name.type() == "string" && @.name.type() == "string")') h
    WHERE e.type = 'agent.finished' AND e.data->'artifact'->>'type' = 'plan' AND h->'key'->>'name' ~ '^[A-Z][A-Z0-9_]{2,79}$' AND NOT EXISTS (SELECT 1 FROM factory.events x WHERE x.run = e.run AND x.type = 'run.ended') LIMIT 200`)).rows;
  /** Replaces all that was known before. */
  saveKeyStates = async (all: Omit<SavedKey, "at">[]) => { await this.pool.query(`WITH now AS (SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(product text, name text, address text, state text)), gone AS (DELETE FROM factory.product_keys k WHERE NOT EXISTS (SELECT 1 FROM now n WHERE (n.product, n.name, n.address) = (k.product, k.name, k.address)))
    INSERT INTO factory.product_keys (product, name, address, state) SELECT product, name, address, state FROM now ON CONFLICT (product, name, address) DO UPDATE SET state = EXCLUDED.state, at = now()`, [JSON.stringify(all)]); };
  /** What the engine saw a moment ago. An older answer may be wrong by now, so it is none. */
  keyStates = async (product: string): Promise<SavedKey[]> => (await this.pool.query(`SELECT * FROM factory.product_keys WHERE product = $1 AND at > now() - interval '1 minute'`, [product])).rows;
  constructor(url: string) { this.pool = new pg.Pool({ connectionString: url, max: 10 }); this.pool.on("error", () => {}); }
  migrate = async () => { await this.pool.query(`SELECT pg_advisory_xact_lock(727272); ${SCHEMA}`); };
  close = () => this.pool.end();

  async saveDefinition(version: string, d: Definition) { await this.pool.query("INSERT INTO factory.definitions (version, body) VALUES ($1, $2) ON CONFLICT DO NOTHING", [version, JSON.stringify(d)]); }
  async definition(version: string): Promise<Definition> { return (await this.pool.query("SELECT body FROM factory.definitions WHERE version = $1", [version])).rows[0].body; }
  /** The newest version of each factory folder. New runs from the web page use it. "noImage" says why unmapped products have no sandbox image. Only who builds them knows, so without it the earlier answer stays. */
  async publish(version: string, d: Definition, noImage?: Record<string, string>) { await this.saveDefinition(version, d); await this.pool.query("INSERT INTO factory.current (name, version, no_image) VALUES ($1, $2, coalesce($3::jsonb, '{}')) ON CONFLICT (name) DO UPDATE SET version = $2, at = now(), no_image = coalesce($3::jsonb, factory.current.no_image)", [d.name, version, noImage ? JSON.stringify(noImage) : null]); }
  /** Why this product of a factory folder cannot be mapped now. Null if its image is there, or if nobody said otherwise. */
  async noImage(d: Definition, product: string): Promise<string | null> {
    if (!d.products[product]?.survey) return null;
    const why = (await this.pool.query("SELECT no_image ->> $2 AS why FROM factory.current WHERE name = $1", [d.name, product])).rows[0]?.why as string | null | undefined;
    return why ? `"${product}" cannot be mapped yet, because its sandbox image could not be made. Repair the cause, then deploy again or use "up", which tries the image again. Nothing was started. The reason: ${why}` : null;
  }
  /** Every product that the files in force name. If two factory folders name the same one, the newest folder counts. */
  async inForce(): Promise<{ d: Definition; p: Product }[]> {
    const all = new Map<string, { d: Definition; p: Product }>();
    for (const version of await this.current()) { const d = await this.definition(version); for (const p of Object.values(d.products)) if (!all.has(p.id)) all.set(p.id, { d, p }); }
    return [...all.values()];
  }
  async current(): Promise<string[]> { return (await this.pool.query("SELECT version FROM factory.current ORDER BY at DESC")).rows.map((r) => r.version); }
  /** Grows with every event and every new run. */
  async last(run: string | null): Promise<number> { return Number((await this.pool.query("SELECT coalesce(max(seq), 0) + (SELECT count(*) FROM factory.runs WHERE $1::text IS NULL) AS n FROM factory.events WHERE $1::text IS NULL OR run = $1", [run])).rows[0].n); }
  async engineRuns(): Promise<boolean> { return (await this.pool.query("SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND objid = 727273 AND granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())")).rowCount! > 0; }
  async waitsFor(run: string, topic: string): Promise<boolean> { return !(await this.pool.query("SELECT 1 FROM factory.events WHERE run = $1 AND type IN ('decision.made', 'withdrawn') AND data->>'topic' = $2 LIMIT 1", [run, topic])).rowCount; }
  async createRun(r: Run) { await this.pool.query("INSERT INTO factory.runs (id, definition, pipeline, product, feature) VALUES ($1,$2,$3,$4,$5)", [r.id, r.definition, r.pipeline, r.product, r.feature]); }
  async run(id: string): Promise<Run | null> { return (await this.pool.query("SELECT * FROM factory.runs WHERE id = $1", [id])).rows[0] ?? null; }
  async runs(): Promise<Run[]> { return (await this.pool.query("SELECT * FROM factory.runs ORDER BY created_at, id")).rows; }
  async unstarted(): Promise<string[]> { return (await this.pool.query("SELECT id FROM factory.runs r WHERE NOT EXISTS (SELECT 1 FROM factory.events e WHERE e.run = r.id AND e.key = 'run:started') ORDER BY created_at")).rows.map((r) => r.id); }

  /** Writes down that a person wants this run to stop. The engine does the rest. Twice changes nothing. False when the run has ended already. */
  async askStop(run: string, by: string): Promise<boolean> {
    await this.pool.query("INSERT INTO factory.events (run, key, type, data) SELECT $1, 'run:stop', 'stop.asked', jsonb_build_object('by', $2::text, 'at', now()) WHERE NOT EXISTS (SELECT 1 FROM factory.events WHERE run = $1 AND key = 'run:ended') ON CONFLICT (run, key) DO NOTHING", [run, by]);
    return !(await this.event(run, "run:ended"));
  }
  async stopAsked(run: string): Promise<boolean> { return (await this.pool.query("SELECT 1 FROM factory.events WHERE run = $1 AND key = 'run:stop'", [run])).rowCount! > 0; }
  async stopping(): Promise<{ run: string; by: string }[]> { return (await this.pool.query("SELECT e.run, e.data->>'by' AS by FROM factory.events e WHERE e.type = 'stop.asked' AND NOT EXISTS (SELECT 1 FROM factory.events x WHERE x.run = e.run AND x.key = 'run:ended') ORDER BY e.seq")).rows; }
  /** Answers the open questions of a run that is being stopped, but not those about a live product that may not work. Each answer has a name of its own, so doing this again is harmless. */
  async answerStop(run: string, by: string) {
    await this.pool.query(`INSERT INTO factory.decisions (id, run, topic, workflow, body) SELECT 'stop ' || e.run || ' ' || (e.data->>'topic'), e.run, e.data->>'topic', e.data->>'workflow',
      jsonb_build_object('id', 'stop ' || e.run || ' ' || (e.data->>'topic'), 'decision', 'stop', 'artifact', e.data->>'artifact', 'by', $2::text, 'note', '') FROM factory.events e
      WHERE e.run = $1 AND e.type = 'waiting' AND e.data->>'why' <> ALL ($3) AND NOT EXISTS (SELECT 1 FROM factory.events x WHERE x.run = e.run AND x.type IN ('decision.made', 'withdrawn') AND x.data->>'topic' = e.data->>'topic') ON CONFLICT (id) DO NOTHING`, [run, by, STAYS_OPEN]);
  }

  /** Saves a trial with all its runs at once, so that it never starts with a part of them. The runs start in this order, and no factory folder is put in force. */
  async createTrial(t: Trial, runs: { row: TrialRow; version: string; d: Definition; feature: string }[]) {
    const db = await this.pool.connect();
    try {
      await db.query("BEGIN");
      await db.query("INSERT INTO factory.trials (id, body) VALUES ($1, $2)", [t.id, JSON.stringify(t)]);
      for (const [n, { row, version, d, feature }] of runs.entries()) {
        await db.query("INSERT INTO factory.definitions (version, body) VALUES ($1, $2) ON CONFLICT DO NOTHING", [version, JSON.stringify(d)]);
        await db.query("INSERT INTO factory.runs (id, definition, pipeline, product, feature, created_at) VALUES ($1,$2,$3,$4,$5, now() + $6 * interval '1 millisecond')", [row.run, version, TRIAL, t.product, feature, n]);
        await db.query("INSERT INTO factory.trial_runs (run, trial, task, arm, nr) VALUES ($1,$2,$3,$4,$5)", [row.run, row.trial, row.task, row.arm, row.nr]);
      }
      await db.query("COMMIT");
    } catch (e) { await db.query("ROLLBACK").catch(() => {}); throw e; } finally { db.release(); }
  }
  /** The newest first. */
  async trials(): Promise<Trial[]> { return (await this.pool.query("SELECT body, created_at FROM factory.trials ORDER BY created_at DESC, id")).rows.map((r) => ({ ...r.body, at: r.created_at })); }
  async trialRuns(): Promise<TrialRow[]> { return (await this.pool.query("SELECT t.* FROM factory.trial_runs t JOIN factory.runs r ON r.id = t.run ORDER BY r.created_at, t.run")).rows; }
  /** What the runs of a trial cost together, and whether one of them could not be measured by itself, or was stopped by a person. */
  async trialSoFar(id: string): Promise<{ usd: number; broken: boolean }> {
    const { rows } = await this.pool.query(`SELECT (SELECT coalesce(sum(greatest((SELECT ${LOGGED} FROM factory.events e WHERE e.run = r.run), (SELECT ${CALLED} FROM factory.calls c WHERE c.run = r.run))), 0) FROM factory.trial_runs r WHERE r.trial = $1) AS usd,
      count(*) FILTER (WHERE (e.type = 'trial.over' AND e.data->>'measured' = 'false' AND e.data->>'why' <> 'trial') OR (e.type = 'run.ended' AND e.data->>'result' = 'failed') OR e.type = 'stop.asked') > 0 AS broken
      FROM factory.trial_runs t JOIN factory.events e ON e.run = t.run WHERE t.trial = $1`, [id]);
    return { usd: Number(rows[0].usd), broken: rows[0].broken };
  }
  /** All places are taken, and work with the highest priority is in the queue of a product that could have one more. "mine" asks, and gives up its own place if so. */
  async realWorkWaits(queue: string, mine: string): Promise<boolean> {
    const l = await this.limits(), one = Math.min(l.max_product_sandboxes ?? l.max_sandboxes, l.max_sandboxes);
    return (await this.pool.query(`WITH w AS (SELECT workflow_uuid AS id, status, priority, queue_partition_key AS product FROM dbos.workflow_status WHERE queue_name = $1 AND status IN ('ENQUEUED', 'PENDING'))
      SELECT (SELECT count(*) FROM w WHERE status = 'PENDING' AND id <> $2) + 1 >= $3 AND EXISTS (SELECT 1 FROM w x WHERE x.status = 'ENQUEUED' AND x.priority = 0 AND (SELECT count(*) FROM w y WHERE y.status = 'PENDING' AND y.product = x.product AND y.id <> $2) < $4) AS yes`, [queue, mine, l.max_sandboxes, one])).rows[0].yes;
  }

  /** The key makes writing the same fact twice harmless, which is what lets a step run again after a crash. */
  async append(run: string, key: string, type: string, data: object) { await this.pool.query("INSERT INTO factory.events (run, key, type, data) VALUES ($1,$2,$3,$4) ON CONFLICT (run, key) DO NOTHING", [run, key, type, JSON.stringify(data)]); }
  async event(run: string, key: string): Promise<Body | null> { return (await this.pool.query("SELECT data FROM factory.events WHERE run = $1 AND key = $2", [run, key])).rows[0]?.data ?? null; }
  /** Seconds since a fact was written. */
  async age(run: string, key: string): Promise<number> { return Number((await this.pool.query("SELECT extract(epoch FROM now() - at) AS s FROM factory.events WHERE run = $1 AND key = $2", [run, key])).rows[0]?.s ?? 0); }
  /** How often something of the factory did not work here, since when (in seconds), and how many sandboxes were lost. */
  async faults(run: string, key: string): Promise<{ n: number; seconds: number; lost: number }> {
    const r = (await this.pool.query("SELECT count(*) AS n, coalesce(extract(epoch FROM now() - min(at)), 0) AS s, count(*) FILTER (WHERE data->>'lost' = 'true') AS lost FROM factory.events WHERE run = $1 AND starts_with(key, $2)", [run, key])).rows[0];
    return { n: Number(r.n), seconds: Number(r.s), lost: Number(r.lost) };
  }
  /** The rounds of checks whose failures a person accepted, named like the keys of the checks, without the name of the check. */
  async overrides(run: string): Promise<string[]> { return (await this.pool.query("SELECT data->>'topic' AS topic FROM factory.events WHERE run = $1 AND type = 'decision.made' AND data->>'decision' = 'override' ORDER BY seq", [run])).rows.map((r) => `${run}/${r.topic.replace(/\/blocked$/, "")}`); }
  async decisionIds(run: string): Promise<string[]> { return (await this.pool.query("SELECT id FROM factory.decisions WHERE run = $1", [run])).rows.map((r) => r.id); }
  async runsWithFailure(product: string, component: string | null, gate: string): Promise<string[]> {
    return (await this.pool.query("SELECT DISTINCT e.run FROM factory.events e JOIN factory.runs r ON r.id = e.run WHERE e.type = 'gate.failed' AND r.product = $1 AND e.data->>'component' IS NOT DISTINCT FROM $2 AND e.data->>'gate' = $3 AND NOT EXISTS (SELECT 1 FROM factory.trial_runs t WHERE t.run = e.run) ORDER BY 1", [product, component, gate])).rows.map((r) => r.run);
  }
  async events(run: string): Promise<Event[]> { return (await this.pool.query("SELECT * FROM factory.events WHERE run = $1 ORDER BY seq", [run])).rows.map((r) => ({ ...r, seq: Number(r.seq) })); }
  async spent(run: string): Promise<{ usd: number; allowances: number }> {
    const { rows } = await this.pool.query(`SELECT greatest(${LOGGED}, (SELECT ${CALLED} FROM factory.calls c WHERE c.run = $1)) AS usd, count(*) FILTER (WHERE e.type = 'decision.made' AND e.data->>'decision' = 'continue') AS more FROM factory.events e WHERE e.run = $1`, [run]);
    return { usd: Number(rows[0].usd), allowances: 1 + Number(rows[0].more) };
  }

  /** What the gateway counted for each run and in it, under its label, for each attempt. */
  async paid(run: string | null = null): Promise<Map<string, Paid>> {
    const { rows } = await this.pool.query(`SELECT c.run, coalesce(c.body->>'attempt', '') AS attempt, ${CALLED} AS usd FROM factory.calls c WHERE c.run <> '' AND ($1::text IS NULL OR c.run = $1) GROUP BY 1, 2`, [run]), all = new Map<string, Paid>();
    for (const r of rows) all.set(r.run, (all.get(r.run) ?? new Map<string, number>()).set(r.attempt, Number(r.usd)));
    return all;
  }
  async counted(run: string): Promise<Counted> { const [all, read] = await Promise.all([this.paid(run), this.callsRead()]); return { attempts: all.get(run) ?? new Map(), read }; }

  /** Only "up" calls this. Starting one run from a changed copy of a folder must not change the limits of all. */
  async setLimits(l: Definition["limits"]) {
    const { max_sandboxes, max_product_sandboxes, max_month_usd, max_product_month_usd } = { ...DEFAULT_LIMITS, ...l };
    await this.pool.query("INSERT INTO factory.limits (body) VALUES ($1) ON CONFLICT (one) DO UPDATE SET body = $1", [JSON.stringify({ max_sandboxes, max_product_sandboxes, max_month_usd, max_product_month_usd })]);
  }
  async limits(db: pg.Pool | pg.PoolClient = this.pool): Promise<Limits> { return (await db.query("SELECT body FROM factory.limits")).rows[0]?.body ?? DEFAULT_LIMITS; }
  /** This month's cost, and what is set aside for work that is going on. Work of a run that has ended holds nothing. While work of a run goes on, its calls do not count: they may belong to what is set aside. */
  private async money(product: string | null, db: pg.Pool | pg.PoolClient): Promise<{ spent: number; held: number; working: number }> {
    const { rows } = await db.query(`SELECT
      (SELECT coalesce(sum(greatest(l.usd, p.usd)), 0) FROM factory.runs r
        LEFT JOIN (SELECT e.run, ${LOGGED} AS usd FROM factory.events e WHERE e.type IN ('agent.finished', 'gate.result') AND e.at >= ${MONTH} GROUP BY e.run) l ON l.run = r.id
        LEFT JOIN (SELECT c.run, ${CALLED} AS usd FROM factory.calls c WHERE c.start >= ${MONTH}
          AND NOT EXISTS (SELECT 1 FROM factory.work w WHERE w.run = c.run AND NOT EXISTS (SELECT 1 FROM factory.events e WHERE e.run = w.run AND e.type = 'run.ended')) GROUP BY c.run) p ON p.run = r.id
        WHERE $1::text IS NULL OR r.product = $1) AS spent,
      coalesce(sum(w.usd), 0) AS held, count(*) AS working,${SORTS_MONEY}
      FROM factory.work w WHERE ($1::text IS NULL OR w.product = $1) AND NOT EXISTS (SELECT 1 FROM factory.events e WHERE e.run = w.run AND e.type = 'run.ended')`, [product]);
    return { spent: Number(rows[0].spent) + Number(rows[0].sorted), held: Number(rows[0].held) + Number(rows[0].sorting), working: Number(rows[0].working) };
  }
  /** This month's cost of each of these products, as their limits see it. */
  async spentBy(products: string[]): Promise<Record<string, number>> { return Object.fromEntries(await Promise.all(products.map(async (p) => [p, (await this.money(p, this.pool)).spent] as const))); }
  async usage(): Promise<Usage> { return { limits: await this.limits(), ...(await this.money(null, this.pool)) }; }
  /** Null when the money is there. */
  async noRoom(product: string, need: number, db: pg.Pool | pg.PoolClient = this.pool): Promise<NoRoom | null> {
    if (!need) return null;
    const l = await this.limits(db);
    let waits: NoRoom | null = null;
    for (const [limit, who, name] of [[l.max_month_usd, null, "max_month_usd"], [l.max_product_month_usd, product, "max_product_month_usd"]] as const) {
      if (limit === undefined || limit === null) continue;
      const m = await this.money(who, db), whose = who ? ` for ${who}` : "";
      if (m.spent + need > limit) return { ask: true, text: `The monthly limit${whose} is ${usd(limit)} and ${usd(m.spent)} of it is spent. The next step may cost up to ${usd(need)}, so it does not start. It goes on by itself on the first of the month, or when limits.${name} in factory.yaml is higher and "up" was used again.` };
      if (m.spent + m.held + need > limit) waits ??= { ask: false, text: `The monthly limit${whose} has no room until other work is finished` };
    }
    return waits;
  }
  /** Sets the most that this work can cost aside before it starts. Asking again for the same work changes nothing. */
  async reserve(key: string, run: string, product: string, need: number, engine: string): Promise<NoRoom | null> {
    const db = await this.pool.connect();
    try {
      await db.query("BEGIN"); await db.query("SELECT pg_advisory_xact_lock(727274)");
      const there = (await db.query("SELECT 1 FROM factory.work WHERE key = $1", [key])).rowCount, no = there ? null : await this.noRoom(product, need, db);
      if (!there && !no) await db.query("INSERT INTO factory.work (key, run, product, usd, engine) VALUES ($1,$2,$3,$4,$5)", [key, run, product, need, engine]);
      await db.query("COMMIT");
      return no;
    } catch (e) { await db.query("ROLLBACK").catch(() => {}); throw e; } finally { db.release(); }
  }
  /** Has this work begun? Then it may have a sandbox, also when it waits for a place again because the engine was killed. */
  async reserved(key: string): Promise<boolean> { return (await this.pool.query("SELECT 1 FROM factory.work WHERE key = $1", [key])).rowCount! > 0; }
  /** What is set aside for this work. */
  async heldFor(key: string): Promise<number> { return Number((await this.pool.query("SELECT usd FROM factory.work WHERE key = $1", [key])).rows[0]?.usd ?? 0); }
  async release(key: string) { await this.pool.query("DELETE FROM factory.work WHERE key = $1", [key]); }
  /** Work of an older engine is never finished, so it must not hold money. */
  async forget(engine: string) { await this.pool.query("DELETE FROM factory.work WHERE engine <> $1", [engine]); }

  async addDecision(run: string, topic: string, workflow: string, d: Decision) { await this.pool.query("INSERT INTO factory.decisions (id, run, topic, workflow, body) VALUES ($1,$2,$3,$4,$5)", [d.id, run, topic, workflow, JSON.stringify(d)]); }
  async undelivered(): Promise<{ id: string; topic: string; workflow: string; body: Decision }[]> { return (await this.pool.query("SELECT id, topic, workflow, body FROM factory.decisions WHERE NOT delivered ORDER BY at")).rows; }
  async delivered(id: string) { await this.pool.query("UPDATE factory.decisions SET delivered = true WHERE id = $1", [id]); }

  /** What a person should be told and was not yet: questions that are still open and that nobody else answers, and runs that ended by themselves or put something live in the last day. Older ends are not news any more. */
  async dueMessages(): Promise<Event[]> {
    const { rows } = await this.pool.query(`SELECT e.* FROM factory.events e LEFT JOIN factory.messages m ON m.run = e.run AND m.key = e.key
      WHERE m.sent_at IS NULL AND NOT EXISTS (SELECT 1 FROM factory.trial_runs t WHERE t.run = e.run) AND ((e.type = 'waiting' AND NOT EXISTS (SELECT 1 FROM factory.events x WHERE x.run = e.run AND (x.type = 'run.ended' OR (x.type = 'stop.asked' AND e.data->>'why' <> ALL ($1)) OR (x.type IN ('decision.made', 'withdrawn') AND x.data->>'topic' = e.data->>'topic'))))
        OR (((e.type = 'run.ended' AND e.data->>'result' IN ('finished', 'failed')) OR (e.type = 'release.ended' AND e.data->>'state' IN ('live', 'rolled_back'))) AND e.at > now() - interval '1 day')) ORDER BY e.seq`, [STAYS_OPEN]);
    return rows.map((r) => ({ ...r, seq: Number(r.seq) }));
  }
  /** Written before sending. "first" is false when an earlier try may have sent it already. */
  async beginMessage(run: string, key: string): Promise<{ since: Date; first: boolean }> {
    const made = await this.pool.query("INSERT INTO factory.messages (run, key) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING begun_at", [run, key]);
    return { first: made.rowCount === 1, since: (made.rowCount ? made : await this.pool.query("SELECT begun_at FROM factory.messages WHERE run = $1 AND key = $2", [run, key])).rows[0].begun_at };
  }
  async messageSent(run: string, key: string, ref: string) { await this.pool.query("UPDATE factory.messages SET sent_at = now(), ref = $3, error = NULL WHERE run = $1 AND key = $2", [run, key, ref]); }
  async messageFailed(run: string, key: string, error: string) { await this.pool.query("UPDATE factory.messages SET error = $3 WHERE run = $1 AND key = $2 AND sent_at IS NULL", [run, key, error]); }
  /** For "factory messages": the newest first. */
  async messages(): Promise<{ run: string; key: string; begun_at: Date; sent_at: Date | null; error: string | null }[]> { return (await this.pool.query("SELECT run, key, begun_at, sent_at, error FROM factory.messages ORDER BY begun_at DESC LIMIT 20")).rows; }

  /** The newest first. */
  async releases(product: string | null = null): Promise<Release[]> { return (await this.pool.query("SELECT * FROM factory.releases WHERE $1::text IS NULL OR product = $1 ORDER BY seq DESC", [product])).rows.map((r) => ({ ...r, seq: Number(r.seq) })); }
  /** Takes all places or none. Null means that they are taken now. Else it says which run has one of them, or "" if something else went live since "previous" was read. A run that has ended keeps no place, and nobody knows what it left behind. */
  async claimReleases(rows: NewRelease[]): Promise<string | null> {
    const db = await this.pool.connect();
    try {
      await db.query("BEGIN"); await db.query("SELECT pg_advisory_xact_lock(727275)");
      await db.query("UPDATE factory.releases r SET state = 'failed', reason = 'the run ended in the middle of it', ended_at = now() WHERE ended_at IS NULL AND EXISTS (SELECT 1 FROM factory.events e WHERE e.run = r.run AND e.type = 'run.ended')");
      for (const r of rows) {
        const other = (await db.query("SELECT run FROM factory.releases WHERE product = $1 AND component = $2 AND environment = $3 AND ended_at IS NULL AND id <> $4", [r.product, r.component, r.environment, r.id])).rows[0];
        if (other) { await db.query("COMMIT"); return other.run; }
        const mine = (await db.query("SELECT 1 FROM factory.releases WHERE id = $1", [r.id])).rowCount, live = (await db.query("SELECT commit FROM factory.releases WHERE product = $1 AND component = $2 AND environment = $3 AND state = 'live'", [r.product, r.component, r.environment])).rows[0]?.commit ?? null;
        if (!mine && live !== r.previous) { await db.query("COMMIT"); return ""; }
      }
      for (const r of rows) await db.query("INSERT INTO factory.releases (id, run, artifact, product, component, environment, url, commit, previous, state) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'deploying') ON CONFLICT (id) DO NOTHING", [r.id, r.run, r.artifact, r.product, r.component, r.environment, r.url, r.commit, r.previous]);
      await db.query("COMMIT"); return null;
    } catch (e) { await db.query("ROLLBACK").catch(() => {}); throw e; } finally { db.release(); }
  }
  /** What was never put live. */
  async dropRelease(r: NewRelease, reason: string) { await this.pool.query("INSERT INTO factory.releases (id, run, artifact, product, component, environment, url, commit, previous, state, reason, ended_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'dropped',$10,now()) ON CONFLICT (id) DO NOTHING", [r.id, r.run, r.artifact, r.product, r.component, r.environment, r.url, r.commit, r.previous, reason]); }
  /** Changes only what is still open, so doing it twice is harmless. */
  async markReleases(ids: string[], state: ReleaseState, reason: string) {
    const open = ["deploying", "held", "rolling_back"].includes(state), db = await this.pool.connect();
    try {
      await db.query("BEGIN"); await db.query("SELECT pg_advisory_xact_lock(727275)");
      if (state === "live") await db.query("UPDATE factory.releases o SET state = 'replaced' FROM factory.releases n WHERE n.id = ANY($1) AND n.ended_at IS NULL AND o.state = 'live' AND (o.product, o.component, o.environment) = (n.product, n.component, n.environment)", [ids]);
      await db.query(`UPDATE factory.releases SET state = $2, reason = $3, ended_at = ${open ? "NULL" : "now()"} WHERE id = ANY($1) AND ended_at IS NULL`, [ids, state, reason]);
      await db.query("COMMIT");
    } catch (e) { await db.query("ROLLBACK").catch(() => {}); throw e; } finally { db.release(); }
  }

  /** The approvals that wait now, the oldest first. */
  async openApprovals(): Promise<Which[]> {
    return (await this.pool.query(`SELECT e.run, e.data->>'topic' AS topic, e.data->>'artifact' AS artifact FROM factory.events e WHERE e.type = 'waiting' AND e.data->>'why' = 'approval'
      AND NOT EXISTS (SELECT 1 FROM factory.events x WHERE x.run = e.run AND (x.type IN ('run.ended', 'stop.asked') OR (x.type IN ('decision.made', 'withdrawn') AND x.data->>'topic' = e.data->>'topic'))) ORDER BY e.seq`)).rows;
  }
  async preview(w: Which): Promise<Preview | null> { return (await this.pool.query("SELECT * FROM factory.previews WHERE run = $1 AND topic = $2 AND artifact = $3", [w.run, w.topic, w.artifact])).rows[0] ?? null; }
  /** Those that are open, still have a sandbox, or belong to a question that waits. */
  async previews(waiting: Which[]): Promise<Preview[]> { return (await this.pool.query("SELECT * FROM factory.previews WHERE state IN ('starting', 'ready') OR sandbox IS NOT NULL OR topic = ANY($1) ORDER BY started_at, name", [waiting.map((w) => w.topic)])).rows; }
  /** Begins a preview, or an old one anew under another name. */
  async savePreview(p: Omit<Preview, "address" | "asked" | "visited_at">) {
    await this.pool.query(`INSERT INTO factory.previews (run, topic, artifact, name, url, sandbox, state, reason, started_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      ON CONFLICT (run, topic, artifact) DO UPDATE SET name = $4, url = $5, sandbox = $6, state = $7, reason = $8, started_at = $9, address = NULL, asked = false, visited_at = NULL`, [p.run, p.topic, p.artifact, p.name, p.url, p.sandbox, p.state, p.reason, p.started_at]);
  }
  async previewAddress(name: string, address: string) { await this.pool.query("UPDATE factory.previews SET address = $2 WHERE name = $1 AND state = 'starting'", [name, address]); }
  /** False when it was closed in the meantime. */
  async previewReady(name: string): Promise<boolean> { return (await this.pool.query("UPDATE factory.previews SET state = 'ready' WHERE name = $1 AND state = 'starting'", [name])).rowCount === 1; }
  async previewVisited(name: string, at: Date) { await this.pool.query("UPDATE factory.previews SET visited_at = greatest(visited_at, $2) WHERE name = $1", [name, at]); }
  async endPreview(name: string, state: "failed" | "closed", reason: string) { await this.pool.query("UPDATE factory.previews SET state = $2, reason = $3 WHERE name = $1 AND state IN ('starting', 'ready')", [name, state, reason]); }
  async previewGone(name: string) { await this.pool.query("UPDATE factory.previews SET sandbox = NULL WHERE name = $1 AND state IN ('failed', 'closed')", [name]); }
  /** The page only asks. The engine opens it. */
  async askPreview(w: Which) { await this.pool.query("UPDATE factory.previews SET asked = true WHERE run = $1 AND topic = $2 AND artifact = $3 AND state IN ('failed', 'closed')", [w.run, w.topic, w.artifact]); }

  /** A copy of what the gateway counted, so that the page can show it without a key of the gateway. */
  async saveCosts(costs: { key: string; day: string; model: string; run: string }[]) {
    const db = await this.pool.connect();
    try {
      await db.query("BEGIN");
      for (const c of costs) await db.query("INSERT INTO factory.costs (key, day, model, run, body) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (key, day, model) DO UPDATE SET run = $4, body = $5", [c.key, c.day, c.model, c.run, JSON.stringify(c)]);
      await db.query("INSERT INTO factory.costs_read (at) VALUES (now()) ON CONFLICT (one) DO UPDATE SET at = now()");
      await db.query("COMMIT");
    } catch (e) { await db.query("ROLLBACK").catch(() => {}); throw e; } finally { db.release(); }
  }
  async costs(): Promise<Body[]> { return (await this.pool.query("SELECT body FROM factory.costs ORDER BY day, key")).rows.map((r) => r.body); }
  async costsRead(): Promise<Date | null> { return (await this.pool.query("SELECT at FROM factory.costs_read")).rows[0]?.at ?? null; }

  /** One row for each call of a model. Reading the same call again changes nothing, and a line that LiteLLM corrected replaces the old one. */
  async saveCalls(calls: { id: string; run: string; start: string }[]) {
    if (!calls.length) return;
    await this.pool.query(`INSERT INTO factory.calls (id, run, start, body) SELECT x->>'id', x->>'run', (x->>'start')::timestamptz, x FROM jsonb_array_elements($1::jsonb) x
      ON CONFLICT (id) DO UPDATE SET run = excluded.run, start = excluded.start, body = excluded.body WHERE factory.calls.body IS DISTINCT FROM excluded.body`, [JSON.stringify([...new Map(calls.map((c) => [c.id, c])).values()])]);
  }
  /** Until when every call was read. "at" is when that reading began, because calls go on while it reads. */
  async setCallsRead(at: Date) { await this.pool.query("UPDATE factory.costs_read SET calls_at = $1", [at]); }
  async callsRead(): Promise<Date | null> { return (await this.pool.query("SELECT calls_at FROM factory.costs_read")).rows[0]?.calls_at ?? null; }
  /** The calls of one month (UTC), and all calls of these runs, also from other months. */
  async calls(month: string | null, runs: string[]): Promise<Body[]> {
    return (await this.pool.query(`SELECT body FROM factory.calls WHERE run = ANY($2) OR ($1::text IS NOT NULL AND start >= ($1 || '-01')::timestamp AT TIME ZONE 'UTC' AND start < (($1 || '-01')::timestamp + interval '1 month') AT TIME ZONE 'UTC') ORDER BY start, id`, [month, runs])).rows.map((r) => r.body);
  }

  async merges(): Promise<Merge[]> {
    return (await this.pool.query(`SELECT e.run, e.key, e.data->'result'->>'merged_as' AS commit, coalesce(e.data->'result'->>'url', '') AS url, d.body->'products'->r.product->'components'->(e.data->>'component') AS component
      FROM factory.events e JOIN factory.runs r ON r.id = e.run JOIN factory.definitions d ON d.version = r.definition WHERE e.type = 'effect.applied' AND e.data->>'effect' = 'merge' AND e.data->'result'->>'merged_as' IS NOT NULL ORDER BY e.seq`)).rows.filter((m) => m.component);
  }
  /** One look at one repository. A merge that could not be found there loses its row, because nobody knows any more. */
  async saveUndone(repository: string, all: (Undone & { known: boolean })[]) {
    const db = await this.pool.connect();
    try {
      await db.query("BEGIN");
      for (const u of all) if (u.known) await db.query("INSERT INTO factory.undone (run, key, commit, at) VALUES ($1,$2,$3,$4) ON CONFLICT (run, key) DO UPDATE SET commit = $3, at = $4", [u.run, u.key, u.commit, u.at]); else await db.query("DELETE FROM factory.undone WHERE run = $1 AND key = $2", [u.run, u.key]);
      await db.query("INSERT INTO factory.undone_read (repository, at) VALUES ($1, now()) ON CONFLICT (repository) DO UPDATE SET at = now()", [repository]);
      await db.query("COMMIT");
    } catch (e) { await db.query("ROLLBACK").catch(() => {}); throw e; } finally { db.release(); }
  }
  async undone(): Promise<Undone[]> { return (await this.pool.query("SELECT run, key, commit, at FROM factory.undone")).rows; }
  /** The oldest of the last looks: everything is at least as new as this. */
  async undoneRead(): Promise<Date | null> { return (await this.pool.query("SELECT min(at) AS at FROM factory.undone_read")).rows[0]?.at ?? null; }

  async proposeLesson(id: string, product: string, component: string | null, text: string, evidence: object) { await this.pool.query("INSERT INTO factory.lessons (id, product, component, text, evidence) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING", [id, product, component, text, JSON.stringify(evidence)]); }
  async lessons(status: string): Promise<{ id: string; product: string; component: string | null; text: string; evidence: Body }[]> { return (await this.pool.query("SELECT * FROM factory.lessons WHERE status = $1 ORDER BY at", [status])).rows; }
  async decideLesson(id: string, status: "accepted" | "rejected", by: string): Promise<boolean> { return (await this.pool.query("UPDATE factory.lessons SET status = $2, decided_by = $3 WHERE id = $1 AND status = 'proposed'", [id, status, by])).rowCount === 1; }
}
