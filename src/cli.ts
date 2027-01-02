#!/usr/bin/env node
import { execFile } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { parse } from "yaml";
import { DefinitionError, loadDefinition, warningsOf } from "./engine/definition.ts";
import { serve } from "./engine/engine.ts";
import { inUse, statusOf, toRead } from "./engine/status.ts";
import { Store } from "./engine/store.ts";
import { productFile } from "./engine/mapped.ts";
import { MAP, readSurvey, refusal } from "./engine/survey.ts";
import { checkApp, makeApp } from "./git-host/app-setup.ts";
import { GitHub, readApp } from "./git-host/github.ts";
import { Effects, PullRequests } from "./git-host/pull-requests.ts";
import { clusterDatabase, clusterDown, clusterName, clusterPage, clusterUp, clusterVault, own } from "./cluster.ts";
import { Keys } from "./access.ts";
import { accessFrom, mcpFrom } from "./public.ts";
import { web } from "./web/server.ts";
import { DATABASE, down, gatewayHost, up } from "./local.ts";
import { LiveReleases } from "./releases/releases.ts";
import { newProduct } from "./new.ts";
import { LocalBranches } from "./runner/branch.ts";
import { changeChecks } from "./runner/checks.ts";
import { approveTools } from "./tools.ts";
import { costReader } from "./costs/reader.ts";
import { undoneReader } from "./undone/reader.ts";
import { askedFor, featureFor } from "./requests/asks.ts";
import { asking, requests } from "./requests/loop.ts";
import { Requests } from "./requests/store.ts";
import { messenger, type Channel } from "./messages/messages.ts";
import { slackOf } from "./messages/slack.ts";
import { titleOf, type Report } from "./faults/clean.ts";
import { CannotStart, hindrance, startFault } from "./faults/start.ts";
import { Faults, type Silence } from "./faults/store.ts";
import { watcher } from "./faults/watcher.ts";
import { previews } from "./previews/loop.ts";
import { tellProxy } from "./previews/proxy.ts";
import { Repos } from "./runner/git.ts";
import { Home } from "./runner/home.ts";
import { LiteLLM } from "./runner/litellm.ts";
import { keyState } from "./runner/key-state.ts";
import { Loans } from "./runner/loans.ts";
import { testKeys } from "./test-keys.ts";
import { keysOff } from "./engine/keys.ts";
import { OpenBao, openVault, vaultKind } from "./runner/vault.ts";
import { ask, askSecret } from "./ask.ts";
import { accept as acceptRole, printOf, unmeasured } from "./trials/accepted.ts";
import { beforehand, inWords, judged, prepare } from "./trials/trial.ts";
import { Runner, sandboxChecks, type Parts } from "./runner/runner.ts";
import { OpenSandbox } from "./runner/sandbox.ts";
import { sourceCheck } from "./runner/sources.ts";
import { reviewBench } from "./review-bench.ts";
import { firstRun } from "./first-run.ts";
import { hashOf } from "./engine/hash.ts";
import type { Definition, SourceCheck } from "./engine/types.ts";
import { FakeAgent, FakeWorld, fakeChecks } from "./fake/fake.ts";
import { publicReport, runAcceptance } from "./quality/accept.mjs";
import { listFeatureIds, loadConfig, loadContract } from "./quality/contract.mjs";
import { designForPeople } from "./quality/design.mjs";
import { forPeople } from "./quality/requirements.mjs";
import { mapInWords } from "./quality/map.mjs";
import { problemsInWords } from "./quality/problems.mjs";
import { reviewFeature } from "./quality/outcome.mjs";
import { posthogClient } from "./quality/posthog.mjs";
import { coverageErrors, loadScenarios } from "./quality/scenario.mjs";
import { FactoryError } from "./quality/util.mjs";

