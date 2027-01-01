import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NotYet, type Component } from "../engine/types.ts";
import type { Entry, Place } from "../undone/undone.ts";
import type { Home } from "./home.ts";
import { withoutRefs } from "./refs.ts";

const MAX = 200 * 1024 * 1024;
export function run(cmd: string, args: string[], o: { cwd?: string; env?: Record<string, string>; input?: string | Buffer } = {}): Promise<Buffer> {
  return new Promise((ok, no) => {
    const child = execFile(cmd, args, { cwd: o.cwd, env: { ...process.env, ...o.env }, encoding: "buffer", maxBuffer: MAX }, (e, out, err) => (e ? no(Object.assign(new Error(`${cmd} ${args[0]}: ${err.toString().trim() || e.message}`), { stdout: e.code === 1 ? out.toString() : "" })) : ok(out)));
    child.stdin!.on("error", () => {}); child.stdin!.end(o.input ?? "");
  });
}
/** The first line of a commit and the name of a pull request. Never cut in the middle of a word. */
export function titleOf(v: { title?: string; summary?: string }, otherwise: string): string {
  const text = withoutRefs(((v.title?.trim() || v.summary?.trim() || otherwise).split("\n")[0]!).trim());
  if (text.length <= 72) return text;
  const cut = text.slice(0, 70), at = cut.lastIndexOf(" ");
  return `${(at > 30 ? cut.slice(0, at) : cut).replace(/[\s,.;:]+$/, "")}…`;
}
/** Trouble on the way to the Git service passes. A wrong name or a missing permission does not. */
const PASSES = /could not resolve host|failed to connect|couldn't connect|connection (?:refused|reset|timed out)|operation timed out|timed out|early eof|unexpected disconnect|remote end hung up|returned error: (?:429|5\d\d)/i;
const online = <T>(work: Promise<T>): Promise<T> => work.catch((e: Error) => { throw PASSES.test(e.message) ? new NotYet(`the Git service does not answer: ${e.message.split("\n").at(-1)!.slice(0, 200)}`) : e; });
const isLocal = (repository: string) => /^[./]/.test(repository);

/**
 * Reads code on the trusted side. Sandboxes get plain files: no history, no address and no
 * login of the repository.
 */
export class Repos {
  private home: Home;
  private root: string;
  private queue = new Map<string, Promise<unknown>>();
  private github: string;
  /** Gives a login that can read one repository, if the factory has one. */
  private login: (repository: string) => Promise<string | null>;
  constructor(home: Home, root: string, github = "https://github.com", login: (repository: string) => Promise<string | null> = async () => null) { this.home = home; this.root = root; this.github = github; this.login = login; }

  /** A path is relative to the factory folder. Anything without a host is on GitHub. */
  address(repository: string): string { return isLocal(repository) ? path.resolve(this.root, repository) : /:\/\/|^git@/.test(repository) ? repository : `${this.github}/${repository}.git`; }
  local(repository: string): string | null { return isLocal(repository) ? path.resolve(this.root, repository) : null; }

