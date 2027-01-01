import { createHash, randomBytes } from "node:crypto";
import { AgentError } from "../engine/types.ts";
import type { Agent, AgentInput, AgentResult, Body, Check, Component, Evidence, KeyUse } from "../engine/types.ts";
import { ranNothing, sandboxEnv } from "./checks.ts";
import { spellings } from "../exit-keys.ts";
import type { ModelGateway, Pass } from "./gateway.ts";
import type { Repos } from "./git.ts";
import { HARNESS } from "./harness.ts";
import { hiddenTests } from "./hidden.ts";
import type { Home } from "./home.ts";
import { labelOf } from "./label.ts";
import { installed, packagesCheck, unpack, withPackages, PackageError, type Installed } from "./packages.ts";
import { writePrompt } from "./prompt.ts";
import { keyEnv, keyFiles, type Loan, type Loans } from "./loans.ts";
import { sourcesCheck } from "./research.ts";
import { attachTests, readFindings, reviewCheck, tryScript } from "./review.ts";
import type { Box, Sandboxes } from "./sandbox.ts";
import { securityScan } from "./scan.ts";

export { labelOf };
export interface Parts { home: Home; repos: Repos; gateway: ModelGateway; sandboxes: Sandboxes; /** Lends test keys to the way out. Only where sandboxes reach the internet through it. */ loans?: Loans; /** Finds the gateway's address as sandboxes see it. */ gatewayHost: () => Promise<string>; pollMs?: number; crash?: (point: string) => void; }

/** What a gate says when only the main branch moved on. */
export const BEHIND = "the main branch has moved on, and this change must be up to date before it can be merged";

