import { createSign } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { AskPerson, NotYet } from "../engine/types.ts";
import type { Home } from "../runner/home.ts";
import { APP } from "../runner/vault.ts";
import type { CheckRun, Comment, Deployment, GitHost, Pull } from "./host.ts";

export interface App { id: number; slug: string; key: string; }
/** From the file where it was made, or from the vault, for example in a cluster. */
export const readApp = (home: Home): App | null => { const text = existsSync(home.key("github-app.json")) ? readFileSync(home.key("github-app.json"), "utf8") : home.opened?.[APP]; return text ? JSON.parse(text) : null; };
export const apiOf = (github: string) => (github === "https://github.com" ? "https://api.github.com" : `${github}/api/v3`);
/** What the app may do. "actions" lets it run a failed check again. "deployments" lets it ask a product's own pipeline to put a commit live. It cannot change workflow files, settings or members. */
export const PERMISSIONS = { contents: "write", pull_requests: "write", checks: "read", statuses: "read", actions: "write", deployments: "write", metadata: "read" };
/** An app that was made before "deployments" was needed does not have it. GitHub refuses a whole login that asks for too much, so an ordinary one does not ask for it. */
const READ = Object.fromEntries(Object.keys(PERMISSIONS).filter((k) => k !== "deployments").map((k) => [k, "read"]));
const DEPLOY = { deployments: "write", contents: "read", metadata: "read" };
const b64 = (x: string | Buffer) => Buffer.from(x).toString("base64url");

class ApiError extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } }

/** The factory's own identity on GitHub. The app's key stays in this process. Everything else uses logins that end after an hour. */
export class GitHub implements GitHost {
  private home: Home;
  private api: string;
  private github: string;
  private tokens = new Map<string, { token: string; until: number }>();
  private installations = new Map<string, number>();
  private writers = new Map<string, { may: boolean; until: number }>();
  constructor(home: Home, github: string) { this.home = home; this.github = github; this.api = apiOf(github); }

