/** Joined to the tables in src/engine/store.ts. Only additions, so an older factory still works with the same database. */
export const FAULT_TABLES = `
CREATE TABLE IF NOT EXISTS factory.faults (id text PRIMARY KEY, product text NOT NULL, source text NOT NULL, number text NOT NULL, state text NOT NULL, body jsonb NOT NULL,
  events bigint NOT NULL DEFAULT 1, users bigint NOT NULL DEFAULT 0, first_seen timestamptz NOT NULL, last_seen timestamptz NOT NULL, run text REFERENCES factory.runs, tries int NOT NULL DEFAULT 0, fixes jsonb, fixed_at timestamptz, back_at timestamptz,
  at timestamptz NOT NULL DEFAULT now(), news text, news_n int NOT NULL DEFAULT 0, begun_at timestamptz, sent_at timestamptz, ref text, error text, UNIQUE (product, source, number));
CREATE TABLE IF NOT EXISTS factory.faults_read (product text NOT NULL, source text NOT NULL, since timestamptz NOT NULL DEFAULT now(), read_at timestamptz, trouble text, PRIMARY KEY (product, source));`;
