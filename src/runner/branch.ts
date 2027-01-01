import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Effector, Landing } from "../engine/types.ts";
import { run, titleOf, type Repos } from "./git.ts";
import { withoutRefs } from "./refs.ts";

/**
 * The first real effect: saves an approved change as a commit on a new branch of a repository
 * on this machine. It never touches the files you have open or the branch you are on.
 */
export class LocalBranches implements Effector {
  private repos: Repos;
  constructor(repos: Repos) { this.repos = repos; }
  /** A key alone does not say which repository to look in, so "apply" looks before it changes anything. */
  async lookup() { return null; }
  async landed(key: string, _effect: string, i: Landing) {
    const repo = this.repos.local(i.product.components[i.component!]!.repository), commit = repo && (await run("git", ["log", "--branches=factory/*", "--fixed-strings", `--grep=Factory-Effect: ${key}`, "--format=%H", "-1"], { cwd: repo })).toString().trim();
    return commit ? { branch: `factory/${i.run}/${i.component}`, commit } : null;
  }
  async apply(key: string, effect: string, i: Landing) {
    if (effect !== "branch") throw new Error(`"${effect}" needs a connection to your Git service, which is the next part of step 2`);
    const c = i.product.components[i.component!]!, repo = this.repos.local(c.repository), { base, patch, title, summary } = (i.change?.body ?? {}) as { base?: string; patch?: string; title?: string; summary?: string }, first = titleOf({ title, summary }, `Change ${i.component}`);
    if (!repo) throw new Error(`${c.repository} is not on this machine. Saving a branch works only for a local repository`);
    if (!base || !patch) throw new Error(`nothing was built for ${i.component}`);
    const found = await this.landed(key, effect, i); if (found) return found;
    const dir = mkdtempSync(path.join(tmpdir(), "factory-index-")), env = { GIT_INDEX_FILE: path.join(dir, "index"), GIT_AUTHOR_NAME: "Software factory", GIT_AUTHOR_EMAIL: "factory@localhost", GIT_COMMITTER_NAME: "Software factory", GIT_COMMITTER_EMAIL: "factory@localhost" }, name = `factory/${i.run}/${i.component}`;
    const git = async (args: string[], input?: string) => (await run("git", args, { cwd: repo, env, input })).toString().trim();
    try {
      const parent = await git(["rev-parse", "--verify", "--quiet", `refs/heads/${name}`]).catch(() => base);
      await git(["read-tree", parent]); await git(["apply", "--cached", "--whitespace=nowarn"], patch);
      const tree = await git(["write-tree"]), commit = await git(["commit-tree", tree, "-p", parent], `${first}\n\n${summary && summary !== first ? `${withoutRefs(summary)}\n\n` : ""}Factory-Run: ${i.run}\nFactory-Version: ${i.change!.body.version}\nFactory-Effect: ${key}\n`);
      await git(["update-ref", `refs/heads/${name}`, commit]);
      return { branch: name, commit };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
}
