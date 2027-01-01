/** Under this name the work stands in the gateway. It is no run, so its cost counts as "outside of runs". */
export const WORK = "requests";
/** The tables of src/requests/. The engine's store makes them together with its own. */
export const REQUEST_TABLES = `
CREATE TABLE IF NOT EXISTS factory.requests (id text NOT NULL, product text NOT NULL, source text NOT NULL, url text NOT NULL, title text NOT NULL, text text NOT NULL, state text NOT NULL, comments int NOT NULL,
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, hash text NOT NULL, sorted_hash text, tries int NOT NULL DEFAULT 0, tried_at timestamptz,
  kind text, wording text, same_as text, suggestion text, why text, apart jsonb NOT NULL DEFAULT '[]', hidden_at timestamptz, PRIMARY KEY (product, id));
CREATE TABLE IF NOT EXISTS factory.requests_read (product text NOT NULL, source text NOT NULL, read_at timestamptz, trouble text, PRIMARY KEY (product, source));
CREATE TABLE IF NOT EXISTS factory.sorts (id text PRIMARY KEY, product text NOT NULL, ids jsonb NOT NULL, begun_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz, cost_usd numeric NOT NULL, error text);
-- "compared": the wording that was held against all others, "built": the run that probably did it already. "pass" and "runs" are only there when a row is no batch, but a look at the finished wordings.
ALTER TABLE factory.requests ADD COLUMN IF NOT EXISTS compared text, ADD COLUMN IF NOT EXISTS built text;
ALTER TABLE factory.sorts ADD COLUMN IF NOT EXISTS pass text, ADD COLUMN IF NOT EXISTS runs jsonb;
CREATE INDEX IF NOT EXISTS sorts_begun ON factory.sorts (begun_at);`;
/**
 * What sorting cost this month, and what is set aside for a batch that is going on: until it ends, "cost_usd" is the most it may cost.
 * $1 is the product, or null for all of them.
 */
export const SORTS_MONEY = `
  (SELECT coalesce(sum(s.cost_usd), 0) FROM factory.sorts s WHERE s.ended_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AND ($1::text IS NULL OR s.product = $1)) AS sorted,
  (SELECT coalesce(sum(s.cost_usd), 0) FROM factory.sorts s WHERE s.ended_at IS NULL AND ($1::text IS NULL OR s.product = $1)) AS sorting`;
