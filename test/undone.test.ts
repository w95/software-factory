// What became of each merge: read from the main branch of a real Git repository.
import "./tidy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ADMIN, lab, sleep } from "./lab.ts";
import type { Component, Definition } from "../src/engine/types.ts";
import type { Event } from "../src/engine/store.ts";
import type { Cost } from "../src/runner/gateway.ts";
import { Repos } from "../src/runner/git.ts";
import { Home } from "../src/runner/home.ts";
import { ledgerOf } from "../src/costs/ledger.ts";
import { undoneReader } from "../src/undone/reader.ts";
import { undoneBy } from "../src/undone/undone.ts";
import { monthInWords } from "../src/web/calls.ts";
import { monthCosts } from "../src/web/costs.ts";

const db = { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 60_000 }, SAME = "owner/notes";
function repository() {
  const root = mkdtempSync(path.join(tmpdir(), "factory-undone-")), dir = path.join(root, "notes"), env = { ...process.env, GIT_AUTHOR_NAME: "a", GIT_AUTHOR_EMAIL: "a@localhost", GIT_COMMITTER_NAME: "a", GIT_COMMITTER_EMAIL: "a@localhost" };
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  execFileSync("git", ["init", "-q", "-b", "main", dir]);
  const commit = (text: string) => { git("commit", "-q", "--allow-empty", "-m", text); return git("rev-parse", "HEAD"); };
  /** A merge as GitHub makes it, with these commits on its branch. */
  const merge = (n: number, texts: ((mine: string[]) => string)[]) => { git("checkout", "-q", "-b", `b${n}`); const mine: string[] = []; for (const t of texts) mine.push(commit(t(mine))); git("checkout", "-q", "main"); git("merge", "-q", "--no-ff", "-m", `Merge pull request #${n} from owner/b${n}\n\nA title`, `b${n}`); return git("rev-parse", "HEAD"); };
  commit("Start");
  const repos = new Repos(new Home(path.join(root, "home")), root), c = { repository: "./notes" } as Component;
  const now = async (id: string, n: number | null) => { const p = (await repos.after(c, [id])).get(id); return p ? undoneBy(p, n, SAME)?.id ?? "kept" : "not known"; };
  return { root, dir, git, commit, merge, repos, c, now };
}

