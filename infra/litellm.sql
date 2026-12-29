-- LiteLLM's own user and database in the factory's Postgres. Runs at every "up", as the factory's user, and can be repeated.
-- LiteLLM can open only its own database, not the runs of the factory and not the vault.
\set ON_ERROR_STOP on
\getenv password LITELLM_DB_PASSWORD
SELECT 'CREATE ROLE litellm' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'litellm') \gexec
ALTER ROLE litellm WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'password';
SELECT 'CREATE DATABASE litellm' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'litellm') \gexec
ALTER DATABASE litellm OWNER TO litellm;
-- Postgres lets every user open every database unless it is told otherwise.
SELECT format('REVOKE CONNECT, TEMPORARY ON DATABASE %I FROM PUBLIC', datname) FROM pg_database WHERE NOT datistemplate \gexec
\connect litellm
-- Tables that an earlier version made as the factory's user.
SELECT format('ALTER SCHEMA %I OWNER TO litellm', nspname) FROM pg_namespace WHERE nspname = 'public' AND nspowner <> 'litellm'::regrole \gexec
SELECT format('ALTER %s %s OWNER TO litellm', CASE c.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END, c.oid::regclass)
  FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'S') AND c.relowner <> 'litellm'::regrole
  AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.objid = c.oid AND d.classid = 'pg_class'::regclass AND d.deptype IN ('a', 'i', 'e') AND d.refclassid = 'pg_class'::regclass) \gexec
SELECT format('ALTER TYPE %s OWNER TO litellm', t.oid::regtype) FROM pg_type t WHERE t.typnamespace = 'public'::regnamespace AND t.typtype IN ('e', 'd') AND t.typowner <> 'litellm'::regrole \gexec
SELECT format('ALTER ROUTINE %s OWNER TO litellm', p.oid::regprocedure) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proowner <> 'litellm'::regrole
  AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e') \gexec
