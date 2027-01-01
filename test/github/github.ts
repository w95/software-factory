// A pretend GitHub: real Git over HTTP, and the part of the API that the factory uses. It checks logins and permissions like the real one.
import { execFileSync, spawn } from "node:child_process";
import { createPublicKey, createVerify, generateKeyPairSync, randomBytes, type KeyObject } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";

export interface Job { name: string; status: string; conclusion: string | null; log: string; id: number; done: Date; run: number; attempt: number; }
export async function pretendGitHub(files: Record<string, string>, rules: { /** What the CI system says about the files of a commit. */ ci?: (read: (f: string) => string, attempt: number, sha: string) => { ok: boolean; log: string } | null; mustBeUpToDate?: boolean; /** Answers 503 to everything while true. */ down?: () => boolean; /** Answers this to every question about deployments, if it is not 0. */ odd?: () => number; /** The app may run checks again. */ mayRerun?: boolean; blocked?: () => string | null; /** Where others reach it. */ host?: string; /** False: an app from before "deployments" was needed. */ mayDeploy?: boolean; /** The product's own pipeline. It gets each new deployment, and a way to report. */ pipeline?: (d: { id: number; sha: string; task: string; environment: string }, report: (state: string, description?: string) => void) => void } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "github-")), repo = "acme/shop", dir = path.join(root, `${repo}.git`), work = path.join(root, "work");
  const git = (args: string[], cwd = dir, input?: string) => execFileSync("git", ["-c", "user.name=Ann", "-c", "user.email=ann@example.com", "-c", "safe.bareRepository=all", ...args], { cwd, encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"] }).trim();
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", dir]); execFileSync("git", ["clone", "-q", dir, work], { stdio: "ignore" });
  const save = (f: Record<string, string>, branch = "main", message = "Change") => {
    git(["fetch", "-q", "origin"], work); git(["checkout", "-q", "-B", branch, ...(ref(branch) ? [`origin/${branch}`] : [])], work);
    for (const [name, text] of Object.entries(f)) { execFileSync("mkdir", ["-p", path.dirname(path.join(work, name))]); writeFileSync(path.join(work, name), text); }
    git(["add", "-A"], work); git(["commit", "-q", "-m", message], work); git(["push", "-q", "origin", branch], work); return git(["rev-parse", "HEAD"], work);
  };
  const ref = (b: string) => { try { return git(["rev-parse", "--verify", "--quiet", `refs/heads/${b}`]); } catch { return null; } };
  let key: KeyObject = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey;
  const tokens = new Map<string, any>(), pulls: any[] = [], jobs = new Map<string, Job[]>(), lines: any[] = [], talk: any[] = [], reviews: any[] = [], asked = new Map<string, number>();
  const people: Record<string, string> = { ann: "admin", bob: "read" }, seen: string[] = [], refused: string[] = [], pushes: string[] = [], deployments: any[] = [], reruns: string[] = [];
  let next = 1, base = "", logs = "", waitForCi = 0;
  const go = (sha: string, run: number, attempt: number) => {
    const r = rules.ci!((f) => git(["show", `${sha}:${f}`]), attempt, sha); if (!r) return;
    const job: Job = { id: next++, run, attempt, name: "test", status: "in_progress", conclusion: null, log: r.log, done: new Date() }; jobs.set(sha, [job]);
    setTimeout(() => Object.assign(job, { status: "completed", conclusion: r.ok ? "success" : "failure", done: new Date() }), waitForCi || 150);
  };
  const ci = (sha: string) => { if (!rules.ci) return []; if (!jobs.has(sha)) { jobs.set(sha, []); go(sha, next++, 1); } return jobs.get(sha)!; };
  const conflict = (sha: string) => { try { git(["merge-tree", "--write-tree", "main", sha]); return false; } catch { return true; } };
  const shape = (p: any) => {
    if (p.state === "open" && ref(p.branch)) p.sha = ref(p.branch);
    const id = `${p.sha} ${ref("main")}`, n = (asked.get(id) ?? 0) + 1; asked.set(id, n);
    const clash = p.state === "open" && conflict(p.sha), behind = rules.mustBeUpToDate && git(["merge-base", "main", p.sha]) !== ref("main");
    // The real one also answers "null" the first time, and works it out in the meantime.
    return { number: p.number, html_url: `${base}/${repo}/pull/${p.number}`, state: p.state, title: p.title, body: p.body, merged_at: p.merged_at ?? null, merge_commit_sha: p.merge ?? null, merged_by: p.by ? { login: p.by } : null, head: { sha: p.sha, ref: p.branch }, mergeable: n < 2 ? null : !clash, mergeable_state: n < 2 ? "unknown" : clash ? "dirty" : behind ? "behind" : "clean" };
  };
  const mergeNow = (p: any, by: string) => { const tree = git(["merge-tree", "--write-tree", "main", p.sha]), c = git(["commit-tree", tree, "-p", "main"], dir, p.title); git(["update-ref", "refs/heads/main", c]); Object.assign(p, { state: "closed", merged_at: new Date().toISOString(), merge: c, by }); };

  const server = createServer(async (q: IncomingMessage, r: ServerResponse) => {
    const url = new URL(q.url!, "http://x"), send = (status: number, body: any) => { if (status >= 400) refused.push(`${status} ${q.method} ${url.pathname}`); r.writeHead(status, { "content-type": typeof body === "string" ? "text/plain" : "application/json" }).end(typeof body === "string" ? body : JSON.stringify(body)); };
    if (url.pathname.startsWith("/logs/")) { if (q.headers.authorization) return send(400, "a login was sent to the log storage"); return send(200, [...jobs.values()].flat().find((j) => j.id === Number(url.pathname.slice(6)))!.log); }
    if (url.pathname.includes(".git/")) {
      if (rules.down?.()) return r.writeHead(503).end();
      const auth = Buffer.from((q.headers.authorization ?? "").replace("Basic ", ""), "base64").toString().replace("x-access-token:", ""), t = tokens.get(auth), push = url.pathname.endsWith("git-receive-pack") || url.search.includes("git-receive-pack");
      if (!t || (push && t.permissions.contents !== "write")) return r.writeHead(401, { "www-authenticate": "Basic" }).end();
      if (push && q.method === "POST") pushes.push(url.pathname);
      const cgi = spawn("git", ["-c", "safe.bareRepository=all", "http-backend"], { env: { ...process.env, GIT_PROJECT_ROOT: root, GIT_HTTP_EXPORT_ALL: "1", REMOTE_USER: "factory", PATH_INFO: url.pathname, QUERY_STRING: url.search.slice(1), REQUEST_METHOD: q.method!, CONTENT_TYPE: q.headers["content-type"] ?? "", ...(q.headers["content-encoding"] ? { HTTP_CONTENT_ENCODING: q.headers["content-encoding"] as string } : {}), ...(q.headers["git-protocol"] ? { GIT_PROTOCOL: q.headers["git-protocol"] as string } : {}) } });
      const out: Buffer[] = []; cgi.stdin.on("error", () => {}); q.pipe(cgi.stdin); cgi.stdout.on("data", (d) => out.push(d));
      cgi.on("close", () => { const all = Buffer.concat(out), at = all.indexOf("\r\n\r\n"), head = all.subarray(0, at).toString().split("\r\n").map((l) => l.split(": ") as [string, string]); const status = Number(head.find(([k]) => k === "Status")?.[1]?.split(" ")[0] ?? 200); r.writeHead(status, Object.fromEntries(head.filter(([k]) => k !== "Status"))).end(all.subarray(at + 4)); });
      return;
    }
    let text = ""; for await (const c of q) text += c;
    if (rules.down?.()) return send(503, { message: "Service unavailable" });
    const body = text ? JSON.parse(text) : {}, p = url.pathname.replace("/api/v3", ""), auth = (q.headers.authorization ?? "").replace("Bearer ", "");
    seen.push(`${q.method} ${p}`);
    if (p.startsWith("/app-manifests/")) { const pair = generateKeyPairSync("rsa", { modulusLength: 2048 }); key = pair.publicKey; return send(201, { id: 77, slug: "my-factory", pem: pair.privateKey.export({ type: "pkcs1", format: "pem" }) }); }
    if (p.endsWith("/installation") || p.startsWith("/app")) {
      const [h, b, s] = auth.split("."), claims = b ? JSON.parse(Buffer.from(b, "base64url").toString()) : {};
      if (!s || !createVerify("RSA-SHA256").update(`${h}.${b}`).verify(key, Buffer.from(s, "base64url")) || claims.iss !== "77" || claims.exp - claims.iat > 660 || claims.exp < Date.now() / 1000) return send(401, { message: "A JSON web token could not be decoded" });
      if (p.endsWith("/installation")) return p.startsWith(`/repos/${repo}/`) ? send(200, { id: 5 }) : send(404, { message: "Not Found" });
      if (p === "/app/installations") return send(200, [{ id: 5, account: { login: "acme" } }]);
      if (body.permissions.actions === "write" && rules.mayRerun === false) return send(422, { message: "The permissions requested are not granted to this installation." });
      if (body.permissions.deployments && rules.mayDeploy === false) return send(422, { message: "The permissions requested are not granted to this installation." });
      const token = `ghs_${randomBytes(12).toString("hex")}`; tokens.set(token, body); return send(201, { token, expires_at: new Date(Date.now() + 3_600_000).toISOString() });
    }
    const t = tokens.get(auth);
    if (!t) return send(401, { message: "Bad credentials" });
    if (!t.repositories.includes("shop") || !p.startsWith(`/repos/${repo}`)) return send(404, { message: "Not Found" });
    const at = p.slice(`/repos/${repo}`.length), write = (k: string) => t.permissions[k] === "write", one = url.searchParams.get("page") === "2" ? () => [] : (x: any[]) => x; let m;
    if (q.method === "GET" && at === "") return send(200, { default_branch: "main" });
    if ((m = at.match(/^\/git\/ref\/heads\/(.+)$/))) { const sha = ref(m[1]!); return sha ? send(200, { object: { sha } }) : send(404, { message: "Not Found" }); }
    if ((m = at.match(/^\/git\/commits\/(\w+)$/))) return send(200, { tree: { sha: git(["rev-parse", `${m[1]}^{tree}`]) } });
    if (q.method === "GET" && at === "/pulls") return send(200, pulls.filter((x) => `acme:${x.branch}` === url.searchParams.get("head")).map(shape).reverse());
    if (q.method === "POST" && at === "/pulls") { if (!write("pull_requests")) return send(403, { message: "Resource not accessible by integration" }); if (pulls.some((x) => x.branch === body.head && x.state === "open")) return send(422, { message: "Validation Failed", errors: [{ message: "A pull request already exists" }] }); const x = { number: next++, branch: body.head, title: body.title, body: body.body, state: "open", sha: ref(body.head) }; pulls.push(x); return send(201, shape(x)); }
    if ((m = at.match(/^\/pulls\/(\d+)$/))) return send(200, shape(pulls.find((x) => x.number === Number(m![1]))));
    if ((m = at.match(/^\/pulls\/(\d+)\/merge$/))) {
      const x = pulls.find((y) => y.number === Number(m![1])), now = shape(x), no = rules.blocked?.();
      if (!write("contents")) return send(403, { message: "Resource not accessible by integration" });
      if (body.sha !== now.head.sha) return send(409, { message: "Head branch was modified. Review and try the merge again." });
      if (x.merged_at || conflict(x.sha) || no) return send(405, { message: no ?? "Pull Request is not mergeable" });
      mergeNow(x, "my-factory[bot]"); return send(200, { merged: true, sha: x.merge });
    }
    if (at.startsWith("/deployments")) {
      const no = rules.odd?.(); if (no) return send(no, { message: "Something odd" });
      if (!t.permissions.deployments) return send(403, { message: "Resource not accessible by integration" });
      const page = Number(url.searchParams.get("page") ?? 1), size = Number(url.searchParams.get("per_page") ?? 30), shown = (d: any) => ({ id: d.id, sha: d.sha, ref: d.ref, task: d.task, environment: d.environment, payload: d.payload });
      if (q.method === "GET" && at === "/deployments") return send(200, deployments.filter((d) => ["sha", "environment"].every((k) => !url.searchParams.get(k) || d[k] === url.searchParams.get(k))).reverse().slice((page - 1) * size, page * size).map(shown));
      if (q.method === "POST" && at === "/deployments") {
        if (!write("deployments")) return send(403, { message: "Resource not accessible by integration" });
        let sha = ""; try { sha = git(["rev-parse", "--verify", "--quiet", `${body.ref}^{commit}`]); } catch { return send(422, { message: `No ref found for: ${body.ref}` }); }
        // The real one merges the main branch into it, or looks at checks, unless it is told not to.
        if (body.auto_merge !== false || !Array.isArray(body.required_contexts) || body.required_contexts.length) return send(409, { message: "Conflict merging main" });
        const d = { id: next++, sha, ref: body.ref, task: body.task, environment: body.environment, payload: body.payload, statuses: [] as any[] }; deployments.push(d); send(201, shown(d));
        rules.pipeline?.(d, (state, description = "") => { if (state === "success") for (const x of deployments) if (x !== d && x.environment === d.environment && x.statuses.some((s: any) => s.state === "success")) x.statuses.push({ id: next++, state: "inactive" }); d.statuses.push({ id: next++, state, description, log_url: `${base}/${repo}/actions/runs/${d.id}` }); });
        return;
      }
      const d = deployments.find((x) => x.id === Number(at.split("/")[2])); if (!d) return send(404, { message: "Not Found" });
      return send(200, at.endsWith("/statuses") ? [...d.statuses].reverse() : shown(d));
    }
    if (/^\/pulls\/\d+\/comments$/.test(at)) return send(200, one(lines));
    if (/^\/issues\/\d+\/comments$/.test(at)) return send(200, one(talk));
    if (/^\/pulls\/\d+\/reviews$/.test(at)) return send(200, one(reviews));
    if ((m = at.match(/^\/collaborators\/([^/]+)\/permission$/))) return people[m[1]!] ? send(200, { permission: people[m[1]!] }) : send(404, { message: "Not Found" });
    if ((m = at.match(/^\/commits\/(\w+)\/check-runs$/))) return send(200, { check_runs: ci(m[1]!).map((j) => ({ id: j.id, name: j.name, status: j.status, conclusion: j.conclusion, completed_at: j.status === "completed" ? j.done.toISOString() : null, details_url: `${base}/${repo}/actions/runs/${j.run}/job/${j.id}`, app: { slug: "github-actions" }, output: {} })) });
    if ((m = at.match(/^\/commits\/(\w+)\/status$/))) return send(200, { statuses: [] });
    if (at === "/actions/runs") return send(200, { workflow_runs: ci(url.searchParams.get("head_sha")!).map((j) => ({ id: j.run, run_attempt: j.attempt, name: "CI", status: j.status, conclusion: j.conclusion, html_url: "" })) });
    if ((m = at.match(/^\/actions\/runs\/(\d+)\/rerun-failed-jobs$/))) {
      if (!write("actions")) return send(403, { message: "Resource not accessible by integration" });
      const [sha, [job]] = [...jobs].find(([, l]) => l[0]?.run === Number(m![1]))! as [string, Job[]]; if (job!.status !== "completed") return send(403, { message: "This workflow is already running" });
      reruns.push(sha); go(sha, job!.run, job!.attempt + 1); return send(201, {});
    }
    if ((m = at.match(/^\/actions\/jobs\/(\d+)\/logs$/))) return r.writeHead(302, { location: `${logs}/logs/${m[1]}` }).end();
    send(404, { message: `no such address in the pretend GitHub: ${q.method} ${p}` });
  });
  const git0 = save(files, "main", "Start"); void git0;
  await new Promise<void>((ok) => server.listen(0, ok));
  // Logs are on another server, as in the real one. A login must not follow there.
  const storage = createServer((q, r) => server.emit("request", q, r));
  await new Promise<void>((ok) => storage.listen(0, ok));
  const host = rules.host ?? "127.0.0.1"; base = `http://${host}:${(server.address() as { port: number }).port}`; logs = `http://${host}:${(storage.address() as { port: number }).port}`;
  const say = (list: any[], by: string, text: string, more = {}) => { list.push({ id: next++, user: { login: by, type: by.endsWith("[bot]") ? "Bot" : "User" }, body: text, updated_at: new Date().toISOString(), submitted_at: new Date().toISOString(), html_url: "", ...more }); };
  return {
    url: base, repo, dir, git, save, ref, pulls, jobs, seen, refused, pushes, reruns, deployments, setKey: (k: string) => { key = createPublicKey(k); }, slowCi: (ms: number) => { waitForCi = ms; },
    comment: (by: string, text: string, file = "src/app.js", line = 1) => say(lines, by, text, { path: file, line }), talk: (by: string, text: string) => say(talk, by, text), review: (by: string, text: string, state = "CHANGES_REQUESTED") => say(reviews, by, text, { state }),
    mergeAs: (by: string) => mergeNow(pulls.at(-1), by), close: () => new Promise((ok) => { storage.closeAllConnections(); storage.close(); server.closeAllConnections(); server.close(ok); }),
  };
}
