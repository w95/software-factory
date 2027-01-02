import "./tidy.ts";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { hashOf } from "../src/engine/hash.ts";
import { AgentError, type AgentInput, type Body, type Component, type GateInput } from "../src/engine/types.ts";
import { depthOf, readingOf } from "../src/runner/depth.ts";
import { writePrompt } from "../src/runner/prompt.ts";
import { prove, reviewCheck, type Case, type Finding } from "../src/runner/review.ts";

const part = (file: string, ...lines: string[]) => `diff --git a/${file} b/${file}\nindex ${hashOf(lines).slice(0, 7)}..1 100644\n--- a/${file}\n+++ b/${file}\n@@ -1,9 +1,9 @@\n${lines.map((l) => `+${l}`).join("\n")}\n`;
const app = (more: Partial<Component> = {}) => ({ path: ".", commands: { proof: "check {file}" }, env: {}, ...more }) as unknown as Component;

test("the program says how closely a file is read, and code is never light by itself", () => {
  const of = (files: string[], c = app()) => files.map((f) => depthOf(f, c));
  assert.deepEqual(new Set(of(["src/auth/login.py", "app/migrations/0007_share.py", "src/userPermissions.ts", "app/models.py", "db/schema.sql", "src/session.go"])), new Set(["deep"]));
  assert.deepEqual(new Set(of(["src/a.py", "src/author.py", "src/tokenizer.ts", "web/page.html", "config.yaml", "requirements.txt", "go.mod", "tests/test_login.py", "src/auth.test.ts", "dist/index.js", "Dockerfile"])), new Set(["normal"]));
  assert.deepEqual(new Set(of(["README.md", "docs/auth.md", "web/style.scss", "LICENSE", "web/logo.svg"])), new Set(["light"]));
  assert.deepEqual(new Set(of(["package-lock.json", "web/uv.lock", "go.sum", "a/logo.png", "web/app.min.js", "web/app.js.map", "api/share_pb2.py"])), new Set(["none"]));
  const own = app({ path: "backend", review: { deep: ["src/billing/**", "docs/law.md", "package-lock.json"], light: ["src/texts/*.ts"] } });
  assert.deepEqual(of(["backend/src/billing/a/sum.py", "backend/docs/law.md", "backend/src/texts/en.ts", "src/billing/sum.py", "backend/package-lock.json"], own), ["deep", "deep", "light", "normal", "none"], "from the folder of the component");
  const r = readingOf(`${part("a.bin").replace(/---[^]*/, "GIT binary patch\nliteral 1\n")}${part("old.dat").replace(/---[^]*/, "Binary files a/old.dat and b/old.dat differ\n")}${part("a.py", "x")}`, app()); assert.deepEqual([r.none, r.normal], [["a.bin", "old.dat"], ["a.py"]], "what holds no text cannot be read");
});

