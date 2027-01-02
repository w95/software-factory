import { createHash, randomBytes } from "node:crypto";
import { AgentError, AskPerson, Fault, STOPPED } from "../engine/types.ts";
import type { Agent, AgentInput, AgentResult, Blame, Body, Check, Component, Evidence, GateInput, KeyUse } from "../engine/types.ts";
import { MAP } from "../engine/survey.ts";
import { ranNothing, sandboxEnv } from "./checks.ts";
import { collectPrototype, designMatch, lookingTools, prototypeCheck, writeFiles } from "./design.ts";
import { spellings } from "../exit-keys.ts";
import { FINAL, type ModelGateway, type Pass } from "./gateway.ts";
import type { Repos } from "./git.ts";
import { HARNESS } from "./harness.ts";
import { hiddenTests } from "./hidden.ts";
import type { Home } from "./home.ts";
import { labelOf } from "./label.ts";
import { installed, packagesCheck, unpack, withPackages, PackageError, type Installed } from "./packages.ts";
import { writePrompt } from "./prompt.ts";
import { keyEnv, keyFiles, type Loan, type Loans } from "./loans.ts";
import { sourcesCheck } from "./research.ts";
import { copied } from "../faults/clean.ts";
import { attachDiagnosis, faultGone, looksForFault, repeatsFault, testOf } from "./faults.ts";
import { attachTests, readFindings, reviewCheck, tryScript } from "./review.ts";
import { ended, within, type Box, type Sandboxes } from "./sandbox.ts";
import { securityScan } from "./scan.ts";
import { mapTried } from "./survey.ts";

export { labelOf };
export interface Parts { home: Home; repos: Repos; gateway: ModelGateway; sandboxes: Sandboxes; /** Lends test keys to the way out. Only where sandboxes reach the internet through it. */ loans?: Loans; /** Finds the gateway's address as sandboxes see it. */ gatewayHost: () => Promise<string>; pollMs?: number; crash?: (point: string) => void; }

/** What a gate says when only the main branch moved on. */
export const BEHIND = "the main branch has moved on, and this change must be up to date before it can be merged";

