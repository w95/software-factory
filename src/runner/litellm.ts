import { createHash, createHmac } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { stringify } from "yaml";
import { sharedLoginOff } from "../public.ts";
import { AgentError, AskPerson } from "../engine/types.ts";
import type { Reach, Role, ToolServer } from "../engine/types.ts";
import { connect, McpError } from "./mcp.ts";
import { FINAL, ToolRefused, modelSource, otherSource, PORT, PRICED, PRICES, type Answer, type Ask, type Call, type Cost, type For, type ModelGateway, type Pass, type Way } from "./gateway.ts";
import type { Home } from "./home.ts";

/** The text and the parameters of each tool, as a person approved them. Kept in the factory folder, so a change is seen in git. */
export type Approved = Record<string, Record<string, { description: string; input_schema: object }>>;
export const LOCK = "tools.lock.json";
export const readApproved = (root: string): Approved => (existsSync(path.join(root, LOCK)) ? JSON.parse(readFileSync(path.join(root, LOCK), "utf8")) : {});

const TEAM = "factory";
/** The only addresses an agent's key opens. Everything else in the gateway is refused. */
const MODEL_ROUTES = ["/v1/messages", "/v1/messages/count_tokens"], TOOL_ROUTES = ["/mcp", "/mcp/"];
const each = (perMillion: string) => Number((Number(perMillion) / 1e6).toPrecision(12));
interface Rates { input: string; output: string; cacheRead: string; cacheWrite: string; cacheWriteDetails?: { "1h"?: string }; }
const RATES: Record<string, Rates> = Object.fromEntries(Object.values(PRICES as Record<string, { models: Record<string, { rates: Rates }> }>).flatMap((p) => Object.entries(p.models).map(([name, m]) => [name, m.rates])));

/** Our own part inside LiteLLM: it keeps the price that the provider really charged. */
const CHARGED = path.join(import.meta.dirname, "../../infra/charged.py");
/** Another one: it refuses calls of tools that read outside of what the key allows. */
const READING = path.join(import.meta.dirname, "../../infra/reading.py");
/** A server's name inside LiteLLM. */
const inside = (server: string) => server.replaceAll("-", "_");

