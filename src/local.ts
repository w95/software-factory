import { execFileSync } from "node:child_process";
import { lookup } from "node:dns/promises";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Definition } from "./engine/types.ts";
import { blank } from "./faults/clean.ts";
import { FactoryError } from "./quality/util.mjs";
import { GitHub, readApp } from "./git-host/github.ts";
import { Repos } from "./runner/git.ts";
import { inUse, otherSource, PRICED } from "./runner/gateway.ts";
import { approvedTools, ownKeys, readApproved, writeLiteLLM } from "./runner/litellm.ts";
import { HARNESS } from "./runner/harness.ts";
import type { Home } from "./runner/home.ts";
import { slackOf } from "./messages/slack.ts";
import { SCANNERS } from "./runner/scan.ts";
import { fillVault, keepVaultKind, OpenBao, openVault, vaultEnv, vaultKind } from "./runner/vault.ts";

const STACK = process.env.FACTORY_STACK ?? "factory";
const GATEWAY = `${STACK}-litellm`;
export const infra = path.join(import.meta.dirname, "../infra");
export const docker = (args: string[], o: { quiet?: boolean; /** The error also holds what Docker said. It is shown only at the end, and only then. */ keep?: boolean; env?: Record<string, string>; input?: string } = {}): string => {
  try { return execFileSync("docker", args, { encoding: "utf8", env: { ...process.env, ...o.env }, input: o.input, maxBuffer: 64 * 1024 * 1024, stdio: [o.input === undefined ? "ignore" : "pipe", "pipe", o.keep ? "pipe" : o.quiet ? "ignore" : "inherit"] }).trim(); }
  catch (e: any) { if (o.keep && e.stderr) { process.stderr.write(e.stderr); throw Object.assign(new FactoryError(`docker ${args[0]} failed`), { stderr: e.stderr }); } throw new FactoryError(e.code === "ENOENT" ? "Docker is not installed" : `docker ${args[0]} failed. Is Docker running?`); }
};
export const has = (args: string[]) => { try { docker(args, { quiet: true }); return true; } catch { return false; } };
export const DATABASE = `postgres://factory:factory@127.0.0.1:${process.env.FACTORY_DB_PORT ?? 55433}/factory`;

