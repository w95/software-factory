import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { validateContract } from "../quality/contract.mjs";
import { hashOf } from "./hash.ts";
import { readSurvey, surveyErrors } from "./survey.ts";
import { repairs } from "./system.ts";
import { insideOf, SITE_NAME } from "../sites/rule.ts";
import { TRIAL } from "./types.ts";
import type { Body, Component, Definition, EnvVar, GateRef, KnowledgeNote, LiveRule, PackageRule, PreviewRule, Product, Role, Stage, StartRule, ToolServer, Watch } from "./types.ts";

export class DefinitionError extends Error {}
export const KINDS = ["service", "web", "mobile", "desktop", "worker", "library", "cli", "data", "infra", "other"];
const LEVELS = ["record", "warn", "overridable", "block"];
export const HARNESSES = ["claude-code"];
const NAME = /^[A-Z][A-Z0-9_]*$/;
/** Checks that open a sandbox. They wait their turn in the queue, like agents. */
export const IN_SANDBOX = ["command", "security-scan", "review", "packages", "hidden-tests", "prototype", "design-match", "map-tried", "repeats-fault", "fault-gone"];
/** Checks of the live product. */
export const ON_LIVE = ["live-version", "live-tests"];
/** A path that a product is asked for. */
const PATH = /^\/[^\s'"\\$`]*$/;
/** Without TLS only inside of one machine or one cluster, because tests send logins there. */
const INSIDE = /^(localhost|127\.0\.0\.1|[a-z0-9.-]+\.svc(\.cluster\.local)?)$/;
/** These are sent to every visitor's browser, so they can never be secret. */
const PUBLIC = /^(NEXT_PUBLIC_|VITE_|REACT_APP_|PUBLIC_|EXPO_PUBLIC_)/;
/** The factory sets these itself. */
export const RESERVED = /^(ANTHROPIC_|OPENAI_|CLAUDE_|FACTORY_|OPENSANDBOX_)/;
/** The tools that infra/reading.py can hold to what a search gave. */
const WEB = ["web_search_exa", "web_fetch_exa"];
/** A repository on GitHub. */
const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.{1,2}$)[\w.-]+$/;
const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** The tool that lists the issues of a repository, on a server that the gateway holds to the named repositories. */
export const issueTool = (tools: Record<string, ToolServer>): string | null => { const s = Object.keys(tools).find((x) => tools[x]!.limit === "repositories" && tools[x]!.read.includes("list_issues")); return s ? `${s}.list_issues` : null; };

/**
 * Hints that stop nothing. In values named WHO_KIND, such as anna_token, it tells when one person lacks a kind that all the others have:
 * whoever writes the hidden tests would use a value that does not exist. People are those who share at least one kind with somebody else.
 */
export function warningsOf(d: Pick<Definition, "products">): string[] {
  return Object.values(d.products).flatMap((p) => Object.entries(p.components).flatMap(([id, c]) => {
    const kinds = new Map<string, Set<string>>();
    for (const name of Object.keys(c.start?.values ?? {})) { const m = name.match(/^(.+)_([^_]+)$/); if (m) kinds.set(m[2]!, (kinds.get(m[2]!) ?? new Set()).add(m[1]!)); }
    const people = [...new Set([...kinds.values()].filter((who) => who.size > 1).flatMap((who) => [...who]))];
    return [...kinds].flatMap(([kind, who]) => { const without = people.filter((x) => !who.has(x)); return without.length === 1 && people.length > 1 ? [`products/${p.id}.yaml ${id} start.values: ${without[0]}_${kind} is missing. ${people.filter((x) => who.has(x)).join(" and ")} ${people.length > 2 ? "have" : "has"} a ${kind}, ${without[0]} does not. If that is on purpose, say so in start.about`] : []; });
  }));
}

/**
 * Reads a factory folder into one checked, versioned object. Hidden scenarios are never read
 * here, so nothing built from a definition can pass them to an agent.
 * "given" holds files that count instead of the ones in the folder, so a file can be tried before it is written.
 */