/** LiteLLM's settings, written by "factory up". They name secrets; LiteLLM fills them in from its own environment. */
export function writeLiteLLM(home: Home, tools: Record<string, ToolServer>, approved: Approved, options: { anthropicUrl?: string; monthUsd?: number | null; /** Servers that nothing uses. LiteLLM never hears of them. */ off?: string[] } = {}) {
  const have = home.secrets(), source = modelSource(have, options.anthropicUrl), other = otherSource(have, options.anthropicUrl);
  const missing = [source.secret, ...Object.values(tools).flatMap((t) => (t.secret && !t.optional ? [t.secret] : []))].filter((n) => !have[n]);
  const usable = Object.entries(tools).filter(([name, t]) => !options.off?.includes(name) && (!t.secret || t.optional || have[t.secret]));
  // LiteLLM adds /v1/messages itself.
  const at = (url?: string) => (url ? { api_base: url.replace(/\/v1\/?$/, "") } : {});
  // Each key stands here once, and the models name it. Its name on LiteLLM's page comes from the secret.
  const credential = (secret: string) => secret.replace(/_API_KEY$/, "").toLowerCase(), used = new Map<string, { secret: string; url?: string }>();
  const model = (name: string, from: { secret: string; url?: string }, order: number) => {
    const r = RATES[name]!; used.set(credential(from.secret), from);
    return {
      model_name: name,
      litellm_params: {
        // The maker's own name. "anthropic" is only the format of the messages, which OpenRouter speaks too: "openrouter/" would
        // turn them into another format and lose the marks for the cache.
        model: name, custom_llm_provider: "anthropic", litellm_credential_name: credential(from.secret), order,
        input_cost_per_token: each(r.input), output_cost_per_token: each(r.output), cache_read_input_token_cost: each(r.cacheRead), cache_creation_input_token_cost: each(r.cacheWrite), ...(r.cacheWriteDetails?.["1h"] ? { cache_creation_input_token_cost_above_1hr: each(r.cacheWriteDetails["1h"]) } : {}),
      },
      // Without this LiteLLM changes the thinking settings of models it does not know.
      model_info: { supports_reasoning: true, supports_adaptive_thinking: true, supports_output_config: true },
    };
  };
  const models = PRICED.flatMap((name) => (name.includes("/") ? (other ? [model(name, other, 1)] : [])
    // With both keys, OpenRouter answers when Anthropic does not.
    : [model(name, source, 1), ...(source.name === "Anthropic" && other && !options.anthropicUrl ? [model(name, other, 2)] : [])]));
  const settings = {
    credential_list: [...used].map(([name, from]) => ({
      credential_name: name, credential_values: { api_key: `os.environ/${from.secret}`, ...at(from.url) },
      credential_info: { description: `${from.secret} from the factory's secrets, for ${from.url ? new URL(from.url).host : "api.anthropic.com"}` },
    })),
    model_list: models,
    router_settings: { num_retries: 1 },
    litellm_settings: { telemetry: false, callbacks: ["charged.handler", "reading.handler"] },
    // Costs reach the database every few seconds. Prompts and answers are stored too, so that a person can read them on the page Logs.
    // LiteLLM cuts the middle out of every text longer than 2048 characters. They can hold hidden tests: an attempt's key reads its own lines, never another's.
    // Changes made on LiteLLM's page stay off (store_model_in_db), because they would win over this file.
    // LiteLLM would also set aside the highest possible price of each call. An agent that makes a few calls at once
    // would then be refused with nearly nothing spent. Now a budget stops the next call once it is used up.
    general_settings: { disable_budget_reservation: true, proxy_batch_write_at: 1, store_model_in_db: false, store_prompts_in_spend_logs: true, ...(sharedLoginOff() ? { disable_env_credential_login: true } : {}) },
    ...(usable.length ? { mcp_servers: Object.fromEntries(usable.map(([name, t]) => [inside(name), {
      server_id: name, url: t.url, transport: "http", ...(t.secret && have[t.secret] ? { auth_type: "bearer_token", auth_value: `os.environ/${t.secret}` } : {}),
      // Agents see the approved text, whatever the server says later. A tool that nobody approved does not exist for them.
      allowed_tools: approvedTools(t, approved[name]), pinned_tools: Object.fromEntries(approvedTools(t, approved[name]).map((x) => [x, approved[name]![x]])),
    }]).filter(([, s]) => (s as { allowed_tools: string[] }).allowed_tools.length)) } : {}),
  };
  writeFileSync(home.at("gateway", "litellm.yaml"), `# Written by "factory up". Do not edit.\n${stringify(settings)}`);
  copyFileSync(CHARGED, home.at("gateway", "charged.py")); copyFileSync(READING, home.at("gateway", "reading.py"));
  writeFileSync(home.at("gateway.json"), JSON.stringify({ month_usd: options.monthUsd ?? null, servers: usable.map(([name]) => name), limits: Object.fromEntries(Object.entries(tools).flatMap(([name, t]) => (t.limit ? [[name, t.limit]] : []))), ready: Object.keys(settings.mcp_servers ?? {}) }));
  return { missing, source, names: [...new Set([source.secret, ...(other ? [other.secret] : []), ...usable.flatMap(([, t]) => (t.secret && have[t.secret] ? [t.secret] : []))])] };
}
export const approvedTools = (t: ToolServer, known: Approved[string] | undefined) => t.read.filter((x) => known && Object.hasOwn(known, x));
/** What LiteLLM needs from its environment besides the keys of the services. Its database user is made by infra/litellm.sql. */
export function ownKeys(home: Home): Record<string, string> {
  const password = readFileSync(home.key("litellm-db.key"), "utf8").trim(), master = readFileSync(home.key("gateway.key"), "utf8").trim();
  return { LITELLM_MASTER_KEY: master, LITELLM_SALT_KEY: createHmac("sha256", master).update("salt").digest("hex"), LITELLM_DB_PASSWORD: password, DATABASE_URL: `postgres://litellm:${password}@postgres:5432/litellm` };
}