interface Result { body: Body | null; failure: string; /** The agent itself did not manage it. */ own?: boolean; cost_usd: number; /** Nobody could say what it cost. */ unknown?: boolean; evidence: Evidence[]; fault?: Blame; }
/** The agent ended well and brought nothing that can be used. */
class NoWork extends Error {}
interface Memory { /** The commit each component started from. */ start: Record<string, string>; /** A sandbox of it is gone, so it does its work again with the rest of its money. */ lost?: boolean; /** Why it is being ended without its agent. */ ending?: string; result?: Result; }
function finish(r: Result): AgentResult { if (!r.body) throw Object.assign(new AgentError(r.failure, r.cost_usd, r.evidence, r.fault, r.own), { unknown: r.unknown === true }); return { body: r.body, cost_usd: r.cost_usd, evidence: r.evidence }; }
/** The closing message of a harness that reports in JSON lines. */
const lastWords = (talk: string | null): string => { try { return String(JSON.parse((talk ?? "").trim().split("\n").at(-1)!).result ?? "").slice(0, 400); } catch { return ""; } };
/** A refused key or an empty account does not get better by asking again. Everything else may. */
const blame = (trouble: string): Blame => (Object.values(FINAL).some((x) => trouble.startsWith(x)) || trouble.startsWith("the monthly limit") ? "person" : "again");
/** The harness could not reach the gateway, so the gateway has no line that says so. */
const AWAY = /^API Error.*(connect|ECONN|ENOTFOUND|timed? ?out|socket|network|\b(?:429|50\d|529)\b)/i;
/** Ends an agent in the middle of its work: first the script that started it, then the harness, which gets ten seconds to end by itself. */
export const HALT = `for p in /proc/[0-9]*; do case "$(tr '\\0' ' ' < $p/cmdline 2>/dev/null)" in "sh /task/run.sh "*) kill -KILL "\${p#/proc/}" ;; esac; done
left() { for p in /proc/[0-9]*; do case "$(tr '\\0' ' ' < $p/cmdline 2>/dev/null)" in "timeout "*) [ -z "$1" ] || kill "-$1" "\${p#/proc/}" 2>/dev/null; echo "\${p#/proc/}" ;; esac; done; }
left TERM >/dev/null; for n in $(seq 24); do [ -n "$(left)" ] || exit 0; sleep 0.5; done; exit 1`;
/** The ids of the model's answers in a conversation. Messages that the harness made up itself have other ids. */
export const answersIn = (talk: string | null): string[] => [...new Set((talk ?? "").split("\n").flatMap((line) => { try { const m = JSON.parse(line); return m.type === "assistant" && String(m.message?.id).startsWith("msg_") ? [m.message.id as string] : []; } catch { return []; } }))];
export const quote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;
/** The list of requests with a test key, for the evidence of a run. */
export const KEY_LOG = "key-requests.json";
/** Refuses work that needs a key where no key can be lent. Without it the sandbox would wait for answers that never come. */
const lender = (p: Parts): Loans => { if (!p.loans) throw new AskPerson("the plan uses a test key, but this factory cannot lend one"); return p.loans; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const folder = (id: string, c: Component) => `/work/${id}${c.path === "." ? "" : `/${c.path}`}`;

/** For a sandbox whose work has a key: where it is added, and under which name it was lent. */
/** Only the builder of a component gets the keys of its plan. */
const usesOf = (i: AgentInput): KeyUse[] => (i.component && !i.review ? i.keys ?? [] : []);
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
    if (known?.ending) return (await this.end(i, known.ending))!;
    if (await i.stopped?.()) return this.halt(i, label, known);
    const up = i.review ? null : await this.upToDate(i);
    if (up) { home.remember(label, { start: {}, result: up }); return finish(up); }
    const there = known !== null && (await sandboxes.find(label)) !== null;
    if (known && !there) { const over = await this.lost(i, label, known); if (over) return finish(over); }
    // Work that goes on does not wait for its key. Work that begins again in a new sandbox does.
    const uses = usesOf(i), loan = uses.length ? await lender(this.p).lend(label, i.product.id, uses, there) : null;
    try { return await this.attempt(i, label, known, loan); } finally { await loan?.end(); }
  }
  private async attempt(i: AgentInput, label: string, known: Memory | null, loan: Loan | null): Promise<AgentResult> {
    const { home, gateway } = this.p, role = i.settings;
    // An attempt that began and cannot go on has paid for something all the same.
    const ends = async (e: unknown): Promise<Result> => { if (known && (e instanceof AgentError || e instanceof AskPerson)) return this.settle(i, label, known, e.message, e instanceof AgentError ? e.fault : "person", undefined, loan); throw e; };
    let pass: Pass;
    try { pass = await gateway.open(label, { run: i.run, product: i.product.id, stage: i.stage, role: i.role }, role, i.product.research && { repositories: i.product.research.repositories, web: i.output === "problems" && i.product.research.web === true }); } catch (e) { return finish(await ends(e)); }
    let box: Box;
    // Once an agent may have started, its key stays: the same attempt goes on with what is left of the budget.
    try { box = await this.begin(i, label, pass, loan); } catch (e) { if (!home.recall(label)) await gateway.revoke(label).catch(() => {}); return finish(await ends(e)); }
    return this.follow(i, label, pass, box, loan);
  }

  /** A person stopped the run. Ends what an earlier try left open, and starts nothing. */
  private async halt(i: AgentInput, label: string, known: Memory | null): Promise<AgentResult> {
    const { gateway, sandboxes } = this.p, box = await sandboxes.find(label);
    // The agent may have started. Then it ends like any other, and if it was done already, its work is kept.
    if (known && box && (await box.read("/task/ready")) !== null) return this.follow(i, label, await gateway.open(label, { run: i.run, product: i.product.id, stage: i.stage, role: i.role }, i.settings), box, await this.p.loans?.left(label, i.product.id, usesOf(i)) ?? null);
    return finish(await this.settle(i, label, known, STOPPED, "stopped"));
  }

  /** The last try for an attempt that began. What does not answer now is left: the sandbox ends with its time, and the key cannot spend more than its budget. */
  async end(i: AgentInput, why: string): Promise<AgentResult | null> {
    const { home } = this.p, label = labelOf(i.key), known = home.recall<Memory>(label);
    if (!known) return null;
    if (known.result) return finish(known.result);
    // An engine that is killed in here must not go on with an attempt whose key may be deleted.
    home.remember(label, { ...known, ending: why });
    const stop = await i.stopped?.();
    return finish(await this.settle(i, label, known, stop ? STOPPED : why, stop ? "stopped" : "person", why));
  }

  /** Closes the sandbox and the key of an attempt whose agent brings nothing any more, and counts what it cost. With "last" it goes on when something does not answer. */
  private async settle(i: AgentInput, label: string, known: Memory | null, failure: string, fault: Blame, last?: string, loan?: Loan | null): Promise<Result> {
    const { home, gateway, sandboxes } = this.p, away = (e: unknown) => { if (last === undefined) throw e; return null; };
    // An engine that was killed may have left a test key at the way out.
    const lent = await (loan ?? await this.p.loans?.left(label, i.product.id, usesOf(i)))?.end();
    await (await sandboxes.find(label).catch(away))?.close().catch(away);
    // First the key: a sandbox that could not be closed may still hold an agent that asks.
    await gateway.revoke(label).catch(away);
    const usd = known ? await gateway.finalSpend(label, [], true).catch(away) : 0;
    if (usd === null && fault === "stopped") failure += `. What was open could not be closed or counted: ${last}`;
    const result: Result = { body: null, failure, cost_usd: usd ?? 0, ...(usd === null ? { unknown: true } : {}), evidence: lent ? [home.save(i.key, KEY_LOG, lent.log, lent.hide)] : [], fault };
    home.remember(label, { start: known?.start ?? {}, result });
    return result;
  }

  /** The sandbox of an attempt that began is gone, and the work in it. With at least half of its money the same attempt does it again. With less it would only fail for a reason that is not its own. A reviewer always uses what is left: an unfinished review stops nobody. */
  private async lost(i: AgentInput, label: string, known: Memory): Promise<Result | null> {
    const budget = i.settings.budget_usd, usd = await this.p.gateway.finalSpend(label, [], true);
    if (i.review ? usd < budget : usd <= budget / 2) { this.p.home.remember(label, { ...known, lost: true }); return null; }
    return i.review ? { ...await this.settle(i, label, known, `the budget of $${budget} for one attempt is used up`, ""), own: true } : this.settle(i, label, known, `The sandbox was lost after more than half of the budget of $${budget} was spent`, "lost");
  }

  /** Puts the work into a sandbox and starts the agent. Finds both again when the engine was restarted. */
  private async begin(i: AgentInput, label: string, pass: Pass, loan: Loan | null): Promise<Box> {
    const { home, repos, gateway, sandboxes } = this.p, uses = loan ? i.keys! : [], role = i.settings, harness = HARNESS[role.harness]!;
    let box = await sandboxes.find(label);
    if (box && (await box.read("/task/ready")) === null) { await box.close(); box = null; }
    const wanted = i.component ? [i.component] : Object.keys(i.product.components);
    // Whoever writes hidden tests or draws screens should be able to start the product and look how it answers today. Whoever looks for a fault must run a test.
    const works = i.component ?? ((["requirements", "design"].includes(i.output) || looksForFault(i)) && wanted.length === 1 ? wanted[0]! : null);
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
      const host = await this.p.gatewayHost(), first = i.product.components[wanted[0]!]!, image = ((works || i.output === MAP) && first.image) || harness.image, way = gateway.way(host);
      box = await sandboxes.create(label, { image, seconds: Math.ceil(role.minutes * 60) + 900, gateway: { host, ports: way.ports }, hosts: i.allow_hosts, ...lentTo(label, uses) })
        // At the first try nothing was paid yet. After a lost sandbox a model was asked already, and the image was there. The service has words of its own for an image that is not there, different in Docker and in a cluster.
        .catch((e) => { throw i.output === MAP && first.image && !home.recall(label) ? new Error(`No sandbox could be started from the image ${first.image}, so nobody looked at the product and no model was asked. If the image was never made, look at what the last deployment said about it, repair that, and deploy again or use "up". The sandbox service said: ${home.blank(String((e as Error).message)).slice(0, 400)}`) : e; });
      loan?.moved();
      this.p.crash?.(`sandbox created ${i.key}`);
      // A failure while the code is put in place must not leave the sandbox running: it may never be tried again.
      try {
      for (const x of parts) await place(box, repos, x.id, x.c, start[x.id]!, x.patch, x.packages);
      const looking = i.review ? { files: {}, folders: {} } : lookingTools(i, works, home);
      for (const [dir, files] of Object.entries(looking.folders)) await writeFiles(box, dir, files);
      const job = { role, models: way.models, tools: way.tools, key: pass.key, pass: pass.tools };
      const at = works ? folder(works, i.product.components[works]!) : "/work", setup = works ? i.product.components[works]!.commands.setup : undefined;
      await box.write({
        ...harness.files(job), ...looking.files, ...(uses.length ? keyFiles(lender(this.p).exitKey) : {}), "/task/prompt.md": writePrompt(i), ...(i.review ? { "/task/change.patch": i.review.patch, "/task/try": tryScript(at, i.product.components[i.component!]!) } : {}), ...(works && looksForFault(i) ? { "/task/try": tryScript(at, i.product.components[works]!), ...Object.fromEntries(Object.entries(testOf(i.previous) ?? {}).filter(([k]) => k !== "path").map(([k, v]) => [`/task/out/1.${k}`, v])) } : {}), ...(!i.component && i.previous ? { "/task/previous.json": JSON.stringify({ ...i.previous.body, prototype: undefined }, null, 2) } : {}), "/task/env.json": JSON.stringify(harness.env(job)),
        // Starts once, however often it is called. The key needs a moment to reach the gateway.
        "/task/run.sh": `mkdir /task/started 2>/dev/null || exit 0
mkdir -p /task/out; cd ${quote(at)}
for n in $(seq 40); do [ "$(curl -s -m 5 -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $ANTHROPIC_AUTH_TOKEN" "${job.models}/v1/models")" = 401 ] || break; sleep 0.5; done
${setup ? `(${setup}) > /task/setup.txt 2>&1 || { echo setup > /task/exit; exit; }\n` : ""}s=$(date +%s); timeout -k 10 ${Math.ceil(role.minutes * 60)} ${harness.command(job)} > /task/conversation.jsonl 2> /task/errors.txt
c=$?; echo "$c $(($(date +%s) - s))" > /task/exit.new; mv /task/exit.new /task/exit
`,
      });
      home.remember(label, { start, ...(home.recall<Memory>(label)?.lost ? { lost: true } : {}) });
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
    const { home, gateway } = this.p, role = i.settings, lost = !i.review && home.recall<Memory>(label)?.lost === true;
    // With a whole budget the work might have been done, so after a lost sandbox this is not the agent's fault.
    const spentUp = () => { own = !lost; fault = lost ? "lost" : ""; failure = lost ? `The sandbox was lost, and what was left of the budget of $${role.budget_usd} was not enough to do the work again` : `the budget of $${role.budget_usd} for one attempt is used up`; };
    let failure = "", cut = false, own = false, fault: Blame = "", silent = 0, since = 0;
    const end = Date.now() + (role.minutes * 60 + 600) * 1000;
    for (let n = 0; ; n++) {
      let exit: string | undefined, took: string | undefined;
      try { [exit, took] = (await box.read("/task/exit"))?.trim().split(" ") ?? []; silent = 0; }
      catch (e) {
        // The service that looks after the sandboxes may only be starting again. The agent goes on without it.
        if (!silent++) since = Date.now();
        if (silent >= 5 && Date.now() - since >= 120 * (this.p.pollMs ?? 1000)) throw new Fault((e as Error).message, true);
        await sleep(this.p.pollMs ?? 1000); continue;
      }
      if (exit !== undefined) {
        // It was ended from outside, for example with its sandbox or for lack of memory. Code 137 is also how its own time limit ends an agent that does not listen.
        if (exit === "143" || (exit === "137" && took !== undefined && Number(took) < role.minutes * 60 - 10)) { await box.close(); throw new Fault(`Something outside ended the agent in its sandbox (code ${exit})`, true); }
        cut = exit === "124" || exit === "137";
        if (exit === "setup") failure = `the setup command failed: ${(await box.read("/task/setup.txt"))?.slice(-1500)}`;
        else if (cut) { own = true; failure = `the agent did not finish in ${role.minutes} minutes`; }
        else if (exit !== "0") failure = `the agent stopped with an error (${exit})`;
        break;
      }
      // A database that is away for a moment must not end the attempt.
      if (n % 5 === 0 && (await i.stopped?.().catch(() => false))) { cut = true; failure = STOPPED; fault = "stopped"; break; }
      // The gateway already refuses further calls. This only stops an agent that keeps asking.
      if (n % 5 === 4) {
        // Without the gateway an agent can spend nothing, so there is nothing to stop.
        const seen = await Promise.all([gateway.spent(label), gateway.trouble(label)]).catch(() => null), { usd, calls } = seen?.[0] ?? { usd: 0, calls: 0 }, trouble = seen?.[1];
        if (usd >= role.budget_usd) { cut = true; spentUp(); break; }
        if (calls >= 3 && usd === 0) { cut = true; failure = `the gateway counts no cost for ${role.model}, so the budget cannot be enforced`; fault = "again"; break; }
        if (trouble) { cut = true; failure = trouble; fault = blame(trouble); break; }
      }
      if (Date.now() > end) { cut = true; failure = "the sandbox did not answer in time"; fault = "lost"; break; }
      await sleep(this.p.pollMs ?? 1000);
    }

    // The cost is complete only once the agent asks for nothing more.
    const ended = fault !== "stopped" || (await box.run(HALT, { seconds: 30 }).then((r) => r.code === 0, () => false));
    // The key goes back before anything of the sandbox is read, and its value is kept out of all that is saved, should it ever have got there.
    const lent = await loan?.end(), { start } = home.recall<Memory>(label)!, evidence: Evidence[] = [], hide = [pass.key, ...(pass.tools ? [pass.tools] : []), ...(lent?.hide ?? [])];
    const gone = (e: unknown) => { if (fault !== "lost" && fault !== "stopped") throw e; return null; };
    // Without the vault nobody can look for the key in what the sandbox holds. Then the work waits there, or nothing of it is kept.
    const unseen = lent?.read === false; if (unseen && fault !== "lost" && fault !== "stopped") throw new Fault("the test keys cannot be read from the vault, so nobody can check that the work does not hold one");
    const talk = unseen ? null : await box.read("/task/conversation.jsonl").catch(gone), errors = unseen ? null : await box.read("/task/errors.txt").catch(gone);
    if (talk) evidence.push(home.save(i.key, "conversation.jsonl", talk, hide));
    if (errors) evidence.push(home.save(i.key, "errors.txt", errors, hide));
    if (lent) evidence.push(home.save(i.key, KEY_LOG, lent.log, lent.hide));
    let body: Body | null = null;
    if (!failure) try { body = i.component && !i.review ? await this.change(box, i.component, start[i.component]!, packagesOf(i)) : this.document(await box.read("/task/out/result.json")); if (i.review) await attachTests(body, box); /* The check reads the same files, whatever the agent says it read. */ if (i.output === "problems" || i.output === MAP) body = { ...body, code: start }; if (i.output === "design" && !i.review) { const { prototype, evidence: files } = await collectPrototype(box, home, i.key, hide); body = { ...body, prototype }; evidence.push(files); } if (looksForFault(i)) { await attachDiagnosis(body, box); const same = copied(i.feature.outside, JSON.stringify(body)); if (same) { body = null; throw new Error(`your result repeats words of the error message: "${same}". Strangers can have written them, so describe the fault in words of your own, also in the tests`); } } } catch (e) { if (e instanceof Fault) throw e; failure = (e as Error).message; own = e instanceof NoWork; }
    if (lent && body && holds(JSON.stringify(body), lent.hide)) { body = null; failure = "the change holds the value of a test key, so it was not kept"; }
    // A reviewer saves as it goes. What it has when it is cut off is worth reading, and it is marked as cut off below.
    if (failure && i.review) try { body = this.document(await box.read("/task/out/result.json")); readFindings(body); await attachTests(body, box); } catch { body = null; }
    if (body?.patch) evidence.push(home.save(i.key, "change.patch", body.patch as string));
    if (!ended) await box.close();
    const cost_usd = await gateway.finalSpend(label, answersIn(talk), cut);
    // Some gateways refuse in a way that makes the agent stop by itself, before the loop above notices.
    if (failure.startsWith("the agent stopped")) {
      if (cost_usd >= role.budget_usd) spentUp();
      else {
        const trouble = await gateway.trouble(label), words = lastWords(talk); failure = `${failure}. ${trouble ?? words}`;
        if (trouble) fault = blame(trouble); else if (AWAY.test(words)) fault = "again";
      }
    }
    // Always written here, so the agent's own answer cannot say it.
    if (body && i.review) body = { ...body, cut: failure };
    await gateway.revoke(label);
    this.p.crash?.(`agent collected ${i.key}`);
    // Saved before the sandbox goes, so a crash from here on does not mean doing the work again.
    const result: Result = { body, failure: home.blank(failure, lent?.hide), own, cost_usd, evidence, ...(fault ? { fault } : {}) };
    home.remember(label, { start, result });
    this.p.crash?.(`agent saved ${i.key}`);
    await box.close().catch(gone);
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
    if (text === null) throw new NoWork("the agent did not write /task/out/result.json");
    let value: unknown;
    try { value = JSON.parse(text); } catch (e) { throw new NoWork(`/task/out/result.json is not valid JSON: ${(e as Error).message}`); }
    if (value === null || typeof value !== "object" || Array.isArray(value)) throw new NoWork("/task/out/result.json must hold one object");
    return value as Body;
  }
  /** The change is a patch. The version is the hash of what it starts from and what it changes. */
  private async change(box: Box, id: string, base: string, packages: string[]): Promise<Body> {
    const r = await box.run(`cd /work/${id} && git add -A && git -c core.quotepath=off diff --cached --binary --no-color --no-ext-diff --no-textconv "$(cat /task/${id}.base)" > /task/change.patch`, { seconds: 120 });
    if (r.code !== 0) throw new Error(`could not read the change: ${r.output.slice(0, 300)}`);
    const patch = (await box.read("/task/change.patch"))!;
    if (!patch.trim()) throw new NoWork("the agent changed nothing");
    const note = await box.read("/task/out/result.json").catch(() => null);
    let title = "", summary = ""; try { const n = JSON.parse(note ?? "{}"); title = String(n.title ?? ""); summary = String(n.summary ?? ""); } catch { /* the change matters, not the note */ }
    return this.version(base, patch, title, summary, packages);
  }
}