/** Writes the gateway's settings and tries the keys. Free, and finds a wrong key or model now and not in the middle of a run. */
export async function checkKeys(home: Home, d: Definition, say: (line: string) => void, root?: string): Promise<string[]> {
  const old = home.at("secrets.env"), file = home.opened ? "the vault" : old;
  if (!home.opened && !existsSync(old)) throw new FactoryError(`Put your keys in ${old} first. secrets.example.env shows the names`);
  if (existsSync(old)) chmodSync(old, 0o600);
  home.prepare();
  const anthropicUrl = process.env.FACTORY_ANTHROPIC_URL, approved = root ? readApproved(root) : {};
  const { missing, source, names } = writeLiteLLM(home, d.tools, approved, { anthropicUrl, monthUsd: d.limits.max_month_usd, off: Object.keys(d.tools).filter((x) => !inUse(d, d.tools[x]!)) });
  for (const [name, t] of Object.entries(d.tools)) if (inUse(d, t)) { const open = t.read.filter((x) => !approvedTools(t, approved[name]).includes(x)); if (open.length) say(`Nobody has approved these tools of ${name} yet, so agents cannot use them: ${open.join(", ")}. Look at them with "factory tools"`); }
  if (missing.includes(source.secret)) throw new FactoryError(`ANTHROPIC_API_KEY or OPENROUTER_API_KEY needs a value in ${file}`);
  const key = home.secrets()[source.secret]!, open = source.name === "OpenRouter", models = [...new Set(Object.values(d.roles).map((r) => r.model))], router = otherSource(home.secrets(), process.env.FACTORY_ANTHROPIC_URL);
  const get = (url: string) => fetch(url, { headers: open ? { authorization: `Bearer ${key}` } : { "x-api-key": key, "anthropic-version": "2023-06-01" }, signal: AbortSignal.timeout(20_000) }).catch((e) => { throw new FactoryError(`${new URL(url).host} does not answer: ${e.cause?.message ?? e.message}`); });
  const foreign = models.find((m) => m.includes("/"));
  if (foreign && !router) throw new FactoryError(`${foreign} is reached through OpenRouter, so OPENROUTER_API_KEY needs a value in ${file}. Or choose another model for that role`);
  if (open || (foreign && !process.env.FACTORY_ANTHROPIC_URL)) {
    const r = await fetch("https://openrouter.ai/api/v1/key", { headers: { authorization: `Bearer ${home.secrets().OPENROUTER_API_KEY}` }, signal: AbortSignal.timeout(20_000) }).catch((e) => { throw new FactoryError(`openrouter.ai does not answer: ${e.cause?.message ?? e.message}`); });
    if (!r.ok) throw new FactoryError(`OpenRouter does not accept OPENROUTER_API_KEY in ${file} (${r.status})`);
    const left = (await r.json() as any).data?.limit_remaining;
    if (typeof left === "number" && left <= 0) throw new FactoryError("Your OpenRouter key has no credit left");
  }
  const known = open || (foreign && !process.env.FACTORY_ANTHROPIC_URL) ? new Set<string>(((await (await get("https://openrouter.ai/api/v1/models")).json()) as any).data.map((m: any) => m.id)) : null;
  for (const model of models) {
    if (!PRICED.includes(model)) throw new FactoryError(`infra/prices.json has no price for ${model}, so its budget could not be enforced. Known: ${PRICED.join(", ")}`);
    if (process.env.FACTORY_ANTHROPIC_URL) continue;
    // OpenRouter lists claude-sonnet-5-6 as anthropic/claude-sonnet-5.6 and accepts both names.
    if (known && (open || model.includes("/"))) { if (!known.has(model.includes("/") ? model : `anthropic/${model.replace(/-(\d+)-(\d+)$/, "-$1.$2")}`)) throw new FactoryError(`OpenRouter does not offer ${model}`); continue; }
    const r = await get(`https://api.anthropic.com/v1/models/${model}`);
    if (r.status === 401) throw new FactoryError(`Anthropic does not accept ANTHROPIC_API_KEY in ${file}`);
    if (!r.ok) throw new FactoryError(`Your Anthropic key cannot use ${model} (${r.status})`);
  }
  if (open) say("Model calls go through OpenRouter.");
  // Only said, because a messaging service that is away is no reason to stop here.
  try { const slack = slackOf(home.secrets()); if (slack) { await slack.check(); say("Messages go to Slack."); } } catch (e) { say(`No messages: ${(e as Error).message}`); }
  for (const name of missing) say(`${name} has no value in ${home.opened ? "the vault" : "secrets.env"}, so its tools are not available.`);
  return names;
}

/**
 * How Docker builds images/ID.Dockerfile. The product's files are what it sees, and "COPY --from=factory NAME" takes a file from images/ itself.
 * That folder is only given to a file that asks for it, because it needs BuildKit, and the others should build as they always did.
 */
export const imageBuild = (file: string, image: string, files: string) =>
  ["build", "-t", image, "-f", file, ...(/\bfrom=factory(?=[\s,]|$)/im.test(readFileSync(file, "utf8")) ? ["--build-context", `factory=${path.dirname(path.resolve(file))}`] : []), files];

/** Why an image could not be built, in one line without secrets. It is saved and shown, so Docker's whole output only goes to this terminal. */
function whyNot(home: Home, e: unknown): string {
  const said = String((e as { stderr?: string }).stderr ?? "").split("\n").filter((l) => /^(ERROR|error):? /.test(l)).at(-1) ?? (e as Error).message;
  return blank(home.blank(said)).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").trim().slice(0, 400);
}

/**
 * Makes the sandbox images of components that have an images/ID.Dockerfile. It gets the component's own files, such as its list of packages.
 * A product that nobody has mapped yet is not in use, so its failure stops nothing: the answer says for which products there is no image, and why.
 * The next "up" tries those again.
 */