const HELP = `factory <command>

  validate                                    Check the whole factory folder
  up                                          Start the database, gateway and sandbox service in Docker
  down                                        Stop them. Nothing is deleted
  keys [set NAME | remove NAME]               The keys in the vault: names, versions and dates, never values. "set" asks for the value
  keys --product ID [set NAME --for ADDRESS | remove NAME]
                                              The test keys of a product. An approved plan can use one at its address, outside of the sandbox
  tools [--approve]                           Compare the tools of your MCP servers with the approved ones, or approve them
  cluster up|down [--context NAME]            The same in a Kubernetes cluster, with the engine always on (default: orbstack)
  first-run [--request TEXT]                  One guided run, on demo/ or on the folder of --root. Asks before each step
  review-bench [--models A,B] [--max-usd 5]   Let models review changes with known mistakes, and compare them
  github-app [--org NAME]                     Make the factory's own GitHub app, or check where it can work
  messages [--test]                           The last messages to you in Slack. --test sends one now
  messages --tell WORDS --note TITLE --detail TEXT   Send one message of your own. The server uses it when a deployment failed
  requests [--product ID]                     What people asked for, sorted, the most wanted first
  web                                         Open the page where you read, approve and start runs. With --cluster: the one in the cluster
  start PIPELINE --product ID [--feature ID | --request TEXT]
                                              Queue a run
  faults [start ID] [--product ID]            What broke in the live products. "start" looks for the cause of one, and plans its repair
  serve [--fake]                              Run the engine. --fake uses a pretend agent and costs nothing
  status [RUN]                                What each run is doing, and who it waits for
  events RUN                                  Everything that happened in a run
  show RUN                                    What waits for you, in full, with its evidence
  decide RUN DECISION --by NAME [--note TEXT] [--topic TOPIC] [--choice ID]
                                              Answer what a run is waiting for: approve, pick, changes, retry, override, continue, rollback or stop.
                                              "pick" chooses the problem that --choice names, such as P-1
  stop RUN --by NAME                          Stop a run, whatever it does. What it has already merged or opened stays
  trial start --role ROLE --with FILE --product ID --max-usd N [--times 3] [--tasks RUN,RUN] [--yes]
                                              Repeat old, merged runs with a role as it is and as FILE has it. Says first what it can cost
  trial show [ID]                             What came out, for each task, and the verdict
  trial accept ID --by NAME                   Put the new version into the folder, if the trial accepted it, for you to commit
  product RUN [--write]                       The product file made from the map that you approved in this run. --write puts it
                                              in place of the survey in the factory folder, for you to read and commit
  new ID --title TEXT --repository OWNER/NAME [--starter web-node] [--into FOLDER]
                                              Begin a new product: writes its product file into the factory folder of --root, and its
                                              first code into FOLDER (default: next to this factory). Sends nothing anywhere
  lessons                                     Lessons the factory proposes
  lesson accept|reject ID --by NAME --source PATH
                                              Accepting writes a knowledge file for you to commit
  accept --feature ID --base-url URL          Run a feature's hidden acceptance tests
  outcome [--feature ID] [--today DATE]       Recommend keep, change or remove

  --root DIR   Factory folder (default: examples)
  --cluster    Use the factory in the cluster, for start, faults, status, events, show, decide, stop, product, trial and lessons
  FACTORY_HOME Keys, evidence and copies of repositories (default: ~/.software-factory)
  DATABASE_URL Postgres address (default: the one "up" starts)

Exit codes: 0 done, 1 not met, 2 could not run`;

const { values: o, positionals: [command, a, b] } = parseArgs({ allowPositionals: true, options: Object.fromEntries([..."root product feature by note topic for source base-url detail today choice request org context port models round max-usd tell role with tasks times title repository starter into".split(" ").map((k) => [k, { type: "string" as const }]), ["cluster", { type: "boolean" as const }], ["approve", { type: "boolean" as const }], ["write", { type: "boolean" as const }], ["yes", { type: "boolean" as const }], ["test", { type: "boolean" as const }], ["fake", { type: "boolean" as const }], ["help", { type: "boolean" as const, short: "h" }]]) }) as { values: Record<string, any>; positionals: string[] };
const root = path.resolve(o.root ?? path.join(import.meta.dirname, "../examples"));
const need = (v: unknown, what: string): string => { if (typeof v !== "string" || !v.trim()) throw new FactoryError(`${command} needs ${what}`); return v; };
let database = process.env.DATABASE_URL || DATABASE;
/** For links in messages. In a cluster without a name on the internet there is no address that works everywhere, so there is no link. */
const pageAddress = (): string | null => process.env.FACTORY_PAGE_URL !== undefined ? process.env.FACTORY_PAGE_URL || null : (process.env.FACTORY_PAGE_DOMAIN ? `https://${process.env.FACTORY_PAGE_DOMAIN}` : o.cluster ? null : `http://localhost:${o.port ?? 4400}`);
const today = () => o.today ?? new Date().toISOString().slice(0, 10);

/** Reads the keys from the vault that the command is about: the one in the cluster, or the one on this machine. */
async function openKeys(home: Home) {
  const way = o.cluster && vaultKind(home) === "openbao" ? await clusterVault(home, clusterName(o.context)) : null;
  try { if (way) home.opened = await way.vault.all(); else await openVault(home); } finally { way?.close(); }
}
async function withStore<T>(fn: (s: Store) => Promise<T>): Promise<T> {
  const store = new Store(database);
  try { await store.migrate(); return await fn(store); } finally { await store.close(); }
}
/** A mistyped name must not look like a run in which nothing happened. */
async function known(s: Store, id: string): Promise<string> { if (!(await s.run(id))) throw new FactoryError(`There is no run with the name "${id}". "factory status" shows all of them`); return id; }

const reading = (r: ReturnType<typeof toRead>) => (r.warnings.length + r.remarks.length ? `\nRead this first:\n${[...r.warnings.map((w) => `${w.id}: ${w.detail}`), ...r.remarks.map((x) => `${x.title}${x.proven ? " (proven, but rare)" : ""}\n  ${x.text}`)].map((l) => `- ${l}`).join("\n")}\n` : "");

/** Never stops anything: a person may always change a role without measuring it. */
const hints = (d: Definition) => { for (const h of unmeasured(root, d)) console.log(`Note: ${h}.`); };