/** Longer than LiteLLM waits before it writes: proxy_batch_write_at (1 second) and up to 5 more, chosen when it starts. */
const QUIET_MS = 10_000;
interface Row { request_id: string; api_key: string; status: string; spend: number; call_type: string; model: string; model_group?: string; api_base?: string; startTime: string; endTime: string; request_duration_ms?: number | null; prompt_tokens: number; completion_tokens: number; metadata: any; }
const amount = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
/** One line of LiteLLM as the ledger keeps it. "known" names keys that have no labels in their own name. */
export function callOf(r: Row, known: Map<string, For>): Call {
  const m = r.metadata ?? {}, u = m.usage_object ?? {}, b = m.cost_breakdown, note = m.spend_logs_metadata ?? {}, name = String(m.user_api_key_alias ?? "").split(" ");
  // The name of a key is made in open(): PRODUCT RUN STAGE ROLE LABEL.
  const by: For = name.length === 5 && name[4]!.startsWith("a-") ? { product: name[0]!, run: name[1]!, stage: name[2]!, role: name[3]! } : known.get(r.api_key) ?? { product: "", run: "", stage: "", role: "" };
  const ok = r.status !== "failure", via = r.api_base && URL.canParse(r.api_base) ? new URL(r.api_base).hostname : null, start = new Date(r.startTime), n = (v: unknown) => amount(v) ?? 0;
  return {
    id: r.request_id, run: by.run, product: by.product, stage: by.stage, role: by.role, attempt: name.length === 5 ? name[4]! : "",
    model: r.model_group || r.model, provider: typeof note.charged_by === "string" ? note.charged_by.slice(0, 80) : via === "api.anthropic.com" ? "Anthropic" : null, via,
    start: start.toISOString(), ms: amount(r.request_duration_ms) ?? amount(Date.parse(r.endTime) - +start), ok, error: ok ? null : String(m.error_information?.error_code || "unknown").slice(0, 40),
    input: n(r.prompt_tokens), output: n(r.completion_tokens), cache_read: n(u.cache_read_input_tokens ?? u.prompt_tokens_details?.cached_tokens), cache_write: n(u.cache_creation_input_tokens ?? u.prompt_tokens_details?.cache_creation_tokens), reasoning: amount(u.completion_tokens_details?.reasoning_tokens),
    usd: n(r.spend), parts: b ? { input: n(b.input_cost), output: n(b.output_cost), cache_read: n(b.cache_read_cost), cache_write: n(b.cache_creation_cost), reasoning: n(b.reasoning_cost) } : null,
    // Not usage_object.cost: LiteLLM writes its own number there.
    charged: amount(note.charged_usd),
  };
}
export class LiteLLM implements ModelGateway {
  private home: Home;
  private url: string;
  private ready: Promise<void> | null = null;
  constructor(home: Home, url = process.env.FACTORY_GATEWAY_URL ?? (process.env.FACTORY_GATEWAY_HOST ? `http://${process.env.FACTORY_GATEWAY_HOST}:${PORT}` : `http://127.0.0.1:${process.env.FACTORY_GATEWAY_PORT ?? 4010}`)) { this.home = home; this.url = url; }
  close = async () => {};
  way = (host: string): Way => ({ models: `http://${host}:${PORT}`, tools: `http://${host}:${PORT}/mcp/`, ports: [PORT] });