export async function buildImages(home: Home, root: string, d: Definition, say: (line: string) => void): Promise<Record<string, string>> {
  const missing: Record<string, string> = {};
  const host = new GitHub(home, d.github), repos = new Repos(home, root, d.github, async (r) => (readApp(home) ? host.login(r, "read") : null));
  for (const p of Object.values(d.products)) for (const [id, c] of Object.entries(p.components)) {
    const file = path.join(root, "images", `${id}.Dockerfile`);
    if (!c.image || !existsSync(file) || has(["image", "inspect", c.image])) continue;
    say(`Building the sandbox image for ${id}. This takes a few minutes the first time.`);
    const dir = mkdtempSync(path.join(tmpdir(), "factory-image-"));
    try { writeFileSync(path.join(dir, "files.tgz"), await repos.files(c, await repos.head(c))); execFileSync("tar", ["-xzf", "files.tgz"], { cwd: dir }); rmSync(path.join(dir, "files.tgz")); docker(imageBuild(file, c.image, dir), { keep: !!p.survey }); }
    catch (e) { if (!p.survey) throw e; missing[p.id] = `${c.image}: ${whyNot(home, e)}`; say(`Warning: there is no sandbox image for ${p.id}, so it cannot be mapped yet. Everything else goes on. ${missing[p.id]}`); }
    finally { rmSync(dir, { recursive: true, force: true }); }
  }
  return missing;
}
/** The images of products for another machine's store. One that is not here is left out only for a product that nobody has mapped yet. */
export const productImages = (d: Definition, here = (image: string) => has(["image", "inspect", image])): string[] =>
  [...new Set(Object.values(d.products).flatMap((p) => Object.values(p.components).flatMap((c) => (c.image && (!p.survey || here(c.image)) ? [c.image] : []))))];

/** The scanners are only needed by a factory that has the check. */
export const needsScanners = (d: Definition) => Object.values(d.stages).some((s) => s.gates.some((g) => g.check === "security-scan"));
export function buildScanners(d: Definition, say: (line: string) => void) {
  if (!needsScanners(d) || has(["image", "inspect", SCANNERS])) return;
  say("Building the image with the security scanners. This takes a few minutes the first time.");
  docker(["build", "-t", SCANNERS, path.join(infra, "scanners")]);
}

const compose = ["compose", "-f", path.join(infra, "compose.yaml")];
/** A database made by an earlier version does not have every part yet. */
const addDatabase = (name: string) => { if (!docker(["exec", `${STACK}-postgres`, "psql", "-U", "factory", "-tAc", `SELECT 1 FROM pg_database WHERE datname = '${name}'`])) docker(["exec", `${STACK}-postgres`, "createdb", "-U", "factory", name]); };
/** Starts the vault, copies new keys into it, and reads them. */
export async function vaultUp(home: Home, say: (line: string) => void) {
  const env = { FACTORY_HOME: home.dir, ...vaultEnv(home, "postgres://factory:factory@postgres:5432/vault") };
  docker([...compose, "up", "-d", "--wait", "postgres"], { env }); addDatabase("vault");
  docker([...compose, "up", "-d", "--no-deps", "openbao"], { env });
  const vault = new OpenBao(home, "admin");
  for (let n = 0; !(await vault.ready()); n++) { if (n > 60) throw new FactoryError(`The vault does not start. If vault.key in ${home.dir} was lost or replaced, put the old one back:\n${docker(["logs", "--tail", "5", `${STACK}-openbao`])}`); await new Promise((r) => setTimeout(r, 500)); }
  await vault.keepPolicy(say); await fillVault(home, vault, say);
  await openVault(home);
}