/** A check with a pretend reviewer and a pretend sandbox. "fails" decides how a test ends there. */
function bench(c = app()) {
  const kept = new Map<string, string>(), asked: AgentInput[] = [], ran: string[] = [], x = { answer: (i: AgentInput): Body => ({ findings: [], finished: true, read: [...i.review!.reading.deep, ...i.review!.reading.normal, ...i.review!.reading.light], cut: "" }), code: (_: string): { code: number; output: string } => ({ code: 0, output: "1 passed" }) };
  const done = new Map<string, Body>(), files: Record<string, string> = {};
  const box = { write: async (f: Record<string, string | Buffer>) => { for (const [k, v] of Object.entries(f)) files[k] = String(v); }, read: async () => null, close: async () => {}, run: async (command: string) => {
    if (/test -e /.test(command)) return { code: 1, output: "" }; const m = command.match(/check .*?(tests\/\w+\.py)/); if (!m) return { code: 0, output: "" };
    const text = Object.entries(files).find(([k]) => k.endsWith(m[1]!))![1]; ran.push(text); return x.code(text); } };
  const parts = { home: { recall: (k: string) => (kept.has(k) ? JSON.parse(kept.get(k)!) : null), remember: (k: string, v: unknown) => { kept.set(k, JSON.stringify(v)); }, save: (_: string, name: string) => ({ name, path: name, sha256: "" }) }, sandboxes: { find: async () => null, create: async () => box }, repos: { archive: async () => Buffer.from(""), copy: async () => Buffer.from(""), head: async () => "b", files: async () => [], read: async () => ({}), touched: async () => [] } } as any;
  const check = reviewCheck(parts, { work: async (i) => { if (!done.has(i.key)) { asked.push(i); done.set(i.key, x.answer(i)); } return { body: done.get(i.key)!, cost_usd: 0.2 }; } });
  const at = (n: number, patch: string, more: Record<string, unknown> = {}, settings: Record<string, unknown> = {}) => check({ failed: [], key: `run/build@1#1/app/${n}/review`, component: "app", artifact: { type: "change", hash: "h", body: { base: "b", patch } }, product: { title: "P", components: { app: c } }, feature: { title: "Share" }, earlier: {}, task: "Do it", allow_hosts: [], reviewer: { id: "reviewer", settings: { model: "m", harness: "claude-code", tools: [], budget_usd: 1, minutes: 1, text: "", ...settings } }, ...more } as unknown as GateInput);
  return { x, at, asked, ran, list: () => asked.at(-1)!.review!.reading };
}
const A = part("src/a.py", "one"), B = part("src/b.py", "two"), LOGIN = part("src/login.py", "in"), DOC = part("README.md", "text"), LOCK = part("uv.lock", "v1");

test("after a repair of one line the reviewer has to read one file, and is told the others", async () => {
  const b = bench(); assert.equal((await b.at(1, A + B + DOC)).pass, true); assert.deepEqual([b.list().normal, b.list().light, b.list().known], [["src/a.py", "src/b.py"], ["README.md"], []]);
  const moved = B.replace("@@ -1,9 +1,9 @@", "@@ -4,9 +7,9 @@").replace(/^index .*$/m, "index 1..2");
  const r = await b.at(2, part("src/a.py", "one", "more") + moved + DOC); assert.equal(r.pass, true, r.detail); assert.deepEqual(b.list(), { deep: [], normal: ["src/a.py"], light: [], none: [], known: ["src/b.py", "README.md"] });
  assert.match(r.detail!, /Read earlier in this run and the same since then: src\/b\.py, README\.md\./);
  const told = writePrompt({ ...b.asked[1]!, feature: { title: "Share" } }); assert.match(told, /Read the whole change of these:\n- src\/a\.py\n\nThese were read in an earlier review[^]*- src\/b\.py[^]*open the files outside of the change that use/); assert.equal(b.asked[1]!.review!.patch.includes("src/b.py"), true, "the whole change is there");
  const again = await b.at(2, part("src/a.py", "one", "more") + moved + DOC); assert.deepEqual(again, r, "after a crash the same answer"); assert.equal(b.asked.length, 2);
});
test("a file that nobody read is read the next time, and a review without an end is not finished by an empty list", async () => {
  const b = bench(), cut = "the budget of $1 for one attempt is used up";
  b.x.answer = () => ({ findings: [], finished: false, read: ["src/a.py"], cut }); assert.equal((await b.at(1, A + B)).warn, true);
  b.x.answer = () => ({ findings: [], finished: false, read: ["src/b.py"], cut }); const second = await b.at(2, A + B); assert.deepEqual([second.pass, second.warn], [false, true]); assert.deepEqual([b.list().normal, b.list().known], [["src/b.py"], ["src/a.py"]]);
  b.x.answer = () => ({ findings: [], finished: true, read: [], cut: "" }); const third = await b.at(3, A + B); assert.deepEqual(b.list().normal, ["src/a.py", "src/b.py"]); assert.equal(third.pass, false);
});
test("a changed request, task or role forgets everything", async () => {
  for (const [more, settings] of [[{ feature: { title: "Share less" } }, {}], [{ task: "Do more" }, {}], [{}, { model: "other" }], [{}, { text: "new words" }], [{ key: "run/build@2#1/app/2/review" }, {}]] as const) {
    const b = bench(); await b.at(1, A + B); await b.at(2, A + part("src/b.py", "three"), more, settings); assert.deepEqual([b.list().normal, b.list().known], [["src/a.py", "src/b.py"], []], JSON.stringify([more, settings]));
  }
});
test("a deep file comes first, and is read again after every repair", async () => {
  const b = bench(); await b.at(1, A + B + LOGIN); await b.at(2, A + part("src/b.py", "three") + LOGIN); assert.deepEqual(b.list(), { deep: ["src/login.py"], normal: ["src/b.py"], light: [], none: [], known: ["src/a.py"] });
  const told = writePrompt(b.asked[1]!); assert.ok(told.indexOf("- src/login.py") < told.indexOf("- src/b.py"));
  b.x.answer = () => ({ findings: [], finished: true, read: ["src/b.py"], cut: "" }); const r = await b.at(3, A + part("src/b.py", "four") + LOGIN); assert.equal(r.warn, true); assert.match(r.detail!, /read 1 of 2 changed files that it had to read: src\/b\.py\. Not read: src\/login\.py\./);
});
test("lock files, images and texts never make a review unfinished, and the page names them", async () => {
  const b = bench(); b.x.answer = () => ({ findings: [], finished: true, read: ["src/a.py"], cut: "" });
  const r = await b.at(1, A + LOCK + part("logo.png") + DOC); assert.equal(r.pass, true, r.detail); assert.match(r.detail!, /Texts and styles that it did not read: README\.md\. Nobody read these, because a program wrote them or they hold no text: uv\.lock, logo\.png\.$/);
});