  /** The same attempt always gets the same key, so an engine that restarts finds its sandbox still working. */
  private keyOf = (label: string) => `sk-fk_${createHmac("sha256", readFileSync(this.home.key("attempt.key"), "utf8")).update(label).digest("hex")}`;
  private hashOf = (label: string) => createHash("sha256").update(this.keyOf(label)).digest("hex");
  private async ask(way: string, body?: object): Promise<{ status: number; json: any }> {
    const r = await fetch(`${this.url}${way}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${readFileSync(this.home.key("gateway.key"), "utf8").trim()}`, "content-type": "application/json" }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
    const text = await r.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* told below */ }
    if (r.status >= 500 || json === null) throw new Error(`the gateway did not answer ${way.split("?")[0]} (${r.status})`);
    return { status: r.status, json };
  }
  private async must(way: string, body?: object) { const r = await this.ask(way, body); if (r.status >= 400) throw new Error(`the gateway refused ${way.split("?")[0]} (${r.status}): ${String(r.json?.error?.message ?? JSON.stringify(r.json)).slice(0, 300)}`); return r.json; }

  /** All attempts belong to one team, which carries the monthly limit. */
  private wanted = () => JSON.parse(readFileSync(this.home.key("gateway.json"), "utf8")) as { month_usd: number | null; servers: string[]; limits?: Record<string, string>; ready?: string[] };
  private async team() {
    const wanted = this.wanted();
    const body = { team_id: TEAM, max_budget: wanted.month_usd, budget_duration: wanted.month_usd === null ? null : "1mo", object_permission: { mcp_servers: wanted.servers } };
    const there = await this.ask(`/team/info?team_id=${TEAM}`);
    if (there.status === 404) await this.must("/team/new", { ...body, team_alias: TEAM }); else if (there.status < 400) await this.must("/team/update", body); else throw new Error(`the gateway refused /team/info (${there.status})`);
  }
  async open(label: string, by: For, role: Role, reach: Reach = { repositories: [] }): Promise<Pass> {
    if (!PRICED.includes(role.model)) throw new AskPerson(`infra/prices.json has no price for ${role.model}, so its budget could not be enforced`);
    await (this.ready ??= this.team().catch((e) => { this.ready = null; throw e; }));
    const wanted = role.tools.length ? this.wanted() : null, limits = wanted?.limits ?? {}, allowed: Record<string, string[]> = {};
    for (const t of role.tools) { const [server, ...name] = t.split("."); if (limits[server!] !== "web" || reach.web === true) (allowed[server!] ??= []).push(name.join(".")); }
    const some = Object.keys(allowed).length > 0, key = this.keyOf(label), pass = { key, tools: some ? key : null };
    // The agent has its own time limit. The hour on top is for preparing the sandbox and for restarts of the engine.
    const duration = `${role.minutes + 60}m`, there = await this.ask(`/key/info?key=${this.hashOf(label)}`);
    // LiteLLM also shows deleted keys. One that was deleted before its agent could start is made again. One that has paid for something never is, because that would be new money.
    const info = there.json?.info, deleted = info?.status === "deleted" || !!info?.deleted_at;
    if (there.status === 200 && deleted && (await this.spent(label)).calls > 0) return pass;
    if (there.status === 200 && !deleted) {
      // Its budget goes on counting: a restarted engine must not give an attempt new money. Only its time starts again, when the engine was away for long.
      const ends = Date.parse(info?.expires ?? ""); if (ends < Date.now() + role.minutes * 60_000) await this.must("/key/update", { key: this.hashOf(label), duration });
      return pass;
    }
    const month = await this.monthUsed(); if (month) throw new AgentError(month, 0, [], "person");
    const gone = Object.keys(limits).filter((x) => allowed[x] && !wanted!.ready?.includes(inside(x)));
    if (gone.length) throw new AskPerson(`the gateway cannot use ${gone.join(", ")}, because its key has no value or nobody approved its tools. Look at "factory keys" and "factory tools", then use "factory up" again`);
    // What each server may read for this key. Null is no limit. A server that is not in here is refused.
    const reads = Object.fromEntries(Object.keys(allowed).map((x) => [inside(x), limits[x] === "web" ? "web" : limits[x] ? reach.repositories : null]));
    await this.must("/key/generate", {
      // The labels are in the name too, because that is what LiteLLM's own page shows. Its tags need a paid licence.
      key, key_alias: `${by.product} ${by.run} ${by.stage} ${by.role} ${label}`, duration, team_id: TEAM, models: [role.model], max_budget: role.budget_usd, metadata: { ...by, reads },
      allowed_routes: [...MODEL_ROUTES, ...(some ? TOOL_ROUTES : [])],
      // Without a word about it, a key would inherit all servers of the team.
      object_permission: some ? { mcp_servers: Object.keys(allowed), mcp_tool_permissions: allowed } : { mcp_servers: ["no-mcp-servers"] },
    });
    return pass;
  }
  async tool(pass: Pass, name: string, args: Record<string, unknown>): Promise<string> {
    const [server, ...tool] = name.split(".");
    let r: any;
    try { r = await (await connect(`${this.url}/mcp/`, pass.key))("tools/call", { name: `${inside(server!)}-${tool.join(".")}`, arguments: args }); }
    catch (e) { throw new Error(`the gateway did not use ${name}${e instanceof McpError && e.status ? ` (${e.status})` : ""}: ${(e as Error).message}`); }
    const text = (r.content ?? []).map((c: any) => (c.type === "text" ? c.text : "")).join("\n");
    if (r.isError) throw new ToolRefused(text.slice(0, 300));
    return text;
  }
  async message(pass: Pass, ask: Ask, signal?: AbortSignal): Promise<Answer> {
    const r = await fetch(`${this.url}/v1/messages`, { method: "POST", headers: { authorization: `Bearer ${pass.key}`, "content-type": "application/json", "anthropic-version": "2023-06-01" }, body: JSON.stringify(ask), signal });
    const text = await r.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* told below */ }
    if (!r.ok || !Array.isArray(json?.content)) throw new Error(`the model did not answer (${r.status}): ${String(json?.error?.message ?? text).slice(0, 300)}`);
    return { id: String(json.id ?? ""), text: json.content.map((c: any) => (c.type === "text" ? c.text : "")).join(""), whole: json.stop_reason !== "max_tokens" };
  }
  private async monthUsed(): Promise<string | null> {
    const t = (await this.must(`/team/info?team_id=${TEAM}`)).team_info;
    return typeof t.max_budget === "number" && t.spend >= t.max_budget ? `the monthly limit of $${t.max_budget} for all runs is used up. It starts again on ${String(t.budget_reset_at).slice(0, 10)}. To go on now, raise limits.max_month_usd in factory.yaml and use "factory up" again` : null;
  }
  /** What LiteLLM counted since this day, for each key and day. It keeps this after a key is deleted. "known" holds the names that were read before. */
  async costs(since: string, known: Map<string, For> = new Map()): Promise<Cost[]> {
    const all = new Map<string, Cost>(), until = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    for (let page = 1; ; page++) {
      const r = await this.must(`/team/daily/activity?team_ids=${TEAM}&start_date=${since}&end_date=${until}&page=${page}&page_size=1000`);
      for (const d of r.results) for (const [model, m] of Object.entries<any>(d.breakdown.models)) for (const [key, { metrics: x }] of Object.entries<any>(m.api_key_breakdown)) {
        // A day can be spread over two pages.
        const id = `${key} ${d.date} ${model}`, c = all.get(id) ?? { key, day: d.date, model, run: "", product: "", stage: "", role: "", usd: 0, input: 0, output: 0, cache_read: 0, cache_write: 0 };
        all.set(id, { ...c, usd: c.usd + x.spend, input: c.input + x.prompt_tokens, output: c.output + x.completion_tokens, cache_read: c.cache_read + x.cache_read_input_tokens, cache_write: c.cache_write + x.cache_creation_input_tokens });
      }
      if (!r.metadata.has_more) break;
    }
    const costs = [...all.values()].filter((c) => c.usd || c.input || c.output), open = new Set(costs.map((c) => c.key).filter((k) => !known.has(k))), names = new Map<string, any>();
    for (const status of ["&status=deleted", ""]) for (let page = 1; open.size; page++) {
      const r = await this.must(`/key/list?team_id=${TEAM}&return_full_object=true&size=100&sort_by=created_at&page=${page}${status}`);
      for (const k of r.keys) if (open.delete(k.token)) names.set(k.token, k.metadata ?? {});
      if (page >= r.total_pages) break;
    }
    return costs.map((c) => { const n = known.get(c.key) ?? names.get(c.key) ?? {}; return { ...c, run: n.run ?? "", product: n.product ?? "", stage: n.stage ?? "", role: n.role ?? "" }; });
  }
  /**
   * Every call that began since then, oldest first and in small parts, so that the gateway never prepares much at once.
   * This address leaves out the prompts. Each part starts at the last second of the one before: counting pages from the
   * beginning would skip a line when another one is written in the meantime. So a line can come twice.
   */
  async *calls(since: Date, known: Map<string, For> = new Map(), size = 200): AsyncGenerator<Call[]> {
    const second = (t: number) => new Date(t).toISOString().slice(0, 19).replace("T", " "), until = second(Date.now() + 86_400_000);
    for (let from = second(+since), page = 1; ; ) {
      const { data } = await this.must(`/spend/logs/v2?team_id=${TEAM}&start_date=${encodeURIComponent(from)}&end_date=${encodeURIComponent(until)}&sort_by=startTime&sort_order=asc&page_size=${size}&page=${page}`) as { data: Row[] };
      // Tools have lines too. They count only if they cost something.
      yield data.filter((r) => r.call_type === "anthropic_messages" || r.spend > 0).map((r) => callOf(r, known));
      if (data.length < size) return;
      const last = second(Date.parse(data.at(-1)!.startTime)); if (last > from) { from = last; page = 1; } else page++;
    }
  }
  async revoke(label: string) { const r = await this.ask("/key/delete", { keys: [this.hashOf(label)] }); if (r.status >= 400 && r.status !== 404) throw new Error(`the gateway did not delete a key (${r.status})`); }

  /** The lines of an attempt. This address leaves out the stored prompts, which /spend/logs would send every time. It wants dates. */
  private async rows(label: string): Promise<Row[]> {
    const all: Row[] = [], size = 1000;
    for (let page = 1; ; page++) {
      const { data } = await this.must(`/spend/logs/v2?api_key=${this.hashOf(label)}&start_date=2020-01-01&end_date=2100-01-01&sort_order=asc&page_size=${size}&page=${page}`) as { data: Row[] };
      all.push(...data); if (data.length < size) return all;
    }
  }
  private ofModel = (rows: Row[]) => rows.filter((r) => r.call_type === "anthropic_messages");
  async spent(label: string) { const ok = this.ofModel(await this.rows(label)).filter((r) => r.status === "success"); return { usd: ok.reduce((a, r) => a + r.spend, 0), calls: ok.length }; }
  /** Says why the model service does not work for this attempt, or null. Harnesses may repeat such calls for many minutes without a word. */
  async trouble(label: string): Promise<string | null> {
    const rows = this.ofModel(await this.rows(label)).sort((a, b) => Date.parse(b.endTime) - Date.parse(a.endTime)).slice(0, 6);
    const bad = rows.findIndex((r) => r.status === "success"), failed = bad === -1 ? rows : rows.slice(0, bad), last = failed[0];
    if (!last) return null;
    const { error_code, error_message } = last.metadata?.error_information ?? {}, status = Number(error_code), said = String(error_message ?? "");
    if (/Budget has been exceeded! Team=/.test(said)) return (await this.monthUsed()) ?? "the monthly limit for all runs is used up";
    const why = `${FINAL[status] ?? "the model service does not work"} (${status || "no answer"}${said ? `, ${said.slice(0, 200)}` : ""})`;
    if (FINAL[status] && status !== 400 && failed.length >= 2) return why;
    return failed.length >= 5 && Date.now() - Date.parse(failed.at(-1)!.endTime) > 45_000 ? why : null;
  }
  /**
   * What an attempt cost, once its agent has stopped. LiteLLM writes each call down up to about 6 seconds late, in the
   * order of the calls. So this waits until every answer in the agent's conversation has its line. It only reads.
   * An agent that was cut off can have paid for an answer it never got. Then, or without a conversation, no new line
   * may come for longer than LiteLLM needs to write. An answer that broke off can have a line under another name, so an
   * answer without a line does not hold up the attempt for ever.
   */
  async finalSpend(label: string, answers: string[] = [], cut = false): Promise<number> {
    const sure = answers.length > 0 && !cut;
    for (let seen = -1, since = Date.now(); ; await new Promise((r) => setTimeout(r, 500))) {
      const rows = await this.rows(label), there = new Set(rows.map((r) => r.request_id)), all = answers.every((a) => there.has(a));
      if (rows.length !== seen) { seen = rows.length; since = Date.now(); }
      if ((all && sure) || Date.now() - since >= (all ? QUIET_MS : 3 * QUIET_MS)) break;
    }
    return (await this.spent(label)).usd;
  }
}
