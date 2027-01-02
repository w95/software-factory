import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { Release, Store } from "../engine/store.ts";
import { AskPerson, Fault, NotYet } from "../engine/types.ts";
import type { Artifact, Body, Check, Component, Effector, GateResult, Landing, LiveRule, Product, ReleasePart, Releases, ReleaseState, ReleaseWish, Remark } from "../engine/types.ts";
import type { GitHost } from "../git-host/host.ts";
import { judge, runScenario, send } from "../quality/accept.mjs";
import { names } from "../quality/requirements.mjs";
import { valueAt } from "../quality/scenario.mjs";
import { touchesData } from "./data.ts";
import type { Repos } from "../runner/git.ts";
import type { Home } from "../runner/home.ts";

export interface Settings { /** Between two of the three looks that must agree. */ lookMs?: number; /** All hidden tests together may take this long. */ testMs?: number; /** What counts as a minute. Only tests change it. */ minuteMs?: number; crash?: (point: string) => void; }
interface Scenario { id: string; title: string; covers: string[]; steps: { request: unknown; expect: unknown; capture?: Record<string, unknown> }[]; }
interface Result { id: string; covers: string[]; passed: boolean; detail: string; }
const short = (commit: string) => commit.slice(0, 12), wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The values for the tests that are there, and the names of the secrets that are missing. Short ones cannot be blanked out of a text, so they count as missing. */
export function liveValues(rule: LiveRule, secrets: Record<string, string>): { values: Record<string, string>; missing: string[] } {
  const all = Object.entries(rule.values), good = (s: string) => (secrets[s] ?? "").length >= 8;
  return { values: Object.fromEntries(all.filter(([, s]) => good(s)).map(([k, s]) => [k, secrets[s]!])), missing: all.filter(([, s]) => !good(s)).map(([, s]) => s) };
}
/** The names a test needs from outside, and that nobody gives. */
function lacks(s: Scenario, values: Record<string, string>): string[] {
  const there = new Set(["run_id", ...Object.keys(values)]), out = new Set<string>();
  for (const step of s.steps) { for (const x of names([step.request, step.expect]) as string[]) if (!there.has(x)) out.add(x); for (const x of Object.keys(step.capture ?? {})) there.add(x); }
  return [...out];
}
/** A product may answer with a login in another spelling. */
const spellings = (v: string) => [...new Set([v, JSON.stringify(v).slice(1, -1), encodeURIComponent(v), encodeURIComponent(v).replaceAll("%20", "+"), Buffer.from(v).toString("base64"), Buffer.from(v).toString("base64url")])];

/**
 * Knows what is live, asks the product's own pipeline to deploy, and looks at the result from outside.
 * The factory holds no key of any production system: the pipeline has them.
 */
export class LiveReleases implements Releases, Effector {
  private store: Store; private host: GitHost; private repos: Repos; private home: Home; private s: Required<Settings>;
  constructor(store: Store, host: GitHost, repos: Repos, home: Home, s: Settings = {}) { this.store = store; this.host = host; this.repos = repos; this.home = home; this.s = { lookMs: 1000, testMs: 10 * 60_000, minuteMs: 60_000, crash: () => {}, ...s }; }
  private component(product: Product, id: string): { c: Component; rule: LiveRule } { const c = product.components[id]!; if (!c.live) throw new AskPerson(`The product file does not say where ${id} is live`); return { c, rule: c.live }; }