  private async call(auth: string, method: string, path: string, body?: object, raw = false): Promise<any> {
    let r: Response;
    try { r = await fetch(`${this.api}${path}`, { method, headers: { authorization: `Bearer ${auth}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "software-factory", ...(body ? { "content-type": "application/json" } : {}) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(30_000) }); }
    catch (e) { throw new NotYet(`GitHub does not answer: ${(e as Error).message}`); }
    if (r.status >= 500) throw new NotYet(`GitHub has a problem (${r.status})`);
    if (r.status === 429 || (r.status === 403 && (r.headers.get("x-ratelimit-remaining") === "0" || r.headers.has("retry-after")))) throw new NotYet("GitHub asks the factory to slow down");
    const text = await r.text();
    if (!r.ok) { let m = text; try { const j = JSON.parse(text); m = [j.message, ...(j.errors ?? []).map((x: any) => x.message ?? x.code)].filter(Boolean).join(". "); } catch { /* not JSON */ } throw new ApiError(r.status, `GitHub refused ${method} ${path.split("?")[0]} (${r.status}): ${m.slice(0, 300)}`); }
    return raw ? text : text ? JSON.parse(text) : null;
  }
  private asApp(): string {
    const app = readApp(this.home);
    if (!app) throw new Error('the factory has no GitHub app yet. Make it with "node src/cli.ts github-app"');
    const now = Math.floor(Date.now() / 1000), text = `${b64(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64(JSON.stringify({ iat: now - 60, exp: now + 540, iss: String(app.id) }))}`;
    return `${text}.${b64(createSign("RSA-SHA256").update(text).sign(app.key))}`;
  }
  async login(repository: string, access: "read" | "write" | "rerun" | "deploy"): Promise<string> {
    const id = `${access} ${repository}`, known = this.tokens.get(id);
    if (known && known.until > Date.now() + 5 * 60_000) return known.token;
    const app = this.asApp();
    let at = this.installations.get(repository);
    if (!at) {
      try { at = (await this.call(app, "GET", `/repos/${repository}/installation`)).id as number; }
      catch (e) { if (e instanceof ApiError && e.status === 404) throw new Error(`the factory's GitHub app is not installed on ${repository}`); throw e; }
      this.installations.set(repository, at);
    }
    const t = await this.call(app, "POST", `/app/installations/${at}/access_tokens`, { repositories: [repository.split("/")[1]], permissions: access === "deploy" ? DEPLOY : access === "rerun" ? { actions: "write", metadata: "read" } : access === "write" ? { contents: "write", pull_requests: "write", metadata: "read" } : READ });
    this.tokens.set(id, { token: t.token, until: Date.parse(t.expires_at) });
    return t.token;
  }
  private async get(repository: string, path: string, raw = false) { return this.call(await this.login(repository, "read"), "GET", `/repos/${repository}${path}`, undefined, raw); }
  private async all(repository: string, path: string, field?: string): Promise<any[]> {
    const out: any[] = [];
    for (let page = 1; page <= 20; page++) { const r = await this.get(repository, `${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`), list = field ? r[field] : r; out.push(...list); if (list.length < 100) return out; }
    throw new Error(`more than 2000 results for ${path}`);
  }
  private missing = (e: unknown) => { if (e instanceof ApiError && e.status === 404) return null; throw e; };

  async branchHead(repository: string, branch: string) {
    const ref = await this.get(repository, `/git/ref/heads/${branch}`).catch(this.missing);
    if (!ref) return null;
    return { commit: ref.object.sha as string, tree: (await this.get(repository, `/git/commits/${ref.object.sha}`)).tree.sha as string };
  }
  async mainBranch(repository: string) {
    const name = (await this.get(repository, "")).default_branch as string;
    return (await this.branchHead(repository, name).catch((e) => { if (e instanceof ApiError && e.status === 409) return null; throw e; })) ? name : null;
  }
  private shape = (p: any): Pull => ({ number: p.number, url: p.html_url, state: p.merged_at ? "merged" : p.state, head: p.head.sha, merge_commit: p.merged_at ? p.merge_commit_sha : null, merged_by: p.merged_by?.login ?? null, conflict: p.mergeable === null || p.mergeable === undefined ? null : !p.mergeable, behind: p.mergeable_state === "behind" });
  async pull(repository: string, branch: string) {
    const [found] = await this.get(repository, `/pulls?state=all&head=${encodeURIComponent(`${repository.split("/")[0]}:${branch}`)}`);
    return found ? this.shape(await this.get(repository, `/pulls/${found.number}`)) : null;
  }
  async openPull(repository: string, p: { branch: string; title: string; body: string }) {
    const base = (await this.get(repository, "")).default_branch;
    return this.shape(await this.call(await this.login(repository, "write"), "POST", `/repos/${repository}/pulls`, { title: p.title, head: p.branch, base, body: p.body }));
  }

  async checks(repository: string, commit: string): Promise<CheckRun[]> {
    const [runs, status, workflows] = await Promise.all([
      this.all(repository, `/commits/${commit}/check-runs?filter=latest`, "check_runs"),
      this.get(repository, `/commits/${commit}/status?per_page=100`),
      this.all(repository, `/actions/runs?head_sha=${commit}`, "workflow_runs"),
    ]);
    const fail = ["failure", "timed_out", "startup_failure"], person = ["action_required", "cancelled", "stale"];
    const state = (done: boolean, c: string): CheckRun["state"] => (!done ? "waiting" : fail.includes(c) ? "fail" : person.includes(c) ? "person" : "pass");
    const runOf = (r: any) => workflows.find((w) => String(w.id) === String(r.details_url ?? "").match(/\/actions\/runs\/(\d+)/)?.[1]);
    // For a moment after a new try has started, GitHub still shows the old failure.
    const old = (r: any) => { const w = runOf(r); return w && w.run_attempt > 1 && w.status !== "completed" && r.status === "completed" && r.conclusion !== "success"; };
    const out: CheckRun[] = runs.map((r) => ({ name: r.name, run: runOf(r) ? String(runOf(r).id) : null, attempt: runOf(r)?.run_attempt ?? 1, state: old(r) ? "waiting" : state(r.status === "completed", r.conclusion), finished: r.completed_at ? new Date(r.completed_at) : null, log: () => this.log(repository, r) }));
    for (const s of status.statuses) out.push({ name: s.context, run: null, attempt: 1, state: s.state === "pending" ? "waiting" : s.state === "success" ? "pass" : "fail", finished: new Date(s.updated_at), log: async () => `${s.description ?? ""} ${s.target_url ?? ""}`.trim() });
    // A workflow that has not started any job yet shows up only here.
    for (const w of workflows) if (w.status !== "completed" || ["action_required", "startup_failure"].includes(w.conclusion)) out.push({ name: w.name, run: null, attempt: w.run_attempt ?? 1, state: state(w.status === "completed", w.conclusion), finished: null, log: async () => w.html_url });
    return out;
  }
  async rerun(repository: string, run: string) {
    let token: string;
    try { token = await this.login(repository, "rerun"); } catch (e) { if (e instanceof ApiError && [403, 422].includes(e.status)) return false; throw e; }
    try { await this.call(token, "POST", `/repos/${repository}/actions/runs/${run}/rerun-failed-jobs`); return true; }
    catch (e) { if (e instanceof ApiError && [403, 404, 409, 422].includes(e.status)) return false; throw e; }
  }
  private async log(repository: string, r: any): Promise<string> {
    const said = [r.output?.title, r.output?.summary, r.output?.text].filter(Boolean).join("\n").slice(0, 2000);
    if (r.app?.slug !== "github-actions") return said || r.details_url || "";
    const text = await this.get(repository, `/actions/jobs/${r.id}/logs`, true).catch((e) => { if (e instanceof ApiError) return ""; throw e; }) as string;
    // Colors and the time at the start of each line only cost tokens. What comes after the error is cleaning up.
    const lines = text.replaceAll(/\u001b\[[0-9;]*m/g, "").split("\n").map((l) => l.replace(/^\ufeff?\d{4}-\d\d-\d\dT[\d:.]+Z /, "").trimEnd()), end = lines.findLastIndex((l) => l.startsWith("##[error]"));
    return lines.slice(0, end === -1 ? undefined : end + 1).join("\n").slice(-4000) || said;
  }

  private async mayWrite(repository: string, user: any): Promise<boolean> {
    if (!user || user.type === "Bot") return false;
    const id = `${repository} ${user.login}`, known = this.writers.get(id);
    if (known && known.until > Date.now()) return known.may;
    const r = await this.get(repository, `/collaborators/${user.login}/permission`).catch(this.missing), may = ["admin", "write"].includes(r?.permission);
    this.writers.set(id, { may, until: Date.now() + 5 * 60_000 });
    return may;
  }
  async requests(repository: string, pull: number): Promise<Comment[]> {
    const [lines, talk, reviews] = await Promise.all([this.all(repository, `/pulls/${pull}/comments`), this.all(repository, `/issues/${pull}/comments`), this.all(repository, `/pulls/${pull}/reviews`)]);
    const found = [
      ...lines.map((c) => ({ id: `line-${c.id}`, user: c.user, at: c.updated_at, where: `${c.path}${c.line ? `:${c.line}` : ""}`, text: c.body, url: c.html_url })),
      // Ordinary talk is not a request. This one is meant for the factory.
      ...talk.filter((c) => /^\s*\/factory\b/i.test(c.body ?? "")).map((c) => ({ id: `talk-${c.id}`, user: c.user, at: c.updated_at, where: "the conversation", text: c.body.replace(/^\s*\/factory\b/i, ""), url: c.html_url })),
      ...reviews.filter((r) => r.state === "CHANGES_REQUESTED" && r.body?.trim()).map((r) => ({ id: `review-${r.id}`, user: r.user, at: r.submitted_at, where: "a review", text: r.body, url: r.html_url })),
    ], out: Comment[] = [];
    // Text that GitHub does not show to people must not reach the agent either.
    for (const c of found) { const text = String(c.text ?? "").replaceAll(/<!--[\s\S]*?(-->|$)/g, "").trim().slice(0, 4000); if (text && (await this.mayWrite(repository, c.user))) out.push({ id: c.id, by: c.user.login, at: new Date(c.at), where: c.where, text, url: c.url }); }
    return out.sort((x, y) => +x.at - +y.at);
  }

  /** GitHub says 422 when the app does not have a permission, and 403 when the owner has not accepted it yet. */
  private async deployer(repository: string): Promise<string> {
    try { return await this.login(repository, "deploy"); }
    catch (e) { if (e instanceof ApiError && [403, 422].includes(e.status)) throw new AskPerson(`The factory's GitHub app may not deploy ${repository} yet. On GitHub, open Settings > Developer settings > GitHub Apps > ${readApp(this.home)?.slug ?? "the factory's app"} > Permissions, set Deployments to "Read and write", save, then accept the new permission under Settings > Applications`); throw e; }
  }
  async mayDeploy(repository: string) { await this.deployer(repository); }
  private async shown(repository: string, environment: string, d: any): Promise<Deployment> {
    const list = (await this.call(await this.deployer(repository), "GET", `/repos/${repository}/deployments/${d.id}/statuses?per_page=100`)) as any[];
    // "inactive" comes on top when a later deployment took over, and says nothing about how this one went.
    const last = list.filter((s) => s.state !== "inactive").sort((a, b) => b.id - a.id)[0], payload = typeof d.payload === "string" ? (() => { try { return JSON.parse(d.payload); } catch { return null; } })() : d.payload;
    const link = [last?.log_url, last?.target_url].find((u) => typeof u === "string" && /^https?:\/\//.test(u));
    return { id: d.id, key: String(payload?.factory ?? ""), url: link ?? `${this.github}/${repository}/deployments/${encodeURIComponent(environment)}`, state: last?.state === "success" ? "done" : ["failure", "error"].includes(last?.state) ? "failed" : "waiting", said: String(last?.description ?? "").slice(0, 300) };
  }
  async deployed(repository: string, d: { key: string; commit: string; environment: string }) {
    const token = await this.deployer(repository), at = `/repos/${repository}/deployments`;
    for (let page = 1; page <= 20; page++) {
      const there = (await this.call(token, "GET", `${at}?sha=${d.commit}&environment=${encodeURIComponent(d.environment)}&per_page=100&page=${page}`)) as any[];
      for (const x of there) { const known = await this.shown(repository, d.environment, x); if (known.key === d.key) return known; }
      if (there.length < 100) break;
    }
    return null;
  }
  async deploy(repository: string, d: { key: string; commit: string; environment: string; back: boolean; text: string }) {
    const known = await this.deployed(repository, d); if (known) return known;
    const token = await this.deployer(repository), at = `/repos/${repository}/deployments`;
    // Exactly this commit, and no merge of the main branch into it. What GitHub calls required checks was looked at before the merge.
    const made = await this.call(token, "POST", at, { ref: d.commit, task: d.back ? "rollback" : "deploy", auto_merge: false, required_contexts: [], environment: d.environment, production_environment: true, transient_environment: false, description: d.text.slice(0, 140), payload: { factory: d.key } })
      .catch((e) => { if (e instanceof ApiError && [403, 404, 409, 422].includes(e.status)) throw new AskPerson(e.message); throw e; });
    if (!made?.id || made.sha !== d.commit) throw new AskPerson(`GitHub did not make a deployment of ${d.commit.slice(0, 12)}${made?.message ? `: ${String(made.message).slice(0, 200)}` : ""}`);
    return this.shown(repository, d.environment, made);
  }
  async deployment(repository: string, environment: string, id: number) { return this.shown(repository, environment, await this.call(await this.deployer(repository), "GET", `/repos/${repository}/deployments/${id}`)); }

  async merge(repository: string, pull: number, commit: string, method: string) {
    try { await this.call(await this.login(repository, "write"), "PUT", `/repos/${repository}/pulls/${pull}/merge`, { sha: commit, merge_method: method }); return { merged: true as const }; }
    catch (e) {
      if (e instanceof ApiError && e.status === 409) return { merged: false as const, reason: "changed" as const, detail: e.message };
      if (e instanceof ApiError && (e.status === 405 || e.status === 422)) return { merged: false as const, reason: "not allowed yet" as const, detail: e.message };
      throw e;
    }
  }
}