const commands: Record<string, () => Promise<void>> = {
  async validate() {
    const { definition, version } = loadDefinition(root);
    loadConfig(root);
    const problems: string[] = [];
    for (const id of Object.keys(definition.features)) problems.push(...coverageErrors(definition.features[id], loadScenarios(root, id)).map((e: string) => `${id}: ${e}`));
    if (problems.length) throw new FactoryError(problems.join("\n"));
    console.log(`OK: ${Object.keys(definition.products).length} products, ${Object.keys(definition.pipelines).length} pipelines, ${definition.knowledge.length} notes. Version ${version.slice(0, 12)}`);
    for (const w of warningsOf(definition)) console.log(`Warning: ${w}`);
    hints(definition);
  },
  async start() {
    const { definition: d } = loadDefinition(root);
    const pipeline = need(a, "a pipeline"), product = need(o.product, "--product");
    if (!Object.hasOwn(d.pipelines, pipeline)) throw new FactoryError(`No pipeline "${pipeline}"`);
    if (!Object.hasOwn(d.products, product)) throw new FactoryError(`No product "${product}"`);
    if (o.feature && d.features[o.feature]?.product !== product) throw new FactoryError(`Product "${product}" has no feature "${o.feature}"`);
    const no = refusal(d, product, pipeline); if (no) throw new FactoryError(no);
    const id = `run-${randomBytes(4).toString("hex")}`;
    if (o.request) { if (o.feature) throw new FactoryError("Use --feature or --request, not both"); o.feature = `request-${id}`; d.features[o.feature] = { id: o.feature, title: need(o.request, "--request"), product }; }
    const plain = loadDefinition(root);
    await withStore(async (s) => {
      const none = await s.noImage(d, product); if (none) throw new FactoryError(none);
      // Research also gets what people asked for, as it does from the page.
      const feature = o.feature || `request-${id}`, more = await featureFor(new Requests(s), d, { id: feature, product, pipeline });
      if (more?.outside) { d.features[feature] = { ...d.features[feature], ...more }; o.feature = feature; }
      const version = hashOf(d); await s.publish(plain.version, plain.definition); await s.saveDefinition(version, d); await s.createRun({ id, definition: version, pipeline, product, feature: o.feature ?? "" }); });
    console.log(id);
  },
  async serve() {
    const store = new Store(database);
    let parts, channel: Channel | null = null, keys: Home | null = null, gateway: LiteLLM | null = null, code: Repos | null = null, show: Parts | null = null, readKeys: Parameters<typeof keyState>[0]["read"] | null = null, sources: SourceCheck = async () => true;
    if (o.fake) {
      const dir = path.resolve(".factory");
      mkdirSync(dir, { recursive: true });
      parts = { agent: new FakeAgent(dir, { slow_ms: 500 }), effector: new FakeWorld(dir), checks: fakeChecks };
    } else {
      const home = keys = new Home(), d = loadDefinition(root).definition, github = process.env.FACTORY_GITHUB ?? d.github, host = new GitHub(home, github), repos = new Repos(home, root, github, async (r) => (readApp(home) && !/:\/\/|^git@/.test(r) ? host.login(r, "read") : null));
      home.prepare(); await openVault(home); await gatewayHost();
      sources = sourceCheck(repos);
      // A wrong setting for messages must not stop the work.
      try { channel = slackOf(home.secrets()); } catch (e) { console.error(`messages: ${(e as Error).message}`); }
      gateway = new LiteLLM(home); code = repos;
      // Test keys are read when they are needed, so a new one works without a restart.
      const vault = keysOff() === null && vaultKind(home) === "openbao" ? new OpenBao(home, "engine") : null, read = vault && ((product: string, name: string) => vault.readTestKey(product, name)); readKeys = read;
      const loans = read && process.env.FACTORY_EXIT_KEY ? new Loans({ home, read, exitKey: process.env.FACTORY_EXIT_KEY }) : undefined;
      const runner = show = { home, repos, gateway, sandboxes: new OpenSandbox(), gatewayHost, ...(loans ? { loans } : {}) };
      const pulls = new PullRequests(host, repos, store.events.bind(store)), releases = new LiveReleases(store, host, repos, home);
      parts = { agent: new Runner(runner), effector: new Effects({ branch: new LocalBranches(repos), "pull-request": pulls, merge: pulls, deploy: releases, rollback: releases }), releases, checks: { ...changeChecks, ...sandboxChecks(runner), "pull-request": pulls.check, "main-branch": pulls.main, "live-version": releases.versionCheck, "live-tests": releases.testCheck } };
    }
    const engine = await serve(database, { store, ...parts, sourceCheck: sources, today });
    // After serve(), because its lock keeps a second engine, and so a second sender, away.
    const sender = channel && messenger({ store, channel, page: pageAddress() });
    const saved = readKeys && keyState({ store, read: readKeys });
    const costs = gateway && costReader({ store, gateway }), asks = gateway && requests({ store, gateway }), merges = code && undoneReader({ store, repos: code });
    const watch = keys && watcher({ store, secrets: () => keys!.secrets(), channel, page: pageAddress() });
    const url = process.env.FACTORY_PREVIEW_URL, key = process.env.FACTORY_PREVIEW_KEY;
    // Like messages: a wrong setting is said, and the work goes on.
    let copies: ReturnType<typeof previews> | null = null;
    if (url && show) try { if (!key) throw new Error("FACTORY_PREVIEW_KEY is missing"); copies = previews({ store, parts: show, url, tell: tellProxy(process.env.FACTORY_PREVIEW_PROXY || "http://127.0.0.1:4501", key) }); } catch (e) { console.error(`previews: ${(e as Error).message}`); }
    console.log(`Engine is running${o.fake ? " with the pretend agent" : ""}. Press Ctrl+C to stop.`);
    await new Promise<void>((r) => { process.once("SIGINT", r); process.once("SIGTERM", r); });
    await saved?.stop(); await copies?.stop(); await asks?.stop(); await watch?.stop(); await merges?.stop(); await costs?.stop(); await sender?.stop(); await engine.stop(); await store.close();
  },
  async up() { const { definition: d, version } = loadDefinition(root); const missing = await up(new Home(), d, console.log, root); await withStore(async (s) => { await s.publish(version, d, missing); await s.setLimits(d.limits); }); hints(d); },
  async web() {
    const home = new Home(), name = process.env.FACTORY_WEB_HOST, open = (url: string) => { console.log(`Open ${url}`); if (process.stdout.isTTY) execFile(process.platform === "darwin" ? "open" : "xdg-open", [url], () => {}); };
    if (!name) { home.prepare(); own(home, "web.key"); }
    // Only in a cluster: there FACTORY_WEB_HOST is set. Without Cloudflare's keys nobody could get in, so the page does not start, and a new pod does not replace the old one.
    const access = name ? accessFrom() : null, keys = access && new Keys(access); if (keys && !(await keys.fresh()).size) throw new FactoryError("Cloudflare's keys could not be read, so nobody could log in");
    const mcp = name ? mcpFrom(process.env, access) : null, key = access ? "" : process.env.FACTORY_WEB_KEY ?? readFileSync(home.key("web.key"), "utf8");
    if (o.cluster) return open(await clusterPage(clusterName(o.context), key));
    const store = new Store(database), port = Number(o.port ?? 4400); await store.migrate();
    const server = web({ store, home, key, login: access && keys && { access, keys }, by: process.env.FACTORY_USER ?? userInfo().username, hosts: ["localhost", "127.0.0.1", ...(name ? name.split(",") : [])], app: path.join(import.meta.dirname, "../ui/dist"), previews: !!process.env.FACTORY_PREVIEW_URL, mcp, page: name ? process.env.FACTORY_PAGE_URL || null : null });
    await new Promise<void>((ok, no) => server.once("error", no).listen(port, name ? "0.0.0.0" : "127.0.0.1", ok));
    if (name) console.log("The page is ready."); else open(`http://localhost:${port}/?key=${key}`);
    await new Promise<void>((r) => { process.once("SIGINT", r); process.once("SIGTERM", r); });
    server.closeAllConnections(); server.close(); await store.close();
  },
  async messages() {
    const home = new Home(); await openKeys(home);
    const slack = slackOf(home.secrets());
    if (!slack) throw new FactoryError(`Messages are off. Set SLACK_BOT_TOKEN and SLACK_CHANNEL, see "Messages" in the README`);
    if (o.test) { await slack.test(pageAddress()); console.log("Sent, and found again in the channel."); return; }
    if (o.tell !== undefined) { await slack.send(`tell/${randomUUID()}`, { head: need(o.tell, "words after --tell"), title: need(o.note, "--note TITLE"), text: need(o.detail, "--detail TEXT"), link: null, pull: null }); console.log("Sent."); return; }
    await withStore(async (s) => { const all = await s.messages(); if (!all.length) console.log("No message yet."); for (const m of all) console.log(`${m.begun_at.toISOString().slice(0, 16).replace("T", " ")} UTC  ${m.run}  ${m.key}  ${m.sent_at ? "sent" : `not sent${m.error ? `: ${m.error}` : ""}`}`); });
  },
  async requests() {
    await withStore(async (s) => {
      const all = (await askedFor(s, new Requests(s), await asking(s))).filter((x) => !o.product || x.product === o.product);
      if (!all.length) console.log(o.product ? `"${o.product}" names no place where requests come from.` : `No product names where requests come from. See "Requests" in the README.`);
      for (const x of all) {
        console.log(x.product);
        for (const f of x.sources) console.log(`  ${f.name}: ${f.read ? `read ${f.read.slice(0, 16).replace("T", " ")} UTC` : "not read yet"}${f.trouble ? `. The last reading failed: ${f.trouble}` : ""}`);
        if (x.unsorted || x.failed) console.log(`  ${x.unsorted} not sorted yet, ${x.failed} could not be sorted${x.stuck ? `. ${x.stuck}` : ""}`);
        if (x.uncompared) console.log(`  New requests were not compared with all others, so some may stand here twice. ${x.uncompared}`);
        for (const g of x.groups.filter((y) => y.open && !y.hidden)) console.log(`  ${String(g.issues.filter((i) => i.open).length).padStart(3)}  ${(g.kind ?? "not sorted").padEnd(10)} ${g.wording}  ${g.issues.slice(0, 8).map((i) => i.name).join(" ")}${g.suggestion ? `  Suggests: ${g.suggestion}` : ""}${g.run ? `  ${g.run}` : ""}${g.built ? `  ${g.built.sure ? "Built already" : "Probably built already"}: ${g.built.run}` : ""}`);
      }
    });
  },
  async "github-app"() {
    const home = new Home(), { definition: d } = loadDefinition(root);
    home.prepare();
    // Without its file the app's key is in the vault. Not looking there would offer to make a second app.
    if (!readApp(home) && existsSync(home.at("vault.key"))) await openKeys(home);
    if (!readApp(home)) { const url = await makeApp(home, d.github, { org: o.org, say: console.log }); console.log(`The app is made and its key is saved.\nNow choose the repositories it may work on:\n  ${url}\nThen run this command again.`); return; }
    if (!(await checkApp(home, d, console.log))) { console.log(`Choose the repositories at ${d.github}/${d.github === "https://github.com" ? "apps" : "github-apps"}/${readApp(home)!.slug}/installations/new`); process.exitCode = 1; }
  },
  async "review-bench"() {
    const home = new Home(), { definition: d } = loadDefinition(root), file = path.join(root, "review-cases.yaml"), role = "reviewer";
    if (!d.roles[role] || !existsSync(file)) throw new FactoryError(`${root} needs roles/reviewer.md and review-cases.yaml`);
    const models: string[] = [...new Set<string>((o.models ?? "z-ai/glm-5.4,openai/gpt-6.2-sol,deepseek/deepseek-v4.1-flash-1214").split(",").map((m: string) => m.trim()).filter(Boolean))], max_usd = Number(o["max-usd"] ?? 5);
    if (!(max_usd > 0)) throw new FactoryError("--max-usd needs a number above zero");
    // "up" looks at the models of all roles, so each candidate is tried before anything is paid.
    const all = structuredClone(d); models.forEach((model, n) => { all.roles[`${role}-${n}`] = { ...d.roles[role]!, model }; });
    await up(home, all, console.log, root);
    const github = process.env.FACTORY_GITHUB ?? d.github, host = new GitHub(home, github), repos = new Repos(home, root, github, async (r) => (readApp(home) && !/:\/\/|^git@/.test(r) ? host.login(r, "read") : null)), gateway = new LiteLLM(home);
    console.log(`Comparing ${models.join(", ")}. This stops when $${max_usd} is spent. If you interrupt it, run it again: finished work is not paid for twice.\n`);
    try { await reviewBench({ home, repos, gateway, sandboxes: new OpenSandbox(), gatewayHost }, d, { file, role, models, round: o.round ?? "1", max_usd, out: path.resolve(".factory/review-bench", new Date().toISOString().slice(0, 16).replace(":", "-")), say: console.log }); } finally { await gateway.close(); }
  },
  async "first-run"() { await firstRun(o.request, database, o.root && root); },
  async cluster() {
    const name = clusterName(o.context);
    if (a === "up") {
      const home = new Home(), { definition: d, version } = loadDefinition(root);
      const missing = await clusterUp(home, d, name, console.log, root);
      const way = await clusterDatabase(home, name), s = new Store(way.url);
      try { await s.migrate(); await s.publish(version, d, missing); await s.setLimits(d.limits); } finally { await s.close(); way.close(); }
      hints(d);
      console.log(`Your factory page:\n  ${await clusterPage(name, readFileSync(home.at("web.key"), "utf8"))}`);
    }
    else if (a === "down") { clusterDown(name); console.log("Stopped. The database and the evidence stay."); }
    else throw new FactoryError("Use: cluster up|down");
  },
  async keys() {
    const home = new Home();
    if (vaultKind(home) === "file") throw new FactoryError(`This factory reads its keys from ${home.at("secrets.env")}. To use the vault: FACTORY_VAULT=openbao factory ${o.cluster ? "cluster up" : "up"}`);
    const way = o.cluster ? await clusterVault(home, clusterName(o.context)) : null, vault = way?.vault ?? new OpenBao(home, "admin");
    try {
      if (o.product !== undefined || o.for !== undefined) { let definition = null; try { definition = loadDefinition(root).definition; } catch { /* only used for a note and for the product's registries */ } return await testKeys({ home, vault, definition, product: need(o.product, "--product ID"), what: a, name: b, address: o.for, say: console.log }); }
      if (!a) for (const name of await vault.names()) { const k = await vault.read(name); console.log(k ? `${name.padEnd(28)} version ${k.version}, ${k.at.slice(0, 16).replace("T", " ")} UTC` : `${name.padEnd(28)} removed`); }
      else if (a === "set") { const name = need(b, "a name"); await vault.write(name, await askSecret(`Value of ${name} (not shown): `)); console.log(`Saved. It is used after the next "factory ${o.cluster ? "cluster up" : "up"}".`); }
      else if (a === "remove") { const name = need(b, "a name"); if (!(await vault.read(name))) throw new FactoryError(`The vault has no value for ${name}`); await vault.remove(name); console.log(`Removed. It stops being used after the next "factory ${o.cluster ? "cluster up" : "up"}".`); }
      else throw new FactoryError("Use: keys, keys set NAME or keys remove NAME");
    } finally { way?.close(); }
  },
  async tools() {
    const home = new Home(); await openKeys(home);
    if (!(await approveTools(home, loadDefinition(root).definition, root, o.approve === true, console.log))) process.exitCode = 1;
  },
  async down() { down(new Home()); },
  async show() {
    const run = need(a, "a run"), home = new Home();
    await withStore(async (s) => {
      const events = await s.events(await known(s, run)), waiting = statusOf(events).waiting, made = events.filter((e) => e.type === "agent.finished");
      if (waiting.length === 0) console.log(`Nothing waits for you. The run is ${statusOf(events).state}.`);
      // What a person told the surveyor, from the version of the factory that the run started with.
      const told = async () => { const r = (await s.run(await known(s, run)))!; return (await s.definition(r.definition)).products[r.product]?.survey?.about; };
      for (const w of waiting) {
        const event = made.findLast((e) => (e.data.artifact as any)?.hash === w.artifact), body = (event?.data.artifact as any)?.body;
        console.log(`${w.reason}\nVersion ${w.artifact.slice(0, 12)}. Answer: ${w.allowed.join(", ")}\n`);
        const parts = body?.versions || !body ? made.filter((e) => (e.data.artifact as any)?.body.patch) : [];
        for (const p of parts.slice(-5)) { const b = (p.data.artifact as any).body; console.log(`${p.data.component}, version ${b.version}\n${b.summary}\n${reading(toRead(events, (p.data.artifact as any).hash))}\n${b.patch}`); }
        const type = (event?.data.artifact as any)?.type; if (body && !body.versions) console.log(`${type === "problems" ? problemsInWords(body) : type === "design" ? designForPeople(body) : type === MAP ? mapInWords(body, await told()) : body.acceptance ? forPeople(body) : body.document ?? JSON.stringify(body, null, 2)}\n${reading(toRead(events, w.artifact))}`);
      }
      const files = events.flatMap((e) => [...((e.data.evidence ?? []) as any[]), ...((e.data.results ?? []) as any[]).flatMap((r) => r.evidence ?? [])]);
      if (files.length) console.log(`\nEvidence${o.cluster ? ", in the cluster. Read it with: factory web --cluster" : ""}:\n${[...new Map(files.map((f) => [f.path, f])).values()].map((f) => `  ${o.cluster ? f.path : home.at(f.path)}  ${f.sha256.slice(0, 12)}`).join("\n")}`);
    });
  },
  async product() {
    const id = need(a, "a run");
    await withStore(async (s) => {
      const run = (await s.run(await known(s, id)))!, events = await s.events(id), made = events.flatMap((e) => (e.type === "agent.finished" && (e.data.artifact as any)?.type === MAP ? [e.data.artifact as any] : []));
      if (!made.length) throw new FactoryError(`The run "${id}" has made no map of a product`);
      // Only the version that a person said yes to. A newer one that waits, or one that was sent back, does not count.
      const yes = events.findLast((e) => e.type === "decision.made" && e.data.decision === "approve" && made.some((m) => m.hash === e.data.artifact)), map = yes && made.find((m) => m.hash === yes.data.artifact);
      if (!map) throw new FactoryError(`Nobody has approved the map of the run "${id}" yet. Read it with "factory show ${id}"`);
      const product = (await s.definition(run.definition)).products[run.product]!, text = productFile(product, map.body, `run ${id}, version ${map.hash.slice(0, 12)}`);
      const file = ["yaml", "yml"].map((x) => `products/${product.id}.${x}`).find((f) => existsSync(path.join(root, f))) ?? `products/${product.id}.yaml`;
      // The whole folder, as it would be with this file. Another path may need more than a map can tell, such as what research may read.
      let missing = ""; try { loadDefinition(root, { [file]: text }); } catch (e) { if (!(e instanceof DefinitionError)) throw e; missing = e.message; }
      if (!o.write) process.stdout.write(text);
      else {
        // The folder that holds the survey, and the same survey. Anything else could be work of a person.
        const old = existsSync(path.join(root, file)) ? parse(readFileSync(path.join(root, file), "utf8")) : null;
        if (!old?.survey) throw new FactoryError(`${path.join(root, file)} ${old ? "has no survey any more, so it is not replaced" : "does not exist. Name the folder of your factory with --root"}. Without --write, the file is only printed`);
        if (hashOf({ survey: readSurvey(file, old, [])!.survey, requests: old.requests }) !== hashOf({ survey: product.survey, requests: product.requests })) throw new FactoryError(`The survey or the requests in ${path.join(root, file)} changed since this run started, so the file is not replaced. Map the product again, or print the file without --write`);
        writeFileSync(path.join(root, file), text); console.log(`Wrote ${path.relative(process.cwd(), path.join(root, file))}. Read it, then commit it.`);
      }
      if (missing) { console.error(`\nThis factory does not accept the file yet. A person has to add what the map cannot tell:\n${missing}`); process.exitCode = 1; }
    });
  },
  async new() {
    // The examples are not a place for a real product.
    if (!o.root) throw new FactoryError("new needs --root, the folder of your factory");
    console.log(newProduct({ root, id: need(a, "an id"), title: need(o.title, "--title"), repository: need(o.repository, "--repository OWNER/NAME"), starter: o.starter, into: o.into }));
  },
  async status() {
    await withStore(async (s) => {
      if (a) await known(s, a);
      if (!a) console.log(`${inUse(await s.usage())}\n`);
      for (const run of await s.runs()) {
        if (a && run.id !== a) continue;
        const st = statusOf(await s.events(run.id), await s.counted(run.id));
        console.log(`${run.id}  ${st.stopping ? "stopping" : st.state}  ${run.pipeline} on ${run.product}${run.feature ? ` (${run.feature})` : ""}  $${st.cost_usd.toFixed(2)}${st.cost_open ? " or more" : ""}${st.detail ? `  ${st.detail}` : ""}`);
        for (const w of st.outside) console.log(`    Waiting: ${w}`);
        for (const w of st.waiting) console.log(`    ${w.reason}\n    Topic ${w.topic}${w.artifact ? `, version ${w.artifact.slice(0, 12)}` : ""}. Answer: ${w.allowed.join(", ")}`);
      }
    });
  },
  async faults() {
    await withStore(async (s) => {
      if (a === "start") { const id = await startFault(s, need(b, "a fault")).catch((e) => { throw e instanceof CannotStart ? new FactoryError(e.message) : e; }); return console.log(id); }
      if (a) throw new FactoryError("Use: faults or faults start ID");
      const f = new Faults(s), all = await f.list(o.product ?? null); for (const r of await f.readings()) if (r.trouble) console.log(`${r.product}: new faults may be missing. ${r.trouble}\n`);
      if (!all.length) console.log("No fault is known.");
      // The message is left out. Visitors can have written it, and a terminal follows some of the signs in a text.
      for (const x of all) { const no = ["open", "back"].includes(x.state) ? hindrance(x) : null; console.log(`${x.id}  ${{ open: "open", started: "in work", merged: "fix merged", fixed: "fixed", back: "came back", down: "does not answer", closed: "closed" }[x.state]}  ${x.product}  ${x.source === "health" ? (x.body as Silence).component : titleOf(x.body as Report)}  ${x.source === "health" ? "" : `${x.events} times, ${x.users} people, `}last ${x.last_seen.toISOString().slice(0, 16).replace("T", " ")} UTC${x.run ? `  ${x.run}` : ""}${no ? `\n    ${no}` : ""}`); }
    });
  },
  async events() { await withStore(async (s) => { for (const e of await s.events(await known(s, need(a, "a run")))) console.log(`${e.at.toISOString()}  ${e.type.padEnd(17)} ${e.key}`); }); },
  async decide() {
    const run = need(a, "a run"), decision = need(b, "a decision"), by = need(o.by, "--by");
    await withStore(async (s) => {
      const waiting = statusOf(await s.events(await known(s, run))).waiting.filter((w) => !o.topic || w.topic === o.topic);
      if (waiting.length !== 1) throw new FactoryError(waiting.length ? `The run waits for ${waiting.length} answers. Choose one with --topic:\n  ${waiting.map((w) => w.topic).join("\n  ")}` : "The run is not waiting for an answer");
      const w = waiting[0]!;
      if (!w.allowed.includes(decision)) throw new FactoryError(`Choose one of: ${w.allowed.join(", ")}`);
      if (decision === "changes") need(o.note, "--note, saying what to change");
      if (decision === "pick" && !w.choices?.includes(need(o.choice, "--choice"))) throw new FactoryError(`Choose one of: ${(w.choices ?? []).join(", ")}`);
      await s.addDecision(run, w.topic, w.workflow, { id: randomUUID(), decision, artifact: w.artifact, by, note: o.note ?? "", ...(decision === "pick" ? { choice: o.choice } : {}) });
      console.log(`Saved: ${decision}${decision === "pick" ? ` ${o.choice}` : ""}, by ${by}`);
    });
  },
  async stop() {
    const run = need(a, "a run"), by = need(o.by, "--by");
    await withStore(async (s) => {
      if (!(await s.askStop(await known(s, run), by))) throw new FactoryError(`The run has ended already: ${statusOf(await s.events(run)).state}`);
      console.log(`Saved. The engine ends what is going on, and nothing new begins. "factory status ${run}" says when it has stopped.`);
    });
  },
  async trial() {
    if (a === "start") {
      const file = path.resolve(need(o.with, "--with, the file with the new version of the role")), max_usd = Number(need(o["max-usd"], "--max-usd")), times = Number(o.times ?? 3);
      if (!existsSync(file)) throw new FactoryError(`There is no file ${file}`);
      if (!(max_usd > 0 && Number.isFinite(max_usd))) throw new FactoryError("--max-usd needs a number above zero");
      if (!(Number.isInteger(times) && times >= 1 && times <= 20)) throw new FactoryError("--times needs a whole number from 1 to 20");
      await withStore(async (s) => {
        const p = await prepare(s, { root, role: need(o.role, "--role"), file, product: need(o.product, "--product"), max_usd, times, tasks: [...new Set<string>((o.tasks ?? "").split(",").map((x: string) => x.trim()).filter(Boolean))] });
        console.log(`${beforehand(p)}\n`);
        if (!o.yes && (await ask('Type "yes" to start it: ')).toLowerCase() !== "yes") throw new FactoryError("Nothing was started. Answer yes, or add --yes");
        await s.createTrial(p.trial, p.runs); console.log(`${p.trial.id}\nSee it with: factory trial show ${p.trial.id}`);
      });
    } else if (a === "show") await withStore(async (s) => {
      const all = await judged(s, b); if (!all.length) { if (b) throw new FactoryError(`There is no trial "${b}"`); console.log("No trial yet."); }
      console.log(all.map(inWords).join("\n\n"));
    });
    else if (a === "accept") {
      const id = need(b, "a trial"), by = need(o.by, "--by");
      await withStore(async (s) => {
        const x = (await judged(s, id))[0]; if (!x) throw new FactoryError(`There is no trial "${id}"`);
        if (x.verdict.result !== "accepted") throw new FactoryError(`The trial did not accept the new version: ${x.verdict.reason}`);
        const { role, text } = x.trial, file = path.join(root, "roles", `${role}.md`), here = loadDefinition(root).definition.roles[role], print = here && printOf(here);
        // Somebody may have changed the role in the meantime. That work is not overwritten, and it was not measured.
        if (print !== x.trial.now && print !== x.trial.new) throw new FactoryError(`The role ${role} in ${root} is neither the old nor the new version of this trial, so it was not measured`);
        if (print !== x.trial.new) writeFileSync(file, text);
        acceptRole(root, role, { print: x.trial.new, trial: id, by, at: new Date().toISOString() });
        console.log(`Wrote ${path.relative(process.cwd(), file)} and ${path.relative(process.cwd(), path.join(root, "trials.json"))}. Commit both. New runs use it once the folder is in force.`);
      });
    } else throw new FactoryError("Use: trial start, trial show [ID] or trial accept ID");
  },
  async lessons() { await withStore(async (s) => { for (const l of await s.lessons("proposed")) console.log(`${l.id}  ${l.product}${l.component ? `/${l.component}` : ""}  ${l.text}  (from ${l.evidence.run})`); }); },
  async lesson() {
    const id = need(b, "a lesson id"), by = need(o.by, "--by");
    if (a !== "accept" && a !== "reject") throw new FactoryError("Use: lesson accept|reject ID");
    await withStore(async (s) => {
      const l = (await s.lessons("proposed")).find((x) => x.id === id);
      if (!l) throw new FactoryError(`No open lesson "${id}"`);
      if (a === "accept") {
        const source = need(o.source, "--source, the file that backs this up");
        const dir = path.join(root, "knowledge", l.product), file = path.join(dir, `lesson-${id}.md`);
        if (existsSync(file)) throw new FactoryError(`${file} already exists`);
        mkdirSync(dir, { recursive: true });
        writeFileSync(file, `---\nkind: lesson\ncomponents: ${JSON.stringify(l.component ? [l.component] : [])}\nsources: ${JSON.stringify([{ path: source }])}\naccepted_by: ${JSON.stringify(by)}\n---\n${l.text}\n`);
        console.log(`Wrote ${path.relative(process.cwd(), file)}. Edit it, then commit it. Agents see it from the next run.`);
      }
      await s.decideLesson(id, a === "accept" ? "accepted" : "rejected", by);
    });
  },
  async accept() {
    const id = need(o.feature, "--feature"), report = await runAcceptance({ root, contract: loadContract(root, id), baseUrl: need(o["base-url"], "--base-url"), allowedHosts: loadConfig(root).preview.allowed_hosts, env: process.env });
    if (o.detail) writeFileSync(o.detail, JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
    console.log(publicReport(report).markdown);
    process.exitCode = report.passed ? 0 : 1;
  },
  async outcome() {
    const { posthog } = loadConfig(root);
    let client: any;
    const query = (...q: any[]) => (client ??= posthogClient({ host: posthog.host, projectId: posthog.project_id, apiKey: process.env.POSTHOG_API_KEY } as any))(...q);
    for (const id of o.feature ? [o.feature] : listFeatureIds(root)) {
      const r: any = await reviewFeature(loadContract(root, id), { today: today(), query });
      console.log(`${id}: ${r.recommendation ? `${r.recommendation.result}. ${r.recommendation.reason}` : r.reason}`);
    }
  },
};
try {
  if (o.help || !command) console.log(HELP);
  else if (!Object.hasOwn(commands, command)) throw new FactoryError(`Unknown command "${command}"\n\n${HELP}`);
  else {
    const way = o.cluster && !["cluster", "web", "keys", "tools", "new"].includes(command) ? await clusterDatabase(new Home(), clusterName(o.context)) : null;
    if (way) database = way.url;
    try { await commands[command]!(); } finally { way?.close(); }
  }
} catch (e) {
  console.error(e instanceof FactoryError || e instanceof DefinitionError ? e.message : e);
  process.exitCode = 2;
}