  async begin(w: ReleaseWish, agreed: string | null) {
    for (let n = 0; ; n++) {
      const all = await this.store.releases(w.product.id), questions: string[] = [], parts: ReleasePart[] = [];
      for (const { component, commit } of w.components) {
        const { c, rule } = this.component(w.product, component), id = `${w.run}/${w.key}/${component}`, own = all.filter((r) => r.component === component && r.environment === rule.environment), before = own.find((r) => r.id === id);
        const previous = before ? before.previous : own.find((r) => r.state === "live")?.commit ?? null, to = previous ? await this.repos.between(c, previous, commit) : { order: "ahead" as const, files: [] };
        const known = own[0]?.state !== "failed", included = to.order === "behind" || (to.order === "same" && known);
        parts.push({ id, component, environment: rule.environment, url: rule.url, commit, previous, included, data: included ? [] : touchesData(rule, c.path, to.files) });
        if (included) continue;
        if (!before) {
          if (to.order === "apart") questions.push(`${component}: the live version ${short(previous!)} is not a part of what was merged now, so putting ${short(commit)} live can take something away from people.`);
          for (const r of await this.undone(c, own, w.run, previous, commit)) questions.push(`${component}: this also brings the change of ${r.run} (${short(r.commit)}), which is not live. ${{ rolled_back: "It was taken back", failed: "It failed, and nobody saw it work", dropped: "A person did not put it live" }[r.state as string]}${r.reason ? `: ${r.reason.split("\n")[0]!.slice(0, 300)}` : "."}`);
        }
        await this.host.mayDeploy(c.repository).catch((e) => { throw e instanceof NotYet || e instanceof AskPerson ? e : new AskPerson((e as Error).message); });
        const tests = (w.requirements?.body.hidden as { scenarios?: Scenario[] } | undefined)?.scenarios ?? [], { values, missing } = liveValues(rule, this.home.secrets());
        if (rule.tests === "hidden" && tests.length && tests.every((s) => lacks(s, values).length)) throw new AskPerson(`Nothing of ${component} was put live, because no hidden test could run there. ${missing.length ? `The vault has no value of at least 8 characters for ${missing.join(", ")}. Set it, use "up" again, and then answer "retry"` : `Name under live.values what the tests need: ${[...new Set(tests.flatMap((s) => lacks(s, values)))].join(", ")}`}`);
      }
      const question = questions.length ? `${questions.join("\n")}\nPut it live?` : null;
      if (question && question !== agreed) return { question };
      const other = await this.store.claimReleases(parts.map((p) => this.row(w, p)));
      if (other === null) return { parts };
      if (other || n >= 3) throw new NotYet(other ? (all.some((r) => r.run === other && r.state === "held" && !r.ended_at) ? `${other} could not put its change live and waits for an answer of a person. Until then nothing else goes live, and this change goes after it` : `${other} is changing what is live. This change goes after it`) : "what is live has just changed");
    }
  }
  private row = (w: ReleaseWish, p: ReleasePart) => ({ id: p.id, run: w.run, artifact: w.artifact, product: w.product.id, component: p.component, environment: p.environment, url: p.url, commit: p.commit, previous: p.previous });
  /** Changes of other runs that are in this commit and not in what is live, because they did not work or nobody wanted them. */
  private async undone(c: Component, own: Release[], run: string, previous: string | null, commit: string): Promise<Release[]> {
    const out = new Map<string, Release>(), holds = async (a: string, b: string) => ["same", "ahead"].includes((await this.repos.between(c, b, a)).order);
    for (const r of own) if (r.run !== run && ["rolled_back", "failed", "dropped"].includes(r.state) && !out.has(r.commit) && (await holds(commit, r.commit)) && !(previous && (await holds(previous, r.commit)))) out.set(r.commit, r);
    return [...out.values()];
  }
  async drop(w: ReleaseWish, reason: string) {
    const all = await this.store.releases(w.product.id), last: Record<string, string> = {};
    // Its places may be taken already, when the engine was killed right after that.
    await this.store.markReleases(w.components.map((x) => `${w.run}/${w.key}/${x.component}`), "dropped", reason);
    for (const { component, commit } of w.components) {
      const { rule } = this.component(w.product, component), previous = all.find((r) => r.component === component && r.environment === rule.environment && r.state === "live")?.commit ?? null;
      if (previous) last[component] = previous;
      await this.store.dropRelease(this.row(w, { id: `${w.run}/${w.key}/${component}`, component, environment: rule.environment, url: rule.url, commit, previous, included: false, data: [] }), reason);
    }
    return last;
  }
  mark = (parts: ReleasePart[], state: ReleaseState, reason: string) => this.store.markReleases(parts.map((p) => p.id), state, reason);