export function loadDefinition(root: string, given: Record<string, string> = {}): { definition: Definition; version: string } {
  const errors: string[] = [];
  const sites = new Map<string, string>();
  const read = (file: string): any => { try { return parse(given[file] ?? readFileSync(path.join(root, file), "utf8"), { uniqueKeys: true }) ?? {}; } catch (e) { errors.push(`${file}: ${(e as Error).message}`); return {}; } };
  const files = (dir: string, ext: RegExp) => [...new Set([...(existsSync(path.join(root, dir)) ? readdirSync(path.join(root, dir)) : []), ...Object.keys(given).filter((f) => path.dirname(f) === dir).map((f) => path.basename(f))])].filter((f) => ext.test(f)).sort();
  const known = (where: string, v: any, keys: string[]) => {
    if (v === null || typeof v !== "object" || Array.isArray(v)) { errors.push(`${where}: must be a mapping`); return {}; }
    for (const k of Object.keys(v)) if (!keys.includes(k)) errors.push(`${where}: unknown field "${k}"`);
    return v;
  };
  const list = (where: string, v: unknown): string[] => { if (v === undefined) return []; if (Array.isArray(v) && v.every((x) => typeof x === "string")) return v; errors.push(`${where}: must be a list of names`); return []; };
  const oneOf = (where: string, v: unknown, options: string[]) => { if (!options.includes(v as string)) errors.push(`${where}: use one of ${options.join(", ")}`); return v as any; };

  const f = known("factory.yaml", read("factory.yaml"), ["name", "limits", "agent", "allow_hosts", "pipelines", "preview", "posthog", "github", "merge"]);
  const limits = known("factory.yaml limits", f.limits ?? {}, ["repair_rounds", "max_cost_usd", "context_chars", "max_sandboxes", "max_product_sandboxes", "max_month_usd", "max_product_month_usd"]);
  for (const k of ["max_month_usd", "max_product_month_usd"]) if (limits[k] !== undefined && !(typeof limits[k] === "number" && limits[k] > 0)) errors.push(`factory.yaml limits.${k}: must be a number above zero`);
  for (const k of ["max_sandboxes", "max_product_sandboxes"]) if (limits[k] !== undefined && !(Number.isInteger(limits[k]) && limits[k] > 0)) errors.push(`factory.yaml limits.${k}: must be a whole number above zero`);
  for (const k of ["repair_rounds", "max_cost_usd", "context_chars"]) if (typeof limits[k] !== "number" || limits[k] < 0) errors.push(`factory.yaml limits.${k}: required number`);

  const tools: Record<string, ToolServer> = {};
  if (existsSync(path.join(root, "tools.yaml"))) for (const [id, raw] of Object.entries(read("tools.yaml"))) {
    const at = `tools.yaml ${id}`, t = known(at, raw, ["url", "secret", "optional", "read", "limit"]);
    if (!ID.test(id)) errors.push(`${at}: use lowercase words joined by hyphens`);
    if (typeof t.url !== "string" || !URL.canParse(t.url)) errors.push(`${at}: url is required`);
    if (t.secret !== undefined && !NAME.test(t.secret)) errors.push(`${at}: secret is the name of a secret, in capitals, never its value`);
    if (t.limit !== undefined && t.limit !== "repositories" && t.limit !== "web") errors.push(`${at}: limit can only be "repositories" or "web"`);
    if (t.optional !== undefined && (typeof t.optional !== "boolean" || !t.secret)) errors.push(`${at}: optional is true or false, and says whether it also works without its secret`);
    if (t.limit === "web" && (t.read ?? []).some((x: unknown) => !WEB.includes(x as string))) errors.push(`${at}: a server with "limit: web" can only read ${WEB.join(" and ")}, because the gateway knows no others`);
    tools[id] = { url: t.url, secret: t.secret ?? null, read: list(`${at} read`, t.read), ...(t.optional ? { optional: true } : {}), ...(t.limit ? { limit: t.limit } : {}) };
  }

  const ROLE = ["harness", "model", "tools", "budget_usd", "minutes"];
  const base = known("factory.yaml agent", f.agent ?? {}, ROLE);
  const roles: Record<string, Role> = {};
  for (const file of files("roles", /\.md$/)) {
    const where = `roles/${file}`, text = given[where] ?? readFileSync(path.join(root, where), "utf8"), m = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
    let head: any = {}; if (m) try { head = parse(m[1]!) ?? {}; } catch (e) { errors.push(`${where}: ${(e as Error).message}`); }
    const h = { ...base, ...known(where, head, ROLE) }, role: Role = { harness: oneOf(`${where} harness`, h.harness, HARNESSES), model: h.model, tools: list(`${where} tools`, h.tools), budget_usd: h.budget_usd, minutes: h.minutes, text: (m ? m[2]! : text).trim() };
    if (typeof role.model !== "string") errors.push(`${where}: model is required, here or under agent in factory.yaml`);
    for (const k of ["budget_usd", "minutes"] as const) if (typeof role[k] !== "number" || !(role[k] > 0)) errors.push(`${where}: ${k} must be a number above zero`);
    for (const t of role.tools) { const [server, ...name] = t.split("."); if (!tools[server!]?.read.includes(name.join("."))) errors.push(`${where}: "${t}" is not listed in tools.yaml`); }
    roles[file.slice(0, -3)] = role;
  }

  const stages: Record<string, Stage> = {};
  for (const file of files("stages", /\.ya?ml$/)) {
    const where = `stages/${file}`, s = known(where, read(where), ["id", "role", "output", "per", "gates", "approval", "effects", "repairs", "deploys"]);
    if (s.deploys !== undefined && s.deploys !== true) errors.push(`${where} deploys: leave it out, or use true`);
    if (s.id !== file.replace(/\.ya?ml$/, "")) errors.push(`${where}: id must match the file name`);
    if (s.role && !(s.role in roles)) errors.push(`${where}: no role file roles/${s.role}.md`);
    if (typeof s.output !== "string") errors.push(`${where}: output is required`);
    const gates: GateRef[] = (Array.isArray(s.gates) ? s.gates : []).map((g: any, i: number) => { const v = known(`${where} gates[${i}]`, g, ["id", "check", "run", "level", "wait_minutes", "watch", "role"]); if (v.run && v.check) errors.push(`${where} gates[${i}]: use check or run, not both`); if (v.role !== undefined && !(v.role in roles)) errors.push(`${where} gates[${i}]: no role file roles/${v.role}.md`); if (v.check === "review" && !v.role) errors.push(`${where} gates[${i}]: a review needs a role, such as reviewer`); if (v.watch === true && (v.run || IN_SANDBOX.includes(v.check ?? v.id))) errors.push(`${where} gates[${i}]: a check that uses a sandbox cannot watch`); return { id: v.id, check: v.run ? "command" : v.check ?? v.id, run: v.run ?? null, wait_minutes: v.wait_minutes ?? 120, watch: v.watch === true, ...(v.role ? { role: v.role } : {}), level: oneOf(`${where} gates[${i}].level`, v.level, LEVELS) }; });
    stages[s.id] = { id: s.id, role: s.role ?? null, output: s.output, per: oneOf(`${where} per`, s.per ?? "run", ["run", "phase", "component"]), gates, approval: oneOf(`${where} approval`, s.approval ?? "never", ["never", "always", "risky"]), effects: list(`${where} effects`, s.effects), repairs: s.repairs ?? null, ...(s.deploys === true ? { deploys: true } : {}) };
    if (stages[s.id]!.per === "component" && !s.role) errors.push(`${where}: a stage that runs per component needs a role`);
    if (stages[s.id]!.per === "component" && stages[s.id]!.approval !== "never") errors.push(`${where}: approve the whole set in a later stage, not one component at a time`);
  }

  const pipelines: Record<string, string[]> = {};
  for (const [name, value] of Object.entries(f.pipelines ?? {})) {
    const ids = (pipelines[name] = list(`pipelines.${name}`, value));
    if (name === TRIAL) errors.push(`pipelines.${name}: this name is taken by the runs that measure a role`);
    const planAt = ids.findIndex((id) => stages[id]?.output === "plan");
    ids.forEach((id, i) => {
      const s = stages[id];
      if (!s) { errors.push(`pipelines.${name}: no stage "${id}"`); return; }
      if (s.per !== "run" && (planAt === -1 || planAt > i)) errors.push(`pipelines.${name}: "${id}" needs an earlier stage that outputs a plan`);
      if (s.repairs && !(ids.indexOf(s.repairs) > -1 && ids.indexOf(s.repairs) < i && (stages[s.repairs]?.per !== "run") === (s.per !== "run"))) errors.push(`pipelines.${name}: "${id}" repairs "${s.repairs}", which is not an earlier stage of the same part`);
    });
    if (ids.length === 0) errors.push(`pipelines.${name}: empty`);
    const perPhase = ids.map((id) => stages[id]?.per !== "run"), last = perPhase.lastIndexOf(true);
    if (last > -1 && perPhase.slice(perPhase.indexOf(true), last + 1).includes(false)) errors.push(`pipelines.${name}: stages that run per phase must be next to each other`);
  }
  if (Object.keys(pipelines).length === 0) errors.push("factory.yaml: pipelines is required");

  const github = f.github ?? "https://github.com";
  if (typeof github !== "string" || !/^https?:\/\/[^/]+$/.test(github)) errors.push("factory.yaml github: use an address like https://github.com");
  const mergeRule = (where: string, v: any, base: { by: string; method: string }) => {
    const m = { ...base, ...known(where, v ?? {}, ["by", "method"]) };
    return { by: oneOf(`${where}.by`, m.by, ["factory", "person"]), method: oneOf(`${where}.method`, m.method, ["squash", "merge", "rebase"]) };
  };
  const merge = mergeRule("factory.yaml merge", f.merge, { by: "factory", method: "squash" });
  const watchRule = (where: string, v: unknown): Watch => {
    const w = known(where, v, ["sentry", "at_least", "starts"]), s = known(`${where}.sentry`, w.sentry, ["url", "organization", "project", "environment", "secret"]), least = known(`${where}.at_least`, w.at_least ?? {}, ["events", "users"]), url = s.url ?? "https://sentry.io";
    // The token travels in each request, so only this machine may be asked without encryption.
    if (typeof url !== "string" || !/^(https:\/\/[\w.-]+(:\d+)?|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/.test(url)) errors.push(`${where}.sentry.url: use an address like https://sentry.io, without a path`);
    for (const k of ["organization", "project", "environment"]) if (!/^[\w][\w.-]*$/.test(String(s[k] ?? ""))) errors.push(`${where}.sentry.${k}: required, the short name that is in the addresses of Sentry`);
    if (typeof s.secret !== "string" || !NAME.test(s.secret)) errors.push(`${where}.sentry.secret: secret is the name of a secret, in capitals, never its value`);
    for (const k of ["events", "users"]) if (least[k] !== undefined && !(Number.isInteger(least[k]) && least[k] >= 0)) errors.push(`${where}.at_least.${k}: must be a whole number`);
    return { sentry: { url, organization: String(s.organization), project: String(s.project), environment: String(s.environment), secret: s.secret }, at_least: { events: least.events ?? 1, users: least.users ?? 0 }, starts: oneOf(`${where}.starts`, w.starts ?? "person", ["person", "factory"]) };
  };
  const products: Record<string, Product> = {}, places = new Map<string, string>();
  for (const file of files("products", /\.ya?ml$/)) {
    const where = `products/${file}`, p = known(where, read(where), ["id", "title", "origin", "components", "merge", "research", "requests", "survey", "watch"]), survey = readSurvey(where, p, errors);
    if (p.id !== file.replace(/\.ya?ml$/, "")) errors.push(`${where}: id must match the file name`);
    const components: Record<string, Component> = {}, providers = new Map<string, string>();
    for (const [id, raw] of Object.entries(survey?.components ?? p.components ?? {})) {
      const at = `${where} ${id}`, c = known(at, raw, ["kind", "repository", "path", "provides", "uses", "image", "commands", "env", "ci", "reruns", "packages", "start", "preview", "live"]);
      if (!ID.test(id)) errors.push(`${at}: use lowercase words joined by hyphens`);
      if (typeof c.repository !== "string") errors.push(`${at}: repository is required`);
      if (c.reruns !== undefined && !(Number.isInteger(c.reruns) && c.reruns >= 0 && c.reruns <= 3)) errors.push(`${at} reruns: use 0, 1, 2 or 3`);
      const commands = c.commands ?? {}; if (typeof commands !== "object" || Object.values(commands).some((x) => typeof x !== "string")) errors.push(`${at} commands: must map a name to a command`); if (typeof commands.proof === "string" && !commands.proof.includes("{file}")) errors.push(`${at} commands.proof: say with {file} where the test file goes`);
      const env: Record<string, EnvVar> = {};
      for (const [name, v] of Object.entries(c.env ?? {})) {
        const e = known(`${at} env ${name}`, v, ["value", "test", "production", "secret"]), text = (x: unknown) => (x === undefined || x === null ? null : String(x));
        env[name] = { secret: e.secret === true, value: text(e.value), test: text(e.test), production: text(e.production) };
        if (!NAME.test(name)) errors.push(`${at} env ${name}: use capitals, digits and underscores`);
        if (RESERVED.test(name)) errors.push(`${at} env ${name}: the factory sets this name itself`);
        if (e.secret && (e.value !== undefined || e.production !== undefined)) errors.push(`${at} env ${name}: a secret has only a name here, and maybe a harmless test value`);
        if (e.secret && PUBLIC.test(name)) errors.push(`${at} env ${name}: this is sent to the browser, so it cannot be a secret`);
        if (!e.secret && e.value === undefined) errors.push(`${at} env ${name}: give a value, or mark it as a secret`);
      }
      let packages: PackageRule | undefined;
      if (c.packages !== undefined) {
        const r = known(`${at} packages`, c.packages, ["hosts", "files", "lock", "add", "install", "folder"]), files = list(`${at} packages.files`, r.files), hosts = list(`${at} packages.hosts`, r.hosts);
        for (const k of ["lock", "add", "install", "folder"]) if (typeof r[k] !== "string" || !r[k].trim()) errors.push(`${at} packages.${k}: required`);
        if (!hosts.length) errors.push(`${at} packages.hosts: name the package registry`);
        if (!files.includes(r.lock)) errors.push(`${at} packages.files: must hold the lock file, and every file that lists packages`);
        for (const p of files) if (!/^[\w@][\w@./-]*$/.test(p) || p.split("/").includes("..")) errors.push(`${at} packages.files: "${p}" is not a path from the folder of the component`);
        if (typeof r.add === "string" && !r.add.includes("{names}")) errors.push(`${at} packages.add: say with {names} where the packages go`);
        packages = { hosts, files, lock: r.lock, add: r.add, install: r.install, folder: r.folder };
      }
      let start: StartRule | undefined;
      if (c.start !== undefined) {
        const r = known(`${at} start`, c.start, ["command", "port", "ready", "seconds", "values", "about"]), values = r.values ?? {};
        if (typeof r.command !== "string" || !r.command.trim()) errors.push(`${at} start.command: required`);
        if (!Number.isInteger(r.port) || r.port < 1024 || r.port > 65535) errors.push(`${at} start.port: use a number from 1024 to 65535`);
        if (typeof r.ready !== "string" || !PATH.test(r.ready)) errors.push(`${at} start.ready: use a path that answers with 200, such as /health`);
        if (r.seconds !== undefined && !(Number.isInteger(r.seconds) && r.seconds > 0 && r.seconds <= 600)) errors.push(`${at} start.seconds: use a whole number up to 600`);
        if (r.about !== undefined && typeof r.about !== "string") errors.push(`${at} start.about: must be a text`);
        if (values === null || typeof values !== "object" || Array.isArray(values) || Object.entries(values).some(([k, v]) => !/^\w+$/.test(k) || typeof v !== "string")) errors.push(`${at} start.values: must map a name to a text`);
        start = { command: r.command, port: r.port, ready: r.ready, seconds: r.seconds ?? 120, values, about: r.about ?? "" };
      }
      let preview: PreviewRule | undefined;
      if (c.preview !== undefined) {
        const r = known(`${at} preview`, c.preview, ["env", "about"]), values = r.env ?? {};
        if (!start) errors.push(`${at} preview: needs "start", which says how to start the product`);
        if (Object.keys(p.components).length > 1) errors.push(`${at} preview: only a product with one component can have previews`);
        if (values === null || typeof values !== "object" || Array.isArray(values) || Object.entries(values).some(([k, v]) => !NAME.test(k) || RESERVED.test(k) || typeof v !== "string")) errors.push(`${at} preview.env: must map names in capitals to texts, and not names that the factory sets itself`);
        if (r.about !== undefined && typeof r.about !== "string") errors.push(`${at} preview.about: must be a text`);
        preview = { env: values, about: r.about ?? "" };
      }
      let live: LiveRule | undefined;
      if (c.live !== undefined) {
        const r = known(`${at} live`, c.live, ["environment", "url", "public_url", "public_name", "ready", "version", "minutes", "tests", "values", "data"]), v = known(`${at} live.version`, r.version, ["path", "json"]), values = r.values ?? {}, data = list(`${at} live.data`, r.data);
        if (!REPOSITORY.test(c.repository)) errors.push(`${at} live: works only for a repository on GitHub, named like owner/repository`);
        if (typeof r.environment !== "string" || !/^[\w][\w .-]{0,99}$/.test(r.environment)) errors.push(`${at} live.environment: use the name of the environment on GitHub, such as production`);
        const u = typeof r.url === "string" && URL.canParse(r.url) ? new URL(r.url) : null;
        if (!u || u.origin !== r.url || !(u.protocol === "https:" || (u.protocol === "http:" && INSIDE.test(u.hostname)))) errors.push(`${at} live.url: use an address like https://shop.example.com, without a path. Without https only for localhost and for names that end in .svc or .svc.cluster.local`);
        const open = typeof r.public_url === "string" && URL.canParse(r.public_url) ? new URL(r.public_url) : null;
        if (r.public_url !== undefined && (!open || open.protocol !== "https:" || open.username || open.password || open.search || open.hash || INSIDE.test(open.hostname))) errors.push(`${at} live.public_url: use the address that people open, like https://shop.example.com. Leave it out if there is none`);
        if (r.public_name !== undefined) {
          if (typeof r.public_name !== "string" || !SITE_NAME.test(r.public_name)) errors.push(`${at} live.public_name: use one short name like shop, with at most 18 small letters, digits and dashes`);
          else if (sites.has(r.public_name)) errors.push(`${at} live.public_name: ${sites.get(r.public_name)} has this name already`); else sites.set(r.public_name, at);
          if (r.public_url !== undefined) errors.push(`${at} live: use public_url or public_name, not both`);
          if (typeof r.url !== "string" || !insideOf(r.url)) errors.push(`${at} live.public_name: works only if live.url is a product inside the cluster, like http://shop.shop-live.svc.cluster.local:8080`);
        }
        if (typeof r.ready !== "string" || !PATH.test(r.ready)) errors.push(`${at} live.ready: use a path that answers with 200, such as /health`);
        if (typeof v.path !== "string" || !PATH.test(v.path)) errors.push(`${at} live.version.path: use the path that says which commit runs, such as /version`);
        if (v.json !== undefined && !(typeof v.json === "string" && /^[\w-]+(\.[\w-]+)*$/.test(v.json))) errors.push(`${at} live.version.json: use a path with dots into the answer, such as build.commit`);
        if (r.minutes !== undefined && !(Number.isInteger(r.minutes) && r.minutes >= 1 && r.minutes <= 120)) errors.push(`${at} live.minutes: use a whole number from 1 to 120`);
        if (values === null || typeof values !== "object" || Array.isArray(values) || Object.entries(values).some(([k, x]) => !/^\w+$/.test(k) || typeof x !== "string" || !/^LIVE_[A-Z0-9_]+$/.test(x))) errors.push(`${at} live.values: must map a name in the tests to the name of a secret that begins with LIVE_, never to its value. No other key of the factory can be sent to a product`);
        else for (const k of Object.keys(values)) if (start && !(k in start.values)) errors.push(`${at} live.values: "${k}" is not a name under start.values, so no test can use it`);
        for (const g of data) if (!/^[\w@*][\w@./*-]*$/.test(g) || g.split("/").includes("..")) errors.push(`${at} live.data: "${g}" is not a path from the folder of the component`);
        live = { environment: r.environment, url: r.url, ...(r.public_url !== undefined ? { public_url: r.public_url } : {}), ...(r.public_name !== undefined ? { public_name: r.public_name } : {}), ready: r.ready, version: { path: v.path, json: v.json ?? null }, minutes: r.minutes ?? 15, tests: oneOf(`${at} live.tests`, r.tests ?? "none", ["hidden", "none"]), values, data };
        const same = `${c.repository} ${r.environment}`; if (places.has(same)) errors.push(`${at} live.environment: ${places.get(same)} already deploys to "${r.environment}" of ${c.repository}. Give each its own environment`); else places.set(same, `${p.id}/${id}`);
      }
      components[id] = { ...(packages ? { packages } : {}), ...(start ? { start } : {}), ...(preview ? { preview } : {}), ...(live ? { live } : {}), image: c.image ?? "", ci: oneOf(`${at} ci`, c.ci ?? "github", ["github", "none"]), reruns: c.reruns ?? 1, commands, env, kind: oneOf(`${at} kind`, c.kind, KINDS), repository: c.repository, path: c.path ?? ".", provides: list(`${at} provides`, c.provides), uses: list(`${at} uses`, c.uses) };
      for (const contract of components[id]!.provides) { if (providers.has(contract)) errors.push(`${at}: ${contract} is already provided by ${providers.get(contract)}`); providers.set(contract, id); }
    }
    for (const [id, c] of Object.entries(components)) for (const u of c.uses) if (!providers.has(u)) errors.push(`${where} ${id}: nothing provides ${u}`);
    if (!survey && Object.keys(components).length === 0) errors.push(`${where}: at least one component is required`);
    const research = p.research === undefined ? null : known(`${where} research`, p.research, ["repositories", "web"]), reads = research && list(`${where} research.repositories`, research.repositories);
    if (research?.web !== undefined && typeof research.web !== "boolean") errors.push(`${where} research.web: use true or false`);
    if (reads && !reads.length) errors.push(`${where} research.repositories: name at least one`);
    for (const x of reads ?? []) if (!REPOSITORY.test(x)) errors.push(`${where} research.repositories: "${x}" is not a name like owner/repository`);
    const asks = p.requests === undefined ? null : known(`${where} requests`, p.requests, ["github", "sorter"]), from = asks ? list(`${where} requests.github`, asks.github) : [];
    if (asks) {
      if (!from.length) errors.push(`${where} requests.github: name at least one repository`);
      for (const x of from) if (!REPOSITORY.test(x)) errors.push(`${where} requests.github: "${x}" is not a name like owner/repository`);
      if (new Set(from.map((x) => x.toLowerCase())).size !== from.length) errors.push(`${where} requests.github: names a repository twice`);
      if (typeof asks.sorter !== "string" || !Object.hasOwn(roles, asks.sorter)) errors.push(`${where} requests.sorter: no role file roles/${asks.sorter}.md`);
      // It reads what anybody wrote, so there must be nothing that it could do.
      else if (roles[asks.sorter]!.tools.length) errors.push(`${where} requests.sorter: ${asks.sorter} must have no tools. Write "tools: []" in roles/${asks.sorter}.md`);
      if (!issueTool(tools)) errors.push(`${where} requests: needs a server in tools.yaml with "limit: repositories" that reads list_issues`);
    }
    const watch = p.watch === undefined ? null : watchRule(`${where} watch`, p.watch);
    if (watch) for (const [id, c] of Object.entries(components)) if (!c.commands.proof) errors.push(`${where} ${id}: needs commands.proof, which runs one test file alone, because a test has to repeat each live fault`);
    products[p.id] = { id: p.id, title: p.title ?? p.id, origin: oneOf(`${where} origin`, p.origin, ["new", "existing"]), components, merge: mergeRule(`${where} merge`, p.merge, merge), ...(reads ? { research: { repositories: reads, ...(research!.web === true ? { web: true } : {}) } } : {}), ...(asks ? { requests: { github: from, sorter: asks.sorter } } : {}), ...(survey ? { survey: survey.survey } : {}), ...(watch ? { watch } : {}) };
  }
  // Before its map, a product cannot say yet how it starts or what research reads. "start" refuses every path that would need it.
  const mapped = Object.values(products).filter((p) => !p.survey);

  const features: Record<string, Body> = {};
  for (const file of files("features", /\.ya?ml$/)) {
    const id = file.replace(/\.ya?ml$/, ""), body = read(`features/${file}`);
    for (const e of validateContract(body, id)) errors.push(`features/${file}: ${e}`);
    if (body.product && !(body.product in products)) errors.push(`features/${file}: no product "${body.product}"`);
    // Only the factory itself says what strangers wrote, because only then is it known who reads it.
    for (const k of ["outside", "requests", "groups", "fault"]) if (k in body) errors.push(`features/${file}: "${k}" comes from the factory itself, not from a file`);
    features[id] = body;
  }

  const knowledge: KnowledgeNote[] = [];
  for (const product of existsSync(path.join(root, "knowledge")) ? readdirSync(path.join(root, "knowledge")).sort() : []) {
    if (!(product in products)) { errors.push(`knowledge/${product}: no such product`); continue; }
    for (const file of files(`knowledge/${product}`, /\.md$/)) {
      const where = `knowledge/${product}/${file}`, m = readFileSync(path.join(root, where), "utf8").match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
      if (!m) { errors.push(`${where}: settings between --- lines are required at the top`); continue; }
      let head: any = {}; try { head = parse(m[1]!); } catch (e) { errors.push(`${where}: ${(e as Error).message}`); }
      const h = known(where, head, ["kind", "components", "stages", "sources", "review_by", "accepted_by"]);
      const components = list(`${where} components`, h.components);
      for (const c of components) if (!(c in products[product]!.components)) errors.push(`${where}: no component "${c}"`);
      const sources = Array.isArray(h.sources) ? h.sources.map((s: any) => known(`${where} sources`, s, ["path", "contains"])) : [];
      if (sources.length === 0) errors.push(`${where}: name at least one source`);
      knowledge.push({ id: `${product}/${file.slice(0, -3)}`, product, kind: oneOf(`${where} kind`, h.kind, ["decision", "convention", "runbook", "fact", "lesson"]), components, stages: list(`${where} stages`, h.stages), sources, review_by: h.review_by ?? null, text: m[2]!.trim() });
    }
  }
  // Without these, a package could get in that nobody approved.
  const adding = Object.values(products).flatMap((p) => Object.entries(p.components).filter(([, c]) => c.packages).map(([id]) => `${p.id}/${id}`));
  if (adding.length) for (const ids of Object.values(pipelines)) for (const s of ids.map((id) => stages[id])) {
    const check = s?.gates.some((g) => g.check === "packages" && g.level === "block");
    if (s && (s.per === "component" || s.output === "plan") && !check) errors.push(`stages/${s.id}.yaml: needs the gate { id: packages, check: packages, level: block }, because ${adding[0]} can get new packages`);
    if (s?.output === "plan" && s.approval === "never") errors.push(`stages/${s.id}.yaml: a person must approve the plan, because ${adding[0]} can get new packages`);
  }
  // Hidden tests that nobody runs, or that could reach the agents that must not see them, are worse than none.
  for (const s of Object.values(stages)) if (s.output === "requirements") {
    if (s.per !== "run" || !s.role) errors.push(`stages/${s.id}.yaml: requirements are written once in a run, by a role`);
    if (s.approval !== "always") errors.push(`stages/${s.id}.yaml: requirements need "approval: always"`);
    if (s.effects.length) errors.push(`stages/${s.id}.yaml: requirements hold hidden tests, so no effect may take them anywhere`);
  }
  // Research brings in words of strangers. A person chooses, every source is opened again, and only the requirements are made from it.
  for (const s of Object.values(stages)) if (s.output === "problems") {
    const at = `stages/${s.id}.yaml`;
    if (s.per !== "run" || !s.role) errors.push(`${at}: problems are found once in a run, by a role`);
    if (s.approval !== "always") errors.push(`${at}: a person chooses the problem, so it needs "approval: always"`);
    if (s.effects.length) errors.push(`${at}: problems hold words of strangers, so no effect may take them anywhere`);
    if (!s.gates.some((g) => g.check === "sources" && g.level === "block")) errors.push(`${at}: needs the gate { id: sources, check: sources, level: block }, which opens every source again`);
    if (s.role && !roles[s.role]?.tools.some((t) => t.endsWith(".issue_read") && tools[t.split(".")[0]!]?.limit === "repositories")) errors.push(`${at}: ${s.role} needs the tool issue_read of a server with "limit: repositories"`);
  }
  // What a page says must not reach an agent that writes code, so only research may search the web.
  const isWeb = (t: string) => tools[t.split(".")[0]!]?.limit === "web";
  for (const [id, r] of Object.entries(roles)) if (r.tools.some(isWeb)) for (const s of Object.values(stages)) if ((s.role === id && s.output !== "problems") || s.gates.some((g) => g.role === id)) errors.push(`stages/${s.id}.yaml: ${id} can search the web, and only a stage that outputs problems may do that`);
  for (const p of Object.values(products)) if (p.research?.web) for (const s of Object.values(stages)) if (s.output === "problems" && s.role && !WEB.every((x) => roles[s.role!]?.tools.some((t) => isWeb(t) && t.endsWith(`.${x}`)))) errors.push(`products/${p.id}.yaml: research.web is on, so ${s.role} needs the tools ${WEB.join(" and ")} of a server with "limit: web"`);
  for (const [name, ids] of Object.entries(pipelines)) {
    const at = ids.findIndex((id) => stages[id]?.output === "problems"); if (at === -1) continue;
    if (ids.filter((id) => stages[id]?.output === "problems").length > 1) errors.push(`pipelines.${name}: only one stage can look for problems`);
    if (stages[ids[at + 1] ?? ""]?.output !== "requirements") errors.push(`pipelines.${name}: right after "${ids[at]}" must come a stage that outputs requirements, made from the chosen problem`);
    for (const p of mapped) if (!p.research) errors.push(`products/${p.id}.yaml: name under "research" the repositories to read, because "${name}" looks for problems`);
  }
  for (const [name, ids] of Object.entries(pipelines)) {
    const list = ids.map((id) => stages[id]).filter((s) => s !== undefined), runs = (s: Stage) => s.output !== "requirements" && s.gates.some((g) => g.check === "hidden-tests"), written = list.findIndex((s) => s.output === "requirements"), run = list.findIndex(runs), planned = list.findIndex((s) => s.output === "plan");
    if (list.filter((s) => s.output === "requirements").length > 1) errors.push(`pipelines.${name}: only one stage can write requirements`);
    if (written > -1 && run === -1) errors.push(`pipelines.${name}: "${list[written]!.id}" writes hidden tests, and no later stage has the gate hidden-tests`);
    if (written > -1 && planned > -1 && planned < written) errors.push(`pipelines.${name}: "${list[written]!.id}" must come before the plan`);
    for (const s of list.filter(runs)) {
      if (written === -1) errors.push(`pipelines.${name}: "${s.id}" runs hidden tests, so an earlier stage must output requirements`);
      if (s.per !== "component") errors.push(`stages/${s.id}.yaml: hidden-tests belongs to a stage that runs per component`);
    }
    if (list.some((s) => s.gates.some((g) => g.check === "hidden-tests"))) for (const p of mapped) {
      const own = Object.values(p.components);
      if (own.length > 1) errors.push(`products/${p.id}.yaml: hidden tests work with one component only, until there is a shared test environment`);
      else if (!own[0]?.start) errors.push(`products/${p.id}.yaml: say under "start" how to start it, because "${name}" runs hidden tests`);
    }
  }
  // What a person approves must be what they saw, it must come before the plan, and something must look whether it was built.
  for (const s of Object.values(stages)) {
    const at = `stages/${s.id}.yaml`, has = (check: string) => s.gates.some((g) => g.check === check);
    if (s.output === "design") {
      if (s.per !== "run" || !s.role) errors.push(`${at}: a design is made once in a run, by a role`);
      if (s.approval !== "always") errors.push(`${at}: a person approves the design, so it needs "approval: always"`);
      if (s.effects.length) errors.push(`${at}: a design has no effects`);
      if (!s.gates.some((g) => g.check === "prototype" && g.level === "block")) errors.push(`${at}: needs the gate { id: prototype, check: prototype, level: block }, which opens the prototype`);
    } else if (has("prototype")) errors.push(`${at}: the check prototype belongs to a stage that outputs a design`);
    if (has("design-match") && s.per !== "component") errors.push(`${at}: design-match belongs to a stage that runs per component`);
  }
  for (const [name, ids] of Object.entries(pipelines)) {
    const all = ids.map((id) => stages[id]), at = all.findIndex((s) => s?.output === "design"); if (at === -1) continue;
    const after = (output: string) => all.findIndex((s) => s?.output === output) > at, own = all[at]!.id;
    if (all.filter((s) => s?.output === "design").length > 1) errors.push(`pipelines.${name}: only one stage can make a design`);
    if (after("requirements")) errors.push(`pipelines.${name}: "${own}" must come after the requirements, because it shows how they look`);
    if (!after("plan")) errors.push(`pipelines.${name}: "${own}" must come before a stage that outputs a plan`);
    if (!all.slice(at).some((s) => s?.gates.some((g) => g.check === "design-match"))) errors.push(`pipelines.${name}: no stage after "${own}" has the gate design-match, so nobody would look whether the design was built`);
    for (const p of mapped) {
      const parts = Object.values(p.components);
      if (parts.length > 1) errors.push(`products/${p.id}.yaml: design-match works with one component only, until there is a shared test environment`);
      else if (!parts[0]?.start) errors.push(`products/${p.id}.yaml: say under "start" how to start it, because "${name}" compares the product with a design`);
    }
  }
  // What is live must be what was merged, somebody must look at it, and nothing may go on as if a failure had not happened.
  const putsLive = Object.values(stages).filter((s) => s.deploys), withLive = Object.values(products).filter((p) => Object.values(p.components).some((c) => c.live));
  for (const s of Object.values(stages)) for (const g of s.gates) if (ON_LIVE.includes(g.check) && !s.deploys) errors.push(`stages/${s.id}.yaml: ${g.check} belongs to a stage with "deploys: true"`);
  for (const s of putsLive) {
    const at = `stages/${s.id}.yaml`;
    if (s.role || s.per !== "phase" || s.approval !== "never" || s.effects.length || s.repairs) errors.push(`${at}: a stage that deploys has "per: phase" and gates. It has no role, approval, effects or repairs: the approval of the merge covers it, and after a failure it goes back by itself`);
    if (!s.gates.some((g) => g.check === "live-version" && g.level === "block")) errors.push(`${at}: needs the gate { id: live-version, check: live-version, level: block }`);
    if (s.gates.some((g) => !ON_LIVE.includes(g.check))) errors.push(`${at}: can only have the checks ${ON_LIVE.join(" and ")}`);
    const tested = withLive.find((p) => Object.values(p.components).some((c) => c.live?.tests === "hidden")); if (tested && !s.gates.some((g) => g.check === "live-tests")) errors.push(`${at}: needs the gate live-tests, because products/${tested.id}.yaml has "tests: hidden"`);
  }
  if (putsLive.length && !withLive.length) errors.push(`stages/${putsLive[0]!.id}.yaml: no product says under "live" where people use it`);
  for (const [name, ids] of Object.entries(pipelines)) ids.map((id) => stages[id]).forEach((s, i, all) => {
    if (!s?.deploys) return;
    if (!all.slice(0, i).some((x) => x?.effects.includes("merge"))) errors.push(`pipelines.${name}: "${s.id}" puts live what was merged, so an earlier stage must have the effect "merge"`);
    // A repair has no requirements. Its own test ran before the merge, and "live-tests" says on the page that it tried nothing.
    if (s.gates.some((g) => g.check === "live-tests") && !repairs({ pipelines, stages }, name) && !all.slice(0, i).some((x) => x?.output === "requirements")) errors.push(`pipelines.${name}: "${s.id}" runs hidden tests, so an earlier stage must output requirements`);
  });
  errors.push(...surveyErrors({ stages, pipelines }));
  // The report of a live fault holds words of strangers. Only the first agent reads it, a test repeats the fault, and a person approves before anybody builds.
  const has = (s: Stage | undefined, check: string) => !!s?.gates.some((g) => g.check === check);
  for (const s of Object.values(stages)) for (const check of ["repeats-fault", "fault-gone"]) if (has(s, check)) {
    const at = `stages/${s.id}.yaml`;
    if (s.gates.some((g) => g.check === check && g.level !== "block")) errors.push(`${at}: ${check} needs "level: block", because without a test that repeats the fault a repair is a guess`);
    if (check === "fault-gone") { if (s.per !== "component") errors.push(`${at}: fault-gone belongs to a stage that runs per component`); continue; }
    if (s.output !== "plan" || s.per !== "run" || !s.role) errors.push(`${at}: repeats-fault belongs to a stage with a role that outputs a plan`);
    if (s.approval !== "always") errors.push(`${at}: a person approves the cause and the repair, so it needs "approval: always"`);
    if (s.effects.length) errors.push(`${at}: its agent reads words of strangers, so no effect may take them anywhere`);
  }
  for (const [name, ids] of Object.entries(pipelines)) {
    const list = ids.map((id) => stages[id]), found = list.findIndex((s) => has(s, "repeats-fault")), gone = list.findIndex((s) => has(s, "fault-gone"));
    if (found > 0) errors.push(`pipelines.${name}: "${ids[found]}" must come first, because only the first agent reads what the live system reported`);
    if (found > -1 && gone === -1) errors.push(`pipelines.${name}: "${ids[found]}" repeats a fault, and no later stage has the gate fault-gone`);
    if (gone > -1 && !(found > -1 && found < gone)) errors.push(`pipelines.${name}: "${ids[gone]}" checks that a fault is gone, so an earlier stage needs the gate repeats-fault`);
  }
  // Otherwise an approved repair would stay on the main branch, and people would go on meeting the fault.
  if (putsLive.some((s) => Object.values(pipelines).some((ids) => ids.includes(s.id))) && withLive.some((p) => p.watch)) for (const [name, ids] of Object.entries(pipelines)) if (repairs({ pipelines, stages }, name) && !ids.some((id) => stages[id]?.deploys)) errors.push(`pipelines.${name}: another path puts its change live, and a product is watched, so the path of a repair needs such a stage too`);
  for (const p of Object.values(products)) if (p.watch && !Object.keys(pipelines).some((name) => repairs({ pipelines, stages }, name))) errors.push(`products/${p.id}.yaml: watch needs a pipeline that begins with a stage with the gate repeats-fault, or nobody could repair what is found`);
  const allow_hosts = list("factory.yaml allow_hosts", f.allow_hosts);
  if (errors.length) throw new DefinitionError(`${root}:\n  ${errors.join("\n  ")}`);
  const definition: Definition = { name: f.name ?? "factory", limits: limits as Definition["limits"], pipelines, stages, roles, tools, allow_hosts, github, products, features, knowledge };
  return { definition, version: hashOf(definition) };
}