const found = (title = "Anyone can share") => ({ title, file: "src/a.py", line: 1, why: "No check", kind: "security", impact: "normal", test: { path: "tests/test_x.py", proof: `proof of ${title}`, control: "control" } });
const proven = async (b: ReturnType<typeof bench>) => {
  b.x.answer = () => ({ findings: [found()], finished: true, read: ["src/a.py", "src/b.py"], cut: "" }); b.x.code = (t) => (t.startsWith("proof") ? { code: 1, output: "FAILED t::x" } : { code: 0, output: "1 passed" });
  const r = await b.at(1, A + B); assert.match(r.detail!, /^A second agent read the change and proved a problem/); b.ran.length = 0; b.x.answer = (i) => ({ findings: [], finished: true, read: i.review!.reading.normal, cut: "" }); return r;
};
test("an old proof that still fails stops the work and costs nothing", async () => {
  const b = bench(); await proven(b);
  for (const n of [2, 2, 3]) { const r = await b.at(n, part("src/a.py", `try ${n}`) + B); assert.deepEqual([r.pass, r.warn, r.cost_usd ?? 0], [false, undefined, 0]); assert.match(r.detail!, /^A problem that was proven in an earlier version is still there\. Repair the change[^]*proof of Anyone can share$/); }
  assert.equal(b.asked.length, 1, "no reviewer"); assert.ok(b.ran.length);
  b.x.code = () => ({ code: 0, output: "1 passed" }); const done = await b.at(4, part("src/a.py", "good") + B); assert.equal(done.pass, true, done.detail); assert.equal(done.remarks!.length, 0); assert.deepEqual(b.list().known, ["src/b.py"]);
  b.x.code = (t) => ({ code: t.startsWith("proof") ? 1 : 0, output: t.startsWith("proof") ? "1 failed" : "1 passed" }); assert.match((await b.at(5, part("src/a.py", "bad again") + B)).detail!, /still there/, "a mistake that comes back is noticed");
});
test("an old test that no longer works proves nothing and becomes a remark", async () => {
  for (const code of [() => ({ code: 1, output: "ImportError: gone" }), () => ({ code: 1, output: "1 failed" })]) {
    const b = bench(); await proven(b); b.x.code = code; const r = await b.at(2, part("src/a.py", "new") + B); assert.equal(r.pass, true, r.detail); assert.equal(b.asked.length, 2); assert.match(r.remarks!.map((m) => m.text).join(), /This was proven in an earlier version\. Now its test does not work here/);
  }
});
test("a proven problem that a person accepted does not stop the next version", async () => {
  const b = bench(); await proven(b); const r = await b.at(2, part("src/a.py", "new") + B, { accepted_at: ["run/build@1#1/app/1"] }); assert.equal(r.pass, true, r.detail); assert.equal(b.ran.length, 0); assert.match(r.remarks![0]!.text, /A person accepted this/);
  const c = bench(); await proven(c); assert.equal((await c.at(2, part("src/a.py", "new") + B, { accepted_at: ["run/build@1#1/app/9"] })).pass, false);
});
test("a remark about a file that is not read again is kept", async () => {
  const b = bench(); b.x.answer = () => ({ findings: [{ title: "Odd", file: "src/b.py", why: "Slow", kind: "other" }, { title: "Old", file: "src/a.py", why: "x", kind: "other" }], finished: true, read: ["src/a.py", "src/b.py"], cut: "" }); await b.at(1, A + B);
  b.x.answer = (i) => ({ findings: [], finished: true, read: i.review!.reading.normal, cut: "" }); for (const n of [2, 3]) { const r = await b.at(n, part("src/a.py", `v${n}`) + B); assert.deepEqual(r.remarks!.map((m) => [m.title, m.text]), [["Odd", "From the review of an earlier version. src/b.py. Slow Not proven: an opinion."]]); }
});
test("a reviewer without a result leaves what was known as it was", async () => {
  const b = bench(); await b.at(1, A + B); const was = b.x.answer; b.x.answer = () => { throw new AgentError("away", 0.1); }; assert.equal((await b.at(2, part("src/a.py", "v2") + B)).warn, true);
  b.x.answer = was; await b.at(3, part("src/a.py", "v2") + B); assert.deepEqual([b.list().normal, b.list().known], [["src/a.py"], ["src/b.py"]]);
});
test("an old proof may take the place of a test that the repair added, and puts it back", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "old-proof-")), here = (s: string) => s.replaceAll("/work/", `${dir}/`).replaceAll("/tmp/kept", `${dir}/kept`), file = `${dir}/app/tests/test_x.sh`;
  const box = { write: async (f: Record<string, string>) => { for (const [k, v] of Object.entries(f)) { if (!k.startsWith("/work/")) continue; mkdirSync(path.dirname(here(k)), { recursive: true }); writeFileSync(here(k), v); } }, close: async () => {},
    run: async (command: string) => { if (/tar |git /.test(command)) return { code: 0, output: "" }; try { return { code: 0, output: execFileSync("sh", ["-c", here(command)], { encoding: "utf8" }) }; } catch (e: any) { return { code: e.status as number, output: String(e.stdout) }; } } };
  const parts = { sandboxes: { find: async () => null, create: async () => box }, repos: { files: async () => Buffer.from("") } } as any;
  const i = { key: "k", product: { components: { app: app({ commands: { proof: "sh {file}" } }) } }, component: "app", base: "b", patch: "", request: "", task: "", hosts: [] } as unknown as Case;
  const f = { ...found(), test: { path: "tests/test_x.sh", proof: "echo FAILED; exit 1", control: "echo 1 passed" } } as Finding;
  try {
    mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, "echo theirs");
    assert.match(JSON.stringify((await prove(parts, i, [f])).verdicts), /would replace a file/); assert.equal(readFileSync(file, "utf8"), "echo theirs");
    assert.equal((await prove(parts, i, [f], "old")).verdicts[0]!.proved, true); assert.equal(readFileSync(file, "utf8"), "echo theirs");
    rmSync(file); assert.equal((await prove(parts, i, [f], "old")).verdicts[0]!.proved, true); assert.equal(existsSync(file), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