test("a merge is undone by its commit or by its number, and a revert of the revert brings it back", async () => {
  const r = repository(), a = r.commit("Add a (#1)"), b = r.commit("Add b (#2)"), c = r.commit("Add c (#3)");
  assert.equal(await r.now(c, 3), "kept", "the newest commit too");
  const undoA = r.commit(`Revert "Add a (#1)" (#4)\n\nThis reverts commit ${a.slice(0, 9)}.`), undoB = r.commit(`Revert "Add b" (#5)\n\nreverts Owner/Notes#2`);
  assert.deepEqual([await r.now(a, 1), await r.now(b, 2), await r.now(c, 3)], [undoA, undoB, "kept"]);
  r.commit(`Reapply "Add a" (#6)\n\nThis reverts commit ${undoA}.`); r.commit("Revert the revert (#7)\n\nReverts owner/notes#5");
  assert.deepEqual([await r.now(a, 1), await r.now(b, 2)], ["kept", "kept"]);
  const again = r.commit(`Revert "Add a" again\n\nThis reverts commit ${a}.`); assert.equal(await r.now(a, 1), again, "and undone once more");
});
test("only what Git and GitHub write at the start of a line counts", async () => {
  const r = repository(), a = r.commit("Add a (#1)");
  r.commit("Other work\n\nReverts somebody/else#1"); r.commit(`Talk\n\nWe do not want what "This reverts commit ${a}." says`); r.commit(`Quote\n\n> This reverts commit ${a}.`); r.commit("Reverts owner/notes#11"); r.commit(`Short\n\nThis reverts commit ${a.slice(0, 6)}.`);
  assert.equal(await r.now(a, 1), "kept");
});
test("merges with their own commits: undone as a whole, and a revert taken back in the same pull request says nothing", async () => {
  const r = repository(), a = r.merge(1, [() => "One", () => "Two"]), b = r.merge(2, [() => "Three"]);
  r.merge(3, [() => `Revert one\n\nThis reverts commit ${a}, reversing changes.`, (mine) => `Not after all\n\nThis reverts commit ${mine[0]}.`]);
  assert.equal(await r.now(a, 1), "kept");
  const undo = r.merge(4, [() => `Revert "Three"\n\nThis reverts commit ${b}.`]); assert.equal(await r.now(b, 2), undo);
  r.merge(5, [() => "Reverts owner/notes#4"]); assert.equal(await r.now(b, 2), "kept", "the number of a merge counts too");
  assert.equal(await r.now("0".repeat(40), 9), "not known"); assert.equal(await r.now("not a commit", 9), "not known");
  r.git("checkout", "-q", "--detach"); const aside = r.commit("Aside"); r.git("branch", "aside"); r.git("checkout", "-q", "main"); assert.equal(await r.now(aside, null), "not known", "another branch is not the main branch");
});
test("the reader writes down what it saw, says once that Git is away, and never guesses", db, async () => {
  const r = repository(), l = await lab({}), a = r.commit("Add a (#1)"), b = r.commit("Add b (#2)"), said: string[] = [];
  const until = async (ok: () => Promise<boolean> | boolean) => { for (let n = 0; n < 200; n++) { if (await ok()) return; await sleep(25); } assert.fail("did not happen"); };
  let reader: ReturnType<typeof undoneReader> | null = null;
  try {
    await l.start("fix", "notes", "", (d) => { d.products.notes!.components.app!.repository = "./notes"; });
    const merged = (key: string, commit: string | null, n: number) => l.store.append("run", key, "effect.applied", { effect: "merge", component: "app", result: { url: `https://github.com/owner/notes/pull/${n}`, ...(commit ? { merged_as: commit } : {}) } });
    await merged("a", a, 1); await merged("b", b, 2); await merged("gone", "1".repeat(40), 3); await merged("none", null, 4);
    const rows = async () => Object.fromEntries((await l.store.undone()).map((u) => [u.key, u.commit ?? "kept"])), read = async () => +((await l.store.undoneRead()) ?? 0);
    reader = undoneReader({ store: l.store, repos: r.repos, pollMs: 30, say: (x) => said.push(x) });
    await until(async () => (await read()) > 0); assert.deepEqual(await rows(), { a: "kept", b: "kept" });
    renameSync(r.dir, `${r.dir}-away`); await until(() => said.length > 0); const before = await read(); await sleep(200); assert.equal(said.length, 1); assert.equal(await read(), before); assert.deepEqual(await rows(), { a: "kept", b: "kept" }, "what was seen stays");
    renameSync(`${r.dir}-away`, r.dir); const undo = r.commit(`Revert\n\nThis reverts commit ${a}.`); await until(async () => (await rows()).a === undo); assert.equal((await rows()).b, "kept");
    // Somebody rewrote the main branch: nobody knows any more.
    r.git("reset", "-q", "--hard", a); await until(async () => !("b" in (await rows()))); assert.equal((await rows()).a, "kept");
  } finally { await reader?.stop(); await l.close(); }
});
test("the page gives each merge its end, and the cost of a run only once", () => {
  const at = (t: string) => new Date(`2026-12-${t}Z`), d = { products: { notes: { id: "notes", title: "Notes", components: { app: {} } } }, pipelines: { change: ["land"] }, stages: { land: { effects: ["merge"] } }, features: {} } as unknown as Definition;
  const events = [["30T10:00:00", "s", "run.started", {}], ["30T11:00:00", "m1", "effect.applied", { effect: "merge", result: { url: "https://github.com/owner/notes/pull/1" } }], ["30T12:00:00", "m2", "effect.applied", { effect: "merge", result: { url: "https://github.com/owner/notes/pull/2" } }], ["30T13:00:00", "m3", "effect.applied", { effect: "merge", result: {} }]].map(([t, key, type, data], seq) => ({ seq, run: "run", key, type, data, at: at(t as string) })) as Event[];
  const known = [{ run: { id: "run", definition: "d", pipeline: "change", product: "notes", feature: "" }, d, events }], cost = { key: "k", day: "2026-12-30", model: "m", run: "run", product: "notes", stage: "", role: "", usd: 2, input: 1, output: 1, cache_read: 0, cache_write: 0 } as Cost;
  const m = monthInWords(ledgerOf("2026-12", [], known), monthCosts("2026-12", [cost], known, at("31T00:00:00")), null, [{ run: "run", key: "m1", commit: "a".repeat(40), at: at("31T00:00:00") }, { run: "run", key: "m2", commit: null, at: null }], null);
  assert.deepEqual(m.merges.map((x) => [x.end, x.cost, x.part, x.by]), [["undone", "$2.00", undefined, "aaaaaaaaaaaa"], ["kept", undefined, 2, undefined], ["not known", undefined, 3, undefined]]); assert.equal(m.looked, null);
});