  private async oneAtATime<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const before = this.queue.get(key) ?? Promise.resolve(), mine = before.catch(() => {}).then(fn);
    this.queue.set(key, mine);
    return mine;
  }
  private signedIn(token: string | undefined): Record<string, string> {
    return { GIT_TERMINAL_PROMPT: "0", ...(token ? { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: `http.${this.github}/.extraHeader`, GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}` } : {}) };
  }
  // The copy is named with GIT_DIR and never found through the working folder: Git refuses that where safe.bareRepository is "explicit".
  private async mirror(repository: string): Promise<string> {
    const url = this.address(repository), dir = this.home.at("repos", createHash("sha256").update(url).digest("hex").slice(0, 16));
    // The token goes in the environment, so it is not in a file or in the list of processes.
    const own = url.startsWith(`${this.github}/`);
    const env = this.signedIn(own ? (await this.login(repository)) ?? this.home.secrets().GITHUB_READ_TOKEN : undefined);
    await this.oneAtATime(dir, async () => {
      if (!existsSync(dir)) await online(run("git", ["clone", "--quiet", "--bare", url, dir], { env }));
      else await online(run("git", ["fetch", "--quiet", "--prune", "origin", "+refs/heads/*:refs/heads/*"], { env: { ...env, GIT_DIR: dir } }));
    });
    return dir;
  }
  /** Where new work starts: the newest commit of the main branch, or in a trial the commit from which the old work started. */
  async head(c: Component): Promise<string> {
    const env = { GIT_DIR: await this.mirror(c.repository) };
    if (c.at) try { return (await run("git", ["rev-parse", "--verify", "--quiet", `${c.at.commit}^{commit}`], { env })).toString().trim(); } catch { throw new Error(`the commit ${c.at.commit.slice(0, 12)}, where the old work started, is not in ${c.repository} any more`); }
    return (await run("git", ["rev-parse", "HEAD"], { env })).toString().trim();
  }

  /** Where these commits stand in the main branch and what came after them, from one look at the newest version. A commit that is not in its history has no place. */
  async after(c: Component, commits: string[]): Promise<Map<string, Place>> {
    const GIT_DIR = await this.mirror(c.repository), git = async (...args: string[]) => (await run("git", args, { env: { GIT_DIR } })).toString(), there: string[] = [];
    // Git says "no" with the code 1. Anything else is a commit that it does not have, which is the same answer here.
    for (const x of commits) if (/^[0-9a-f]{40,64}$/.test(x) && (await git("merge-base", "--is-ancestor", x, "HEAD").then(() => true, () => false))) there.push(x);
    if (!there.length) return new Map();
    const oldest = (await git("merge-base", "--octopus", "HEAD", ...there)).trim(), before = (await git("rev-parse", "--verify", "--quiet", `${oldest}^1`).catch(() => "")).trim();
    const all = new Map((await git("log", "--topo-order", "--format=%H%x1f%P%x1f%ct%x1f%B%x1e", "HEAD", ...(before ? [`^${before}`] : []))).split("\x1e").map((x) => x.replace(/^\n/, "").split("\x1f")).filter((x) => x.length === 4).map(([id, parents, at, text], n) => [id!, { id: id!, parents: parents!.split(" ").filter(Boolean), at: new Date(Number(at) * 1000), text: text!, n }]));
    const line: string[] = []; for (let x = (await git("rev-parse", "HEAD")).trim(); all.has(x); x = all.get(x)!.parents[0] ?? "") line.unshift(x);
    const seen = new Set<string>(), steps = line.map((id): Entry => {
      const mine: string[] = [], open = [id]; while (open.length) { const x = open.pop()!; if (seen.has(x) || !all.has(x)) continue; seen.add(x); mine.push(x); open.push(...all.get(x)!.parents); }
      return { id, at: all.get(id)!.at, commits: mine.map((x) => all.get(x)!).sort((a, b) => b.n - a.n).map(({ id, text }) => ({ id, text })) };
    });
    // A commit can also have come in with a merge. Then that step itself may have undone it again.
    return new Map(there.flatMap((x) => { const n = steps.findIndex((s) => s.commits.some((k) => k.id === x)); if (n < 0) return []; const own = steps[n]!.id === x; return [[x, { entry: own ? steps[n]! : { id: x, at: all.get(x)!.at, commits: [{ id: x, text: all.get(x)!.text }] }, later: steps.slice(own ? n + 1 : n) }] as const]; }));
  }

  /** How two commits of the main branch relate, and which files differ. "ahead": "now" holds everything of "old". "behind": the other way round. "apart": neither, or "old" is not known here. */
  async between(c: Component, old: string, now: string): Promise<{ order: "same" | "ahead" | "behind" | "apart"; files: string[] }> {
    const env = { GIT_DIR: await this.mirror(c.repository) }, yes = (...args: string[]) => run("git", args, { env }).then(() => true, () => false);
    if (!(await yes("cat-file", "-e", `${now}^{commit}`))) throw new NotYet(`${c.repository} does not show the commit ${now.slice(0, 12)} yet`);
    if (old === now) return { order: "same", files: [] };
    if (!(await yes("cat-file", "-e", `${old}^{commit}`))) return { order: "apart", files: [] };
    const files = (await run("git", ["diff", "--name-only", "--no-renames", "-z", old, now], { env })).toString().split("\0").filter(Boolean);
    return { order: (await yes("merge-base", "--is-ancestor", old, now)) ? "ahead" : (await yes("merge-base", "--is-ancestor", now, old)) ? "behind" : "apart", files };
  }

  /** The files of one commit, with a patch applied on top if there is one, as a tar file. */
  async files(c: Component, commit: string, patch?: string): Promise<Buffer> {
    const git = await this.mirror(c.repository), dir = mkdtempSync(path.join(tmpdir(), "factory-files-")), env = { GIT_INDEX_FILE: path.join(dir, "index"), GIT_WORK_TREE: path.join(dir, "tree"), GIT_DIR: git };
    try {
      await run("mkdir", [env.GIT_WORK_TREE]);
      await run("git", ["read-tree", commit], { env });
      if (patch) await run("git", ["apply", "--cached", "--whitespace=nowarn"], { env, input: patch });
      await run("git", ["checkout-index", "--all", "--force"], { env });
      return await run("tar", ["-czf", "-", "-C", env.GIT_WORK_TREE, "."], { env: { COPYFILE_DISABLE: "1" } });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  private async withIndex<T>(c: Component, fn: (git: (args: string[], input?: string) => Promise<string>) => Promise<T>): Promise<T> {
    const dir = mkdtempSync(path.join(tmpdir(), "factory-index-")), who = { NAME: "Software factory", EMAIL: "factory@localhost" };
    const env = { GIT_DIR: await this.mirror(c.repository), GIT_INDEX_FILE: path.join(dir, "index"), GIT_AUTHOR_NAME: who.NAME, GIT_AUTHOR_EMAIL: who.EMAIL, GIT_COMMITTER_NAME: who.NAME, GIT_COMMITTER_EMAIL: who.EMAIL };
    try { return await fn(async (args, input) => (await run("git", args, { env, cwd: dir, input })).toString()); } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  /** The fingerprint of all files of a version. Two commits with the same one have the same content. */
  tree(c: Component, base: string, patch: string): Promise<string> {
    return this.withIndex(c, async (git) => { await git(["read-tree", base]); await git(["apply", "--cached", "--whitespace=nowarn"], patch); return (await git(["write-tree"])).trim(); });
  }
  /** Makes a commit with exactly the files of a version, after what is on the branch now, and sends it. Never rewrites a branch. */
  async push(c: Component, v: { base: string; patch: string; message: string; branch: string; after: string | null }, token: string): Promise<string> {
    const tree = await this.tree(c, v.base, v.patch);
    return this.withIndex(c, async (git) => {
      const parents = v.after ? [v.after] : [v.base];
      if (v.after && !(await git(["merge-base", "--is-ancestor", v.base, v.after]).then(() => true, () => false))) parents.push(v.base);
      const commit = (await git(["commit-tree", tree, ...parents.flatMap((p) => ["-p", p])], v.message)).trim();
      const dir = await this.mirror(c.repository), ref = `refs/heads/${v.branch}`;
      // The lease refuses the push if somebody else changed the branch in the meantime.
      await online(run("git", ["push", "--quiet", `--force-with-lease=${ref}:${v.after ?? ""}`, this.address(c.repository), `${commit}:${ref}`], { env: { ...this.signedIn(token), GIT_DIR: dir } }));
      return commit;
    });
  }
  /** Moves a change to a newer commit. Where both changed the same lines, the files get Git's conflict marks. */
  async move(c: Component, base: string, patch: string, to: string): Promise<{ patch: string; conflicts: string[] }> {
    const tree = await this.tree(c, base, patch);
    return this.withIndex(c, async (git) => {
      const mine = (await git(["commit-tree", tree, "-p", base], "change")).trim();
      // Both sides start directly at the base, so Git compares with exactly that. The option --merge-base would do the same, but the engine's image has Git 2.39, which does not know it.
      const theirs = (await git(["commit-tree", `${to}^{tree}`, "-p", base], "main")).trim();
      let out: string, clash = false;
      try { out = await git(["merge-tree", "--write-tree", "--name-only", "--no-messages", theirs, mine]); }
      catch (e) { if (!(e as { stdout?: string }).stdout) throw e; out = (e as { stdout: string }).stdout; clash = true; }
      const [merged, ...files] = out.trim().split("\n");
      return { patch: await git(["-c", "core.quotepath=off", "diff", "--binary", "--no-color", "--no-ext-diff", "--no-textconv", to, merged!]), conflicts: clash ? files.filter(Boolean) : [] };
    });
  }

  /** A commit as a patch, with some files changed on the way. For trying out reviewers on known mistakes. */
  async variant(c: Component, commit: string, edits: Record<string, (text: string) => string>): Promise<{ base: string; patch: string }> {
    return this.withIndex(c, async (git) => {
      const base = (await git(["rev-parse", `${commit}^`])).trim(); await git(["read-tree", commit]);
      for (const [file, edit] of Object.entries(edits)) await git(["update-index", "--cacheinfo", `100644,${(await git(["hash-object", "-w", "--stdin"], edit(await git(["show", `${commit}:${file}`])))).trim()},${file}`]);
      return { base, patch: await git(["-c", "core.quotepath=off", "diff", "--binary", "--no-color", "--no-ext-diff", "--no-textconv", base, (await git(["write-tree"])).trim()]) };
    });
  }

  /** Some files of a version as text. A file that is not there is null. */
  async read(c: Component, commit: string, patch: string | null, files: string[]): Promise<Record<string, string | null>> {
    if (!files.length) return {};
    return this.withIndex(c, async (git) => {
      await git(["read-tree", commit]); if (patch?.trim()) await git(["apply", "--cached", "--whitespace=nowarn"], patch);
      const there = new Set((await git(["ls-files", "-z"])).split("\0")), out: Record<string, string | null> = {};
      for (const f of files) out[f] = there.has(f) ? await git(["show", `:${f}`]) : null;
      return out;
    });
  }
  /** Every file of a commit. What is a link or another repository inside of this one is not "plain", so nothing reads through it. */
  async list(c: Component, commit: string): Promise<{ path: string; plain: boolean; bytes: number; id: string }[]> {
    const out = (await run("git", ["ls-tree", "-r", "-l", "-z", "--full-tree", commit], { env: { GIT_DIR: await this.mirror(c.repository) } })).toString();
    return out.split("\0").filter(Boolean).map((l) => { const at = l.indexOf("\t"), [mode, type, id, bytes] = l.slice(0, at).split(/ +/); return { path: l.slice(at + 1), plain: type === "blob" && mode !== "120000", bytes: Number(bytes) || 0, id: id! }; });
  }
  /** The texts of many files at once, by the ids that "list" gave. A file that is no text is not there. */
  async texts(c: Component, ids: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>(), all = [...new Set(ids)], env = { GIT_DIR: await this.mirror(c.repository) };
    for (let n = 0; n < all.length; n += 100) {
      const got = await run("git", ["cat-file", "--batch"], { env, input: `${all.slice(n, n + 100).join("\n")}\n` });
      for (let at = 0; at < got.length; ) {
        const end = got.indexOf(10, at), [id, type, size] = got.subarray(at, end).toString().split(" "); if (type !== "blob") { at = end + 1; continue; }
        const data = got.subarray(end + 1, end + 1 + Number(size)); if (!data.includes(0)) out.set(id!, data.toString()); at = end + 2 + Number(size);
      }
    }
    return out;
  }
  /** The same change, but with these files exactly as given. */
  async replace(c: Component, commit: string, patch: string | null, files: Record<string, string | null>): Promise<string> {
    return this.withIndex(c, async (git) => {
      await git(["read-tree", commit]); if (patch?.trim()) await git(["apply", "--cached", "--whitespace=nowarn"], patch);
      for (const [file, text] of Object.entries(files)) {
        if (text === null) await git(["update-index", "--force-remove", "--", file]);
        else await git(["update-index", "--add", "--cacheinfo", `100644,${(await git(["hash-object", "-w", "--stdin"], text)).trim()},${file}`]);
      }
      return git(["-c", "core.quotepath=off", "diff", "--binary", "--no-color", "--no-ext-diff", "--no-textconv", commit, (await git(["write-tree"])).trim()]);
    });
  }

  /** The files a patch touches, worked out here and not taken from the agent. */
  async touched(patch: string): Promise<string[]> {
    const out = (await run("git", ["apply", "--numstat", "-z"], { cwd: tmpdir(), input: patch })).toString();
    return out.split("\0").map((l) => l.split("\t").at(-1)!).filter(Boolean).sort();
  }
}