/** Starts the database, the gateway and the sandbox service on this machine. Safe to run again. Says which unmapped products have no image. */
export async function up(home: Home, d: Definition, say: (line: string) => void, root?: string) {
  mkdirSync(home.dir, { recursive: true, mode: 0o700 }); keepVaultKind(home);
  if (vaultKind(home) === "openbao") await vaultUp(home, say);
  const names = await checkKeys(home, d, say, root);
  for (const [name, h] of Object.entries(HARNESS)) if (!has(["image", "inspect", h.image])) { say(`Building the sandbox image for ${name}. This takes a few minutes the first time.`); docker(["build", "-t", h.image, path.join(infra, name)]); }
  buildScanners(d, say);
  const missing = root ? await buildImages(home, root, d, say) : {};
  // OpenSandbox would fetch these when it opens the first sandbox, which can take longer than it waits.
  for (const image of readFileSync(path.join(infra, "compose.yaml"), "utf8").matchAll(/opensandbox\/(?:execd|egress):[\w.-]+/g)) if (!has(["image", "inspect", image[0]])) { say(`Downloading ${image[0]}.`); docker(["pull", "-q", image[0]]); }
  const env = { FACTORY_HOME: home.dir, ...ownKeys(home) };
  docker([...compose, "up", "-d", "--wait", "--remove-orphans", "postgres", "sandboxes"], { env });
  docker(["exec", "-i", "-e", "LITELLM_DB_PASSWORD", `${STACK}-postgres`, "psql", "-qU", "factory"], { env, input: readFileSync(path.join(infra, "litellm.sql"), "utf8") });
  say("Starting LiteLLM. This takes about a minute.");
  // Keys from the vault pass through a file that exists only for this moment, and only the ones the gateway needs.
  const passing = home.opened ? mkdtempSync(path.join(tmpdir(), "factory-keys-")) : null, keys = passing && path.join(passing, "keys.env");
  try {
    if (keys) writeFileSync(keys, names.map((n) => `${n}="${home.secrets()[n]!.replace(/[\\"$]/g, "\\$&")}"`).join("\n"), { mode: 0o600 });
    docker([...compose, "up", "-d", "--force-recreate", "--no-deps", "litellm"], { env: { ...env, ...(keys ? { FACTORY_KEYS: keys } : {}) } });
  } finally { if (passing) rmSync(passing, { recursive: true, force: true }); }
  const sandboxes = `http://127.0.0.1:${process.env.FACTORY_SANDBOX_PORT ?? 8090}/health`;
  for (let n = 0; !(await fetch(sandboxes).then((r) => r.ok, () => false)); n++) { if (n > 60) throw new FactoryError(`The sandbox service does not answer at ${sandboxes}`); await new Promise((r) => setTimeout(r, 500)); }
  // A gateway that cannot read its settings stops at once, so look before saying it works.
  let running = false;
  for (let n = 0; n < 240 && !running; n++) { await new Promise((r) => setTimeout(r, 1000)); running = await fetch(`http://127.0.0.1:${process.env.FACTORY_GATEWAY_PORT ?? 4010}/health/readiness`, { signal: AbortSignal.timeout(3000) }).then((r) => r.ok, () => false); if (docker(["inspect", GATEWAY, "-f", "{{.RestartCount}}"], { quiet: true }) !== "0") break; }
  if (!running) throw new FactoryError(`The gateway does not start:\n${docker(["logs", "--tail", "5", GATEWAY])}`);
  docker(["network", "connect", "bridge", GATEWAY]);
  say("The database, the gateway and the sandbox service are running.");
  return missing;
}
export const down = (home: Home) => docker(["compose", "-f", path.join(infra, "compose.yaml"), "down"], { env: { FACTORY_HOME: home.dir } });

/** The gateway's address on the network where sandboxes are. It can change when Docker restarts. */
export async function gatewayHost(): Promise<string> {
  // Sandboxes may reach an address, not a name, so a name is looked up here.
  if (process.env.FACTORY_GATEWAY_HOST) return (await lookup(process.env.FACTORY_GATEWAY_HOST, 4)).address;
  const ip = docker(["inspect", GATEWAY, "-f", "{{with .NetworkSettings.Networks.bridge}}{{.IPAddress}}{{end}}"], { quiet: true });
  if (!ip) throw new Error('the gateway is not running. Use "factory up"');
  return ip;
}