  /** The effects "deploy" and "rollback". The key travels with the deployment, so after a crash the same one is found again. */
  async lookup() { return null; }
  /** Only reads: was this deployment asked for, whatever became of it? */
  async landed(key: string, effect: string, i: Landing): Promise<Body | null> {
    const { c, rule, commit } = this.target(effect, i), d = await this.host.deployed(c.repository, { key, commit, environment: rule.environment });
    return d && { url: d.url, deployment: d.id, commit, environment: rule.environment };
  }
  private target(effect: string, i: Landing) {
    const p = i.release, back = effect === "rollback", commit = back ? p?.previous : p?.commit;
    if (!p || !commit) throw new Error(`"${effect}" belongs to a stage with "deploys: true"`);
    return { ...this.component(i.product, p.component), p, back, commit };
  }
  async apply(key: string, effect: string, i: Landing): Promise<Body> {
    const { c, rule, p, back, commit } = this.target(effect, i);
    const d = await this.host.deploy(c.repository, { key, commit, environment: rule.environment, back, text: back ? `Go back to ${short(commit)}, because ${short(p.commit)} did not work` : `Put ${short(commit)} live, from ${i.run}` });
    this.s.crash(`asked for ${effect}`);
    return { url: d.url, deployment: d.id, commit, environment: rule.environment };
  }

  private async status(product: Product, run: string, part: ReleasePart) {
    const made = part.since ? ((await this.store.event(run, part.since))?.result as { deployment?: number } | undefined) : undefined;
    return made?.deployment ? this.host.deployment(product.components[part.component]!.repository, part.environment, made.deployment) : null;
  }
  async settled(product: Product, run: string, part: ReleasePart, which: "commit" | "previous") {
    const { rule } = this.component(product, part.component), commit = part[which]!;
    let trouble: string | null, unseen = false;
    try {
      const d = await this.status(product, run, part).catch((e) => { unseen = true; throw new NotYet(`nobody can see what the pipeline of ${part.component} did with ${short(commit)}: ${(e as Error).message}`); });
      if (d?.state === "failed") return `the pipeline of ${part.component} could not put ${short(commit)} live${d.said ? `: ${d.said}` : ""}. See ${d.url}`;
      trouble = d?.state === "waiting" ? `the pipeline of ${part.component} is still putting ${short(commit)} live, see ${d.url}` : await this.look(rule, commit);
    } catch (e) { if (!(e instanceof NotYet)) throw e; trouble = e.message; }
    if (trouble === null) return null;
    if (!part.since || (await this.store.age(run, part.since)) * 1000 < rule.minutes * this.s.minuteMs) throw new NotYet(trouble);
    // That GitHub does not answer, or refuses the question, says nothing about the version.
    if (unseen) throw new Fault(trouble);
    return `${part.component} does not run ${short(commit)} after ${rule.minutes} ${rule.minutes === 1 ? "minute" : "minutes"}: ${trouble}`;
  }
  async untouched(product: Product, run: string, part: ReleasePart) {
    // What nobody can see is not known to be untouched.
    if (!part.previous || (await this.status(product, run, part).catch(() => null))?.state !== "failed") return false;
    return (await this.look(this.component(product, part.component).rule, part.previous)) === null;
  }
  /** Three answers in a row, because during a change the old and the new version can answer in turns. */
  private async look(rule: LiveRule, commit: string): Promise<string | null> {
    for (let n = 0; n < 3; n++) {
      if (n) await wait(this.s.lookMs);
      const { found, said } = await this.version(rule);
      if (found !== commit) return found ? `it answers with version ${short(found)} and not with ${short(commit)}` : said;
      const ready = await this.ready(rule); if (ready) return ready;
    }
    return null;
  }
  /** The one full commit in the answer. None, or two different ones, is not an answer. */
  private async version(rule: LiveRule): Promise<{ found: string | null; said: string }> {
    let r; try { r = await send(rule.url, { path: rule.version.path }, 10_000); } catch (e) { return { found: null, said: `${rule.url}${rule.version.path} does not answer (${(e as any).cause?.code ?? (e as Error).name})` }; }
    if (r.status !== 200) return { found: null, said: `${rule.version.path} answers with ${r.status}` };
    let text: unknown = r.text;
    if (rule.version.json) try { text = valueAt(JSON.parse(r.text), rule.version.json); } catch { return { found: null, said: `${rule.version.path} does not answer with JSON` }; }
    const all = [...new Set((String(text ?? "").toLowerCase().match(/(?<![0-9a-f])[0-9a-f]{40}(?![0-9a-f])/g) ?? []))];
    return all.length === 1 ? { found: all[0]!, said: "" } : { found: null, said: `${rule.version.path} ${all.length ? "names more than one commit" : "does not name a full commit"}` };
  }
  private async ready(rule: LiveRule): Promise<string | null> {
    try { const r = await send(rule.url, { path: rule.ready }, 10_000); return r.status === 200 ? null : `${rule.ready} answers with ${r.status} and not with 200`; } catch (e) { return `${rule.url}${rule.ready} does not answer (${(e as any).cause?.code ?? (e as Error).name})`; }
  }
  async now(product: Product, part: ReleasePart) {
    const { rule } = this.component(product, part.component), { found, said } = await this.version(rule), bad = await this.ready(rule);
    return `${part.component} in ${part.environment} ${found ? `answers with version ${short(found)}${found === part.previous ? ", the one from before" : found === part.commit ? ", the new one" : ", which this run does not know"}` : `does not say which version runs: ${said}`}${bad ? `. It does not work: ${bad}` : ""}.`;
  }