/** Checks that run code. Each one gets a new sandbox that no agent has touched, without any network or key. */
export function sandboxChecks(p: Parts, agent: Agent = new Runner(p)): Record<string, Check> {
  // For a run that is being stopped: closes the sandbox of a check in which the engine was killed, and runs nothing.
  const one = (kind: string) => (g: GateInput) => [`${kind} ${g.key}`];
  const ending = (names: (g: GateInput) => string[], check: Check): Check => async (g) => {
    if (!(await g.stopped?.())) return check(g);
    for (const name of names(g)) await (await p.sandboxes.find(labelOf(name)))?.close();
    throw new AgentError(STOPPED, 0, [], "stopped");
  };
  return {
    "security-scan": ending(one("check"), securityScan(p)),
    packages: ending(one("packages"), packagesCheck(p)),
    review: reviewCheck(p, agent),
    "hidden-tests": ending(one("hidden"), hiddenTests(p)),
    prototype: ending(one("prototype"), prototypeCheck(p)),
    "design-match": ending(one("design"), designMatch(p)),
    sources: sourcesCheck(p),
    // It opens one sandbox after the other, one for each part that the map names.
    "map-tried": ending((g) => (Array.isArray(g.artifact?.body.components) ? g.artifact.body.components as { id: string }[] : []).map((c) => `check ${g.key} ${c.id}`), mapTried(p)),
    "repeats-fault": ending(one("fault"), repeatsFault(p)),
    "fault-gone": ending(one("gone"), faultGone(p)),
    command: ending(one("check"), async (g) => {
      const c = g.product.components[g.component!]!, command = c.commands[g.run!], { base, patch } = g.artifact.body as { base: string; patch: string };
      if (!command) throw new AskPerson(`the product file has no "${g.run}" command for ${g.component}`);
      const uses = g.keys ?? [], label = labelOf(`check ${g.key}`);
      await (await p.sandboxes.find(label))?.close();
      let packages: Installed | null;
      try { packages = await installed(p, g.component!, c, base, patch); } catch (e) { if (e instanceof PackageError) return { pass: false, detail: `not run, because the packages cannot be installed. ${e.message}` }; throw e; }
      // Each time a new loan: this check starts again from nothing after a restart, and the old sandbox is gone.
      const lend = `${label}-${randomBytes(4).toString("hex")}`, loan = uses.length ? await lender(p).lend(lend, g.product.id, uses) : null;
      let box: Box; try { box = await p.sandboxes.create(label, { image: c.image || HARNESS["claude-code"]!.image, seconds: 2100, gateway: null, hosts: g.allow_hosts, ...lentTo(lend, uses) }); } catch (e) { await loan?.end(); throw e; }
      const save = async (name: string, text: string) => { const l = await loan?.end(); return { text: p.home.blank(text, l?.hide), evidence: [p.home.save(g.key, name, text, l?.hide), ...(l ? [p.home.save(g.key, KEY_LOG, l.log, l.hide)] : [])] }; };
      try {
        if (uses.length) await box.write(keyFiles(lender(p).exitKey));
        await place(box, p.repos, g.component!, c, base, patch, packages);
        const env = { ...sandboxEnv(c), ...keyEnv(uses) }, cd = `cd ${quote(folder(g.component!, c))}`;
        if (c.commands.setup) { const s = await box.run(`${cd} && ${within(600, c.commands.setup)}`, { env, seconds: 660 }); if (s.code !== 0) { const kept = await save("setup.txt", s.output); return { pass: false, detail: `setup ${ended(s.code, 600)}: ${kept.text.slice(-1500)}`, evidence: kept.evidence }; } }
        const r = await box.run(`${cd} && ${within(900, command)}`, { env, seconds: 960 });
        const log = `version ${g.artifact.body.version}\ncommit  ${base}\ncommand ${command}\nexit    ${r.code}\n\n${r.output}\n`, kept = await save(`${g.run}.txt`, log), output = p.home.blank(r.output, (await loan?.end())?.hide);
        // A command that found no test to run proves nothing, even if it says that all is well.
        if (r.code === 0 && /^test/.test(g.run!) && ranNothing(r.output)) return { pass: false, detail: `"${command}" did not run a single test, so nothing was tested:\n${output.slice(-1500)}`, evidence: kept.evidence };
        return { pass: r.code === 0, detail: r.code === 0 ? "" : `"${command}" ${ended(r.code, 900)}:\n${output.slice(-3000)}`, evidence: kept.evidence };
      } finally { await loan?.end(); await box.close(); }
    }),
    "works-together": async (g) => {
      if (Object.keys(g.artifact.body.versions as object).length > 1) throw new AskPerson("testing several components together needs the shared test environment, which comes in step 3");
      return { pass: true, detail: "one component, already tested on its own" };
    },
  };
}