interface Result { body: Body | null; failure: string; cost_usd: number; evidence: Evidence[]; }
interface Memory { /** The commit each component started from. */ start: Record<string, string>; result?: Result; }
function finish(r: Result): AgentResult { if (!r.body) throw new AgentError(r.failure, r.cost_usd, r.evidence); return { body: r.body, cost_usd: r.cost_usd, evidence: r.evidence }; }
/** The closing message of a harness that reports in JSON lines. */
const lastWords = (talk: string | null): string => { try { return String(JSON.parse((talk ?? "").trim().split("\n").at(-1)!).result ?? "").slice(0, 400); } catch { return ""; } };
/** The ids of the model's answers in a conversation. Messages that the harness made up itself have other ids. */
export const answersIn = (talk: string | null): string[] => [...new Set((talk ?? "").split("\n").flatMap((line) => { try { const m = JSON.parse(line); return m.type === "assistant" && String(m.message?.id).startsWith("msg_") ? [m.message.id as string] : []; } catch { return []; } }))];
export const quote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;
/** The list of requests with a test key, for the evidence of a run. */
export const KEY_LOG = "key-requests.json";
/** Refuses work that needs a key where no key can be lent. Without it the sandbox would wait for answers that never come. */
const lender = (p: Parts): Loans => { if (!p.loans) throw new Error("the plan uses a test key, but this factory cannot lend one"); return p.loans; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const folder = (id: string, c: Component) => `/work/${id}${c.path === "." ? "" : `/${c.path}`}`;

/** For a sandbox whose work has a key: where it is added, and under which name it was lent. */
const lentTo = (id: string, uses: KeyUse[]) => (uses.length ? { keys: { id, hosts: uses.map((u) => u.host) } } : {});
const holds = (text: string, values: string[]) => values.some((v) => spellings(v).some((s) => text.includes(s.toString("latin1"))));

/** The new packages that the approved plan names for this component in this phase. */
const packagesOf = (i: AgentInput): string[] => (i.review ? [] : (i.phase?.changes.find((c) => c.component === i.component)?.packages ?? []).map((x) => x.name));

/** Puts the files of a component in /work/ID as a new repository with one commit, applies earlier work on top, and adds its packages. */
export async function place(box: Box, repos: Repos, id: string, c: Component, commit: string, patch: string | null, packages: Installed | null = null) {
  await box.write({ [`/task/${id}.tgz`]: await repos.files(c, commit), ...(patch ? { [`/task/${id}.patch`]: patch } : {}) });
  const git = "git -c user.name=factory -c user.email=factory@localhost -c core.autocrlf=false";
  const r = await box.run(`set -e; mkdir -p /work/${id}; cd /work/${id}; tar -xzf /task/${id}.tgz; rm /task/${id}.tgz; git init -q; git config user.name factory; git config user.email factory@localhost; git add -A -f; ${git} commit -q --allow-empty -m base; git rev-parse HEAD > /task/${id}.base${patch ? `; git apply --whitespace=nowarn /task/${id}.patch; rm /task/${id}.patch` : ""}`, { seconds: 300 });
  if (r.code !== 0) throw new Error(`could not place the code of ${id}: ${r.output.slice(0, 400)}`);
  await unpack(box, folder(id, c), packages);
}

/**
 * Runs one attempt of an agent in its own sandbox. The sandbox is found again by its label, so
 * an engine that was killed waits for the work already going on and does not pay for it twice.
 */
export class Runner implements Agent {
  private p: Parts;
  constructor(p: Parts) { this.p = p; }

  async work(i: AgentInput): Promise<AgentResult> {
    const { home, gateway, sandboxes } = this.p, label = labelOf(i.key), role = i.settings;
    const known = home.recall<Memory>(label);
    // An engine that was killed right after it saved the result has left the sandbox open.
    if (known?.result) { await (await sandboxes.find(label))?.close(); this.p.crash?.(`sandbox closed ${i.key}`); return finish(known.result); }
    const up = i.review ? null : await this.upToDate(i);
    if (up) { home.remember(label, { start: {}, result: up }); return finish(up); }
    const uses = i.component && !i.review ? i.keys ?? [] : [], loan = uses.length ? await lender(this.p).lend(label, i.product.id, uses, !!known) : null;
    try { return await this.attempt(i, label, loan); } finally { await loan?.end(); }
  }
  private async attempt(i: AgentInput, label: string, loan: Loan | null): Promise<AgentResult> {
    const { gateway } = this.p, role = i.settings;
    const pass = await gateway.open(label, { run: i.run, product: i.product.id, stage: i.stage, role: i.role }, role, i.product.research && { repositories: i.product.research.repositories, web: i.output === "problems" && i.product.research.web === true });
    let box: Box;
    // The next attempt has another label, so nobody would find this key again.
    try { box = await this.begin(i, label, pass, loan); } catch (e) { await gateway.revoke(label).catch(() => {}); throw e; }
    return this.follow(i, label, pass, box, loan);
  }

  /** Puts the work into a sandbox and starts the agent. Finds both again when the engine was restarted. */
  private async begin(i: AgentInput, label: string, pass: Pass, loan: Loan | null): Promise<Box> {
    const { home, repos, gateway, sandboxes } = this.p, uses = loan ? i.keys! : [], role = i.settings, harness = HARNESS[role.harness]!;
    let box = await sandboxes.find(label);
    if (box && (await box.read("/task/ready")) === null) { await box.close(); box = null; }
    const wanted = i.component ? [i.component] : Object.keys(i.product.components);
    // Whoever writes hidden tests should be able to start the product and look how it answers today.
    const works = i.component ?? (i.output === "requirements" && wanted.length === 1 ? wanted[0]! : null);
    if (!box) {
      // Everything that needs the package registry comes first, in a sandbox of its own, so an attempt never has two of them open.
      const start: Record<string, string> = {}, parts: { id: string; c: Component; patch: string | null; packages: Installed | null }[] = [], names = packagesOf(i);
      for (const id of wanted) {
        const c = i.product.components[id]!, earlier = i.component ? (i.previous?.body as { base?: string; patch?: string } | undefined) : undefined;
        // A repair starts from the newest main branch, so work does not fall behind while it waits.
        const head = start[id] = i.review?.base ?? await repos.head(c);
        if (!i.component) { parts.push({ id, c, patch: null, packages: works ? await installed(this.p, id, c, head, null) : null }); continue; }
        if (i.review) { parts.push({ id, c, patch: i.review.patch, packages: await installed(this.p, id, c, head, i.review.patch) }); continue; }
        const moved = earlier?.patch && earlier.base && earlier.base !== head ? await repos.move(c, earlier.base, earlier.patch, head) : null;
        const made = await withPackages(this.p, i.run, id, c, head, names, moved ?? (earlier?.patch ? { patch: earlier.patch, conflicts: [] } : null));
        if (made.conflicts.length) i = { ...i, feedback: `${i.feedback ?? ""}\nThe main branch changed the same lines. Resolve the conflict marks (<<<<<<<, =======, >>>>>>>) in: ${made.conflicts.join(", ")}. Keep what both sides wanted.` };
        if (made.note) i = { ...i, feedback: `${i.feedback ?? ""}\n${made.note}` };
        // The approved packages and no others, even if the earlier work lists more: that is what the agent has to repair.
        parts.push({ id, c, patch: made.patch, packages: c.packages ? await installed(this.p, id, c, head, (await withPackages(this.p, i.run, id, c, head, names, null)).patch) : null });
      }
      const host = await this.p.gatewayHost(), first = i.product.components[wanted[0]!]!, image = (works && first.image) || harness.image, way = gateway.way(host);
      box = await sandboxes.create(label, { image, seconds: Math.ceil(role.minutes * 60) + 900, gateway: { host, ports: way.ports }, hosts: i.allow_hosts, ...lentTo(label, uses) }); loan?.moved();
      this.p.crash?.(`sandbox created ${i.key}`);
      // A failure while the code is put in place must not leave the sandbox running: the next attempt has another label and would not find it.
      try {
      for (const x of parts) await place(box, repos, x.id, x.c, start[x.id]!, x.patch, x.packages);
      const job = { role, models: way.models, tools: way.tools, key: pass.key, pass: pass.tools };
      const at = works ? folder(works, i.product.components[works]!) : "/work", setup = works ? i.product.components[works]!.commands.setup : undefined;
      await box.write({
        ...harness.files(job), ...(uses.length ? keyFiles(lender(this.p).exitKey) : {}), "/task/prompt.md": writePrompt(i), ...(i.review ? { "/task/change.patch": i.review.patch, "/task/try": tryScript(at, i.product.components[i.component!]!) } : {}), ...(!i.component && i.previous ? { "/task/previous.json": JSON.stringify(i.previous.body, null, 2) } : {}), "/task/env.json": JSON.stringify(harness.env(job)),
        // Starts once, however often it is called. The key needs a moment to reach the gateway.
        "/task/run.sh": `mkdir /task/started 2>/dev/null || exit 0
mkdir -p /task/out; cd ${quote(at)}
for n in $(seq 40); do [ "$(curl -s -m 5 -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $ANTHROPIC_AUTH_TOKEN" "${job.models}/v1/models")" = 401 ] || break; sleep 0.5; done
${setup ? `(${setup}) > /task/setup.txt 2>&1 || { echo setup > /task/exit; exit; }\n` : ""}timeout -k 10 ${Math.ceil(role.minutes * 60)} ${harness.command(job)} > /task/conversation.jsonl 2> /task/errors.txt
echo $? > /task/exit.new; mv /task/exit.new /task/exit
`,
      });
      home.remember(label, { start });
      await box.write({ "/task/ready": "yes" });
      } catch (e) { await box.close().catch(() => {}); throw e; }
      this.p.crash?.(`sandbox ready ${i.key}`);
    }
    await box.start("sh /task/run.sh", { ...(works ? sandboxEnv(i.product.components[works]!) : {}), ...keyEnv(uses), ...JSON.parse((await box.read("/task/env.json"))!) });
    this.p.crash?.(`agent started ${i.key}`);
    return box;
  }

  /** Waits for the agent, then collects its work and its cost, and closes the key and the sandbox. */
  private async follow(i: AgentInput, label: string, pass: Pass, box: Box, loan: Loan | null): Promise<AgentResult> {
    const { home, gateway } = this.p, role = i.settings;
    let failure = "", cut = false;
    const end = Date.now() + (role.minutes * 60 + 600) * 1000;
    for (let n = 0; ; n++) {
      const exit = (await box.read("/task/exit"))?.trim();
      if (exit !== undefined) {
        cut = exit === "124" || exit === "137";
        if (exit === "setup") failure = `the setup command failed: ${(await box.read("/task/setup.txt"))?.slice(-1500)}`;
        else if (cut) failure = `the agent did not finish in ${role.minutes} minutes`;
        else if (exit !== "0") failure = `the agent stopped with an error (${exit})`;
        break;
      }
      // The gateway already refuses further calls. This only stops an agent that keeps asking.
      if (n % 5 === 4) {
        const { usd, calls } = await gateway.spent(label), trouble = await gateway.trouble(label);
        if (usd >= role.budget_usd) { cut = true; failure = `the budget of $${role.budget_usd} for one attempt is used up`; break; }
        if (calls >= 3 && usd === 0) { cut = true; failure = `the gateway counts no cost for ${role.model}, so the budget cannot be enforced`; break; }
        if (trouble) { cut = true; failure = trouble; break; }
      }
      if (Date.now() > end) { cut = true; failure = "the sandbox did not answer in time"; break; }
      await sleep(this.p.pollMs ?? 1000);
    }

    // The key goes back before anything of the sandbox is read, and its value is kept out of all that is saved, should it ever have got there.
    const lent = await loan?.end(), { start } = home.recall<Memory>(label)!, evidence: Evidence[] = [], hide = [pass.key, ...(pass.tools ? [pass.tools] : []), ...(lent?.hide ?? [])];
    const talk = await box.read("/task/conversation.jsonl"), errors = await box.read("/task/errors.txt");
    if (talk) evidence.push(home.save(i.key, "conversation.jsonl", talk, hide));
    if (errors) evidence.push(home.save(i.key, "errors.txt", errors, hide));
    if (lent) evidence.push(home.save(i.key, KEY_LOG, lent.log, lent.hide));
    let body: Body | null = null;
    if (!failure) try { body = i.component && !i.review ? await this.change(box, i.component, start[i.component]!, packagesOf(i)) : this.document(await box.read("/task/out/result.json")); if (i.review) await attachTests(body, box); /* The check reads the same files, whatever the agent says it read. */ if (i.output === "problems") body = { ...body, code: start }; } catch (e) { failure = (e as Error).message; }
    if (lent && body && holds(JSON.stringify(body), lent.hide)) { body = null; failure = "the change holds the value of a test key, so it was not kept"; }
    // A reviewer saves as it goes. What it has when it is cut off is worth reading, and it is marked as cut off below.
    if (failure && i.review) try { body = this.document(await box.read("/task/out/result.json")); readFindings(body); await attachTests(body, box); } catch { body = null; }
    if (body?.patch) evidence.push(home.save(i.key, "change.patch", body.patch as string));
    const cost_usd = await gateway.finalSpend(label, answersIn(talk), cut);
    // Some gateways refuse in a way that makes the agent stop by itself, before the loop above notices.
    if (failure.startsWith("the agent stopped")) failure = cost_usd >= role.budget_usd ? `the budget of $${role.budget_usd} for one attempt is used up` : `${failure}. ${(await gateway.trouble(label)) ?? lastWords(talk)}`;
    // Always written here, so the agent's own answer cannot say it.
    if (body && i.review) body = { ...body, cut: failure };
    await gateway.revoke(label);
    this.p.crash?.(`agent collected ${i.key}`);
    // Saved before the sandbox goes, so a crash from here on does not mean doing the work again.
    const result = { body, failure: home.blank(failure, lent?.hide), cost_usd, evidence };
    home.remember(label, { start, result });
    this.p.crash?.(`agent saved ${i.key}`);
    await box.close();
    this.p.crash?.(`sandbox closed ${i.key}`);
    return finish(result);
  }

  /** Moving finished work to a newer main branch needs no agent, unless both changed the same lines. The checks all run again. */
  private async upToDate(i: AgentInput): Promise<Result | null> {
    const old = i.previous?.body as { base: string; patch: string; title?: string; summary: string } | undefined;
    if (!i.component || !old || !i.feedback?.endsWith(BEHIND) || i.feedback.includes("\n")) return null;
    const c = i.product.components[i.component]!, head = await this.p.repos.head(c), names = packagesOf(i), moved = await withPackages(this.p, i.run, i.component, c, head, names, await this.p.repos.move(c, old.base, old.patch, head));
    return moved.conflicts.length || moved.note || !moved.patch ? null : { body: await this.version(head, moved.patch, old.title ?? "", old.summary, names), failure: "", cost_usd: 0, evidence: [this.p.home.save(i.key, "change.patch", moved.patch)] };
  }
  private async version(base: string, patch: string, title: string, summary: string, packages: string[]): Promise<Body> {
    return { version: createHash("sha256").update(`${base}\n${patch}`).digest("hex").slice(0, 12), base, patch, files: await this.p.repos.touched(patch), title, summary, ...(packages.length ? { packages } : {}) };
  }

  private document(text: string | null): Body {
    if (text === null) throw new Error("the agent did not write /task/out/result.json");
    let value: unknown;
    try { value = JSON.parse(text); } catch (e) { throw new Error(`/task/out/result.json is not valid JSON: ${(e as Error).message}`); }
    if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("/task/out/result.json must hold one object");
    return value as Body;
  }
  /** The change is a patch. The version is the hash of what it starts from and what it changes. */
  private async change(box: Box, id: string, base: string, packages: string[]): Promise<Body> {
    const r = await box.run(`cd /work/${id} && git add -A && git -c core.quotepath=off diff --cached --binary --no-color --no-ext-diff --no-textconv "$(cat /task/${id}.base)" > /task/change.patch`, { seconds: 120 });
    if (r.code !== 0) throw new Error(`could not read the change: ${r.output.slice(0, 300)}`);
    const patch = (await box.read("/task/change.patch"))!;
    if (!patch.trim()) throw new Error("the agent changed nothing");
    const note = await box.read("/task/out/result.json").catch(() => null);
    let title = "", summary = ""; try { const n = JSON.parse(note ?? "{}"); title = String(n.title ?? ""); summary = String(n.summary ?? ""); } catch { /* the change matters, not the note */ }
    return this.version(base, patch, title, summary, packages);
  }
}

/** Checks that run code. Each one gets a new sandbox that no agent has touched, without any network or key. */
export function sandboxChecks(p: Parts, agent: Agent = new Runner(p)): Record<string, Check> {
  return {
    "security-scan": securityScan(p),
    packages: packagesCheck(p),
    review: reviewCheck(p, agent),
    "hidden-tests": hiddenTests(p),
    sources: sourcesCheck(p),
    command: async (g) => {
      const c = g.product.components[g.component!]!, command = c.commands[g.run!], { base, patch } = g.artifact.body as { base: string; patch: string };
      if (!command) throw new Error(`the product file has no "${g.run}" command for ${g.component}`);
      const uses = g.keys ?? [], label = labelOf(`check ${g.key}`);
      await (await p.sandboxes.find(label))?.close();
      let packages: Installed | null;
      try { packages = await installed(p, g.component!, c, base, patch); } catch (e) { if (e instanceof PackageError) return { pass: false, detail: `not run, because the packages cannot be installed. ${e.message}` }; throw e; }
      // Each time a new loan: this check starts again from nothing after a restart, and the old sandbox is gone.
      const lend = `${label}-${randomBytes(4).toString("hex")}`, loan = uses.length ? await lender(p).lend(lend, g.product.id, uses) : null;
      let box: Box; try { box = await p.sandboxes.create(label, { image: c.image || HARNESS["claude-code"]!.image, seconds: 1800, gateway: null, hosts: g.allow_hosts, ...lentTo(lend, uses) }); } catch (e) { await loan?.end(); throw e; }
      const save = async (name: string, text: string) => { const l = await loan?.end(); return { text: p.home.blank(text, l?.hide), evidence: [p.home.save(g.key, name, text, l?.hide), ...(l ? [p.home.save(g.key, KEY_LOG, l.log, l.hide)] : [])] }; };
      try {
        if (uses.length) await box.write(keyFiles(lender(p).exitKey));
        await place(box, p.repos, g.component!, c, base, patch, packages);
        const env = { ...sandboxEnv(c), ...keyEnv(uses) }, cd = `cd ${quote(folder(g.component!, c))}`;
        if (c.commands.setup) { const s = await box.run(`${cd} && ${c.commands.setup}`, { env, seconds: 600 }); if (s.code !== 0) { const kept = await save("setup.txt", s.output); return { pass: false, detail: `setup failed: ${kept.text.slice(-1500)}`, evidence: kept.evidence }; } }
        const r = await box.run(`${cd} && ${command}`, { env, seconds: 900 });
        const log = `version ${g.artifact.body.version}\ncommit  ${base}\ncommand ${command}\nexit    ${r.code}\n\n${r.output}\n`, kept = await save(`${g.run}.txt`, log), output = p.home.blank(r.output, (await loan?.end())?.hide);
        // A command that found no test to run proves nothing, even if it says that all is well.
        if (r.code === 0 && /^test/.test(g.run!) && ranNothing(r.output)) return { pass: false, detail: `"${command}" did not run a single test, so nothing was tested:\n${output.slice(-1500)}`, evidence: kept.evidence };
        return { pass: r.code === 0, detail: r.code === 0 ? "" : `"${command}" failed with code ${r.code}:\n${output.slice(-3000)}`, evidence: kept.evidence };
      } finally { await loan?.end(); await box.close(); }
    },
    "works-together": async (g) => {
      if (Object.keys(g.artifact.body.versions as object).length > 1) throw new Error("testing several components together needs the shared test environment, which comes in step 3");
      return { pass: true, detail: "one component, already tested on its own" };
    },
  };
}