  /** The gate "live-version": the product answers three times in a row with exactly the commit that was put live. */
  versionCheck: Check = async (g) => {
    const run = g.key.split("/")[0]!, good: string[] = [], bad: string[] = [], late: string[] = [];
    for (const p of g.release ?? []) {
      const which = p.included ? "previous" : "commit";
      try { const t = await this.settled(g.product, run, p, which); if (t) bad.push(t); else good.push(p.included ? `${p.component}: the live version ${short(p.previous!)} already has this change` : `${p.component}: ${short(p.commit)} is live in ${p.environment}`); }
      catch (e) { if (!(e instanceof NotYet)) throw e; late.push(e.message); }
    }
    // A part that failed does not get better by waiting for the others.
    if (!bad.length && late.length) throw new NotYet(late.join(". "));
    if (!bad.length && !good.length) throw new AskPerson("nothing was put live");
    return { pass: !bad.length, detail: (bad.length ? bad : good).join("\n") };
  };

  /** Hidden tests that failed on exactly this version before it was merged. A person read that and approved it, so it is no news. */
  private async accepted(run: string, component: string, built: Artifact | undefined): Promise<Set<string>> {
    const results = (await this.store.events(run)).filter((e) => e.type === "gates.finished" && e.data.component === component && e.data.artifact === built?.hash).flatMap((e) => e.data.results as unknown as GateResult[]);
    const f = results.flatMap((r) => r.evidence ?? []).findLast((x) => x.name === "hidden-tests.json"); if (!f || !existsSync(this.home.at(f.path))) return new Set();
    const text = readFileSync(this.home.at(f.path), "utf8"); if (createHash("sha256").update(text).digest("hex") !== f.sha256) return new Set();
    return new Set((JSON.parse(text).results as Result[]).filter((r) => !r.passed).map((r) => r.id));
  }

  /**
   * The gate "live-tests": the approved hidden tests, with logins that only exist for this. Nobody but a person sees what
   * they are: the detail names requirements, and the rest is in the remarks and the evidence.
   */
  testCheck: Check = async (g) => {
    const run = g.key.split("/")[0]!, part = (g.release ?? []).find((p) => this.component(g.product, p.component).rule.tests === "hidden");
    if (!part) return { pass: true, skipped: true, detail: 'The product file says "tests: none" under "live"' };
    if (g.failed.length) return { pass: false, skipped: true, detail: "Not tried, because it is not sure that the right version is live" };
    // Only the factory itself writes "fault" into a run. A repair has no requirements, so there are no hidden tests that could run.
    if (!g.requirements && g.feature.fault) return { pass: true, skipped: true, detail: "A repair has no requirements, so no hidden test ran on the live product. Only the version and the ready path were looked at" };
    if (!g.requirements) throw new AskPerson("there are no approved requirements in this run");
    const { rule } = this.component(g.product, part.component), { values, missing } = liveValues(rule, this.home.secrets()), hide = Object.values(values).flatMap(spellings), end = Date.now() + this.s.testMs;
    const { acceptance, hidden: { scenarios } } = g.requirements.body as unknown as { acceptance: { id: string; text: string; manual?: string }[]; hidden: { scenarios: Scenario[] } }, old = await this.accepted(run, part.component, g.built[part.component]);
    const cannot = scenarios.filter((s) => lacks(s, values).length), can = scenarios.filter((s) => !cannot.includes(s)), results: Result[] = [];
    let late = false;
    const once = (s: Scenario): Promise<Result> => { const jar = new Map(); return runScenario((q: unknown) => { const left = end - Date.now(); if (left <= 0) { late = true; throw new Error("no time left"); } return send(rule.url, q, Math.min(15_000, left), jar); }, s, values); };
    try { for (const s of can) { let r = await once(s); if (!r.passed && !late && !old.has(s.id)) { await wait(this.s.lookMs); r = await once(s); } if (late) break; results.push(r); } }
    // The words of such an error can quote a request.
    catch { throw new Error("the hidden tests could not be finished on the live product"); }
    const clean = (t: string) => this.home.blank(hide.reduce((x, v) => x.replaceAll(v, "[hidden]"), t)), title = (id: string) => `${id}: ${scenarios.find((s) => s.id === id)!.title}`;
    const counted = results.filter((r) => r.passed || !old.has(r.id)), failed = counted.filter((r) => !r.passed), { criteria } = judge(acceptance, counted) as { criteria: { id: string; text: string; state: string }[] }, unmet = criteria.filter((x) => x.state === "unmet");
    const remarks: Remark[] = [
      ...failed.map((r) => ({ title: `Hidden test ${title(r.id)}`, text: clean(`Failed twice on the live product at ${r.detail}.`) })),
      ...results.filter((r) => !r.passed && old.has(r.id)).map((r) => ({ title: `Hidden test ${title(r.id)}`, text: "Fails on the live product as it did before the merge, when a person approved it. So it does not count here." })),
      ...cannot.map((s) => ({ title: `Not tried on the live product: ${title(s.id)}`, text: `It needs ${lacks(s, values).join(", ")}, and ${missing.length ? `the vault has no value for ${missing.join(", ")}` : 'the product file names no secret for it under "live"'}. Not tried does not mean passed.` })),
    ];
    const evidence = [this.home.save(g.key, "live-tests.json", clean(JSON.stringify({ url: rule.url, commit: part.included ? part.previous : part.commit, criteria, results, not_tried: cannot.map((s) => s.id), tests: scenarios }, null, 2)), hide)];
    if (late) return { pass: false, detail: "The hidden tests did not finish on the live product in time", remarks, evidence };
    if (unmet.length) return { pass: false, detail: `The live product does not meet ${unmet.length === 1 ? "this approved requirement" : "these approved requirements"}:\n${unmet.map((c) => `- ${c.id}: ${c.text}`).join("\n")}`, remarks, evidence };
    if (!scenarios.length) return { pass: true, skipped: true, detail: "The requirements have no hidden test. A person checks all of them", remarks, evidence };
    if (!can.length) return { pass: false, detail: "No hidden test could run on the live product, so nothing is proven", remarks, evidence };
    if (!counted.length) return { pass: true, skipped: true, detail: "Every hidden test that could run had failed before the merge too, and a person approved that. So nothing new is proven", remarks, evidence };
    return { pass: true, detail: `${counted.length} of ${scenarios.length} hidden tests passed on the live product${cannot.length ? `. ${cannot.length} could not be tried` : ""}`, remarks, evidence };
  };
}
