// The check that runs the hidden tests, with a pretend sandbox and a pretend product. The live test has the same with real ones.
import "./tidy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { today } from "../src/quality/accept.mjs";
import { forPeople, requirementProblems } from "../src/quality/requirements.mjs";
import { validateScenario } from "../src/quality/scenario.mjs";
import { WANTED } from "../src/fake/fake.ts";
import { ADMIN, lab, yes } from "./lab.ts";
import type { GateInput } from "../src/engine/types.ts";
import { LiveReleases } from "../src/releases/releases.ts";
import { Home } from "../src/runner/home.ts";
import { writePrompt } from "../src/runner/prompt.ts";
import { sandboxChecks, type Parts } from "../src/runner/runner.ts";
import type { AgentInput } from "../src/engine/types.ts";
import { runOf } from "../src/web/live.ts";
import { viewOf } from "../src/web/view.ts";

type Answers = (method: string, path: string, data: string) => { status: number; body?: string; location?: string } | null;
/** A product like many: a form that did not work is shown again, with 200 and the reason in the middle of the page. Notes can be shared only after the change. */
const product = (o: { shares?: boolean; login?: boolean } = {}): Answers => (method, at, data) => {
  if (at === "/dead") return null;
  if (at === "/signup") return data.includes("password2=") ? { status: 302, location: "/" } : { status: 200, body: `<html><head><title>Sign up</title><style>p{}</style></head><body>${"<div></div>".repeat(200)}<p class="error">Please repeat the password</p></body></html>` };
  if (at === "/login") return o.login === false ? { status: 500, body: "broken" } : { status: 302, location: "/home" };
  if (at === "/share") return o.shares ? { status: 201, body: '{"shared":true}' } : { status: 404, body: '{"error":"no such page"}' };
  return { status: 200, body: "home" };
};
const sign = (good: boolean) => ({ request: { method: "POST", path: "/signup", form: { name: "s3cret-{{run_id}}", password: "x", ...(good ? { password2: "x" } : {}) } }, expect: { status: 302, headers: { Location: "/" } } });
const login = { request: { method: "POST", path: "/login", form: { name: "s3cret" } }, expect: { status: 302 } }, share = { request: { method: "POST", path: "/share", json: { a: 1 } }, expect: { status: 201 } }, home = { request: { path: "/home" }, expect: { status: 200, body_contains: "home" } };
const scenario = (id: string, new_from: number | null | undefined, ...steps: object[]) => ({ id, title: `Title of ${id}`, covers: ["AC-1"], ...(new_from === undefined ? {} : { new_from }), steps });

async function look(scenarios: object[], answers: Answers, o: { built?: boolean } = {}) {
  const dir = new Home(mkdtempSync(path.join(tmpdir(), "factory-hidden-"))); dir.prepare(); let data = "";
  const box = { write: async (f: Record<string, string>) => { data = f["/task/request"] ?? data; }, start: async () => {}, close: async () => {}, read: async () => "log", run: async (x: string) => {
    const at = x.match(/'http:\/\/127\.0\.0\.1:80(\/[^']*)'/)?.[1]; if (!x.includes("/tmp/jar-")) return { code: 0, output: "" };
    const a = answers(x.match(/-X (\w+)/)?.[1] ?? "GET", at!, x.includes("--data-binary") ? data : ""); if (!a) return { code: 0, output: "000 0.1\n--- 52\ncurl: (52) Empty reply from server\n---\n---\n" };
    return { code: 0, output: `${a.status} 0.01\n--- 0\n\n---\n${Buffer.from(`HTTP/1.1 ${a.status} X\r\n${a.location ? `Location: ${a.location}\r\n` : ""}\r\n`).toString("base64")}\n---\n${Buffer.from(a.body ?? "").toString("base64")}` };
  } };
  const check = sandboxChecks({ home: dir, sandboxes: { find: async () => null, create: async () => box }, repos: { head: async () => "b", files: async () => Buffer.from("") } } as unknown as Parts)["hidden-tests"]!;
  const body = { ...WANTED, acceptance: [{ id: "AC-1", text: "A note can be shared." }], hidden: { scenarios } }, component = { path: ".", image: "", env: {}, commands: {}, start: { command: "x", port: 80, ready: "/", seconds: 1, values: {} } };
  const plan = { type: "plan", hash: "p", body: { phases: [{ name: "All", changes: [{ component: "app", task: "t" }] }] } };
  const r = await check({ key: o.built ? "r/build@1#1/app/1/h" : "r/define#1/1/h", stage: { output: o.built ? "change" : "requirements" }, component: o.built ? "app" : null, failed: [], product: { components: { app: component } }, requirements: { body }, artifact: { body: o.built ? { base: "b", patch: "", version: "v" } : body }, earlier: { plan } } as unknown as GateInput);
  return { ...r, detail: r.detail!, said: (r.remarks ?? []).map((x) => `${x.title}\n${x.text}`).join("\n"), saved: () => readFileSync(dir.at(r.evidence![0]!.path), "utf8") };
}

test("requirements say for each hidden test where the new thing begins", () => {
  const wrong = (new_from: unknown) => { const r = structuredClone(WANTED) as any; if (new_from === undefined) delete r.hidden.scenarios[0].new_from; else r.hidden.scenarios[0].new_from = new_from; return requirementProblems(r).join(); };
  for (const good of [1, null]) assert.equal(wrong(good), ""); for (const bad of [undefined, 0, 2, 1.5, "1", -1]) assert.match(wrong(bad), /hidden\.scenarios\[0\] new_from: .*from 1 to 1, or null/, String(bad));
  assert.match(validateScenario(WANTED.hidden && { ...(WANTED as any).hidden.scenarios[0] }).join(), /unknown field "new_from"/, "a scenario file of a factory folder does not have it");
  assert.match(forPeople(WANTED), /S-1: .*new from step 1\)/); assert.match(forPeople(WANTED), /S-2: .*passes today already\)/);
});
test("what a failure on today's product says about the test", () => {
  const is = (new_from: number | null | undefined, step: number | null, silent = false) => today({ ...(new_from === undefined ? {} : { new_from }) }, { passed: step === null, step, silent });
  assert.deepEqual([is(3, 3), is(3, 4), is(1, 1)], ["notices", "notices", "notices"]); assert.deepEqual([is(3, 2), is(3, 1), is(null, 1), is(3, 3, true), is(1, 1, true)], ["broken", "broken", "broken", "broken", "broken"]);
  assert.deepEqual([is(3, null), is(null, null)], ["passes", "stays"]); assert.deepEqual([is(undefined, 1), is(undefined, 1, true), is(undefined, null)], ["notices", "notices", "passes"], "older requirements");
});
test("a test that cannot make its own user is broken, and its writer reads the step and the answer", async () => {
  const r = await look([scenario("S-1", 3, sign(false), login, share), scenario("S-2", 3, sign(true), login, share)], product()); assert.equal(r.pass, false);
  assert.match(r.detail, /^This hidden test is broken\./); assert.match(r.detail, /S-1 \("Title of S-1"\) fails at step 1: status 200, expected 302\. Its "new_from" is 3.*The product answered with status 200: Please repeat the password/); assert.doesNotMatch(r.detail, /S-2|<div>|Sign up/);
  assert.match(r.said, /1 of 2 hidden tests fails, and 1 is broken/); assert.match(r.said, /Title of S-1\. Broken: it fails at step 1/); assert.match(r.said, /Title of S-2\. Preparation works \(steps 1 to 2\)\. Fails now at step 3: status 404, expected 201\./);
});
test("a good set is told to the person test by test", async () => {
  const r = await look([scenario("S-1", 3, sign(true), login, share), scenario("S-2", 1, share), scenario("S-3", 2, login, home), scenario("S-4", null, home), scenario("S-5", 2, login, share)], product()); assert.equal(r.pass, true, r.detail); assert.match(r.detail, /^3 of 5 hidden tests fail/);
  for (const w of [/S-1\. Preparation works \(steps 1 to 2\)\. Fails now at step 3/, /S-2\. Has no preparation that could be tried\. Fails now at step 1/, /S-3\. Preparation works \(step 1\)\. Passes already\./, /S-4\. Passes already, and has to stay so\./, /S-5\. Preparation works \(step 1\)\. Fails now at step 2/]) assert.match(r.said, w);
});
test("a test that has to pass already and fails is broken, and so is a step without any answer", async () => {
  const r = await look([scenario("S-1", null, share), scenario("S-2", 1, { request: { path: "/dead" }, expect: { status: 200 } }), scenario("S-3", 1, share)], product()); assert.equal(r.pass, false);
  assert.match(r.detail, /These hidden tests are broken/); assert.match(r.detail, /S-1 .*Its "new_from" is null.*no such page/); assert.match(r.detail, /S-2 .*request failed.*The product gave no answer at all/); assert.doesNotMatch(r.detail, /S-3/);
});
test("without one test that notices something, the requirements go back as before", async () => {
  const r = await look([scenario("S-1", 1, home), scenario("S-2", null, home)], product()); assert.equal(r.pass, false); assert.match(r.detail, /^Every hidden test passes/);
});
test("after the build a broken preparation is a failure of the change, and only the person reads which step", async () => {
  const tests = [scenario("S-1", 3, sign(true), login, share), scenario("S-2", null, login)], r = await look(tests, product({ shares: true, login: false }), { built: true }); assert.equal(r.pass, false);
  assert.match(r.detail, /does not meet this approved requirement yet:\n- AC-1: A note can be shared\./); assert.doesNotMatch(r.detail, /S-\d|step|login|share |s3cret|500|broke something/);
  assert.equal(r.said.match(/This step needs nothing new\. So the change broke something that worked, or the test is wrong\./g)?.length, 2); assert.match(r.said, /Failed at step 2: status 500, expected 302/);
  const late = await look(tests, product(), { built: true }); assert.equal(late.pass, false); assert.match(late.said, /Failed at step 3/); assert.doesNotMatch(late.said, /needs nothing new/);
  assert.equal((await look(tests, product({ shares: true }), { built: true })).pass, true);
});
test("requirements that were approved without the field work as before", async () => {
  const old = [scenario("S-1", undefined, sign(false), share)], before = await look(old, product()); assert.equal(before.pass, true, "its writer could not know"); assert.match(before.said, /Title of S-1\. Fails now at step 1/); assert.doesNotMatch(before.said, /[Pp]reparation|broken/);
  const after = await look(old, product(), { built: true }); assert.equal(after.pass, false); assert.doesNotMatch(after.said, /needs nothing new/); assert.equal((await look([scenario("S-1", undefined, login)], product(), { built: true })).pass, true);
  // On the live product they are sent as they are.
  const server = createServer((q, r) => r.writeHead(q.url === "/home" ? 200 : 404).end("home")); await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  try {
    const dir = new Home(mkdtempSync(path.join(tmpdir(), "factory-hidden-"))); dir.prepare(); dir.secrets = () => ({}); const live = new LiveReleases({ events: async () => [] } as never, {} as never, {} as never, dir, { lookMs: 1 });
    const look = (...scenarios: object[]) => live.testCheck({ key: "r/live@1#1/1/live-tests", failed: [], built: {}, release: [{ component: "app", commit: "c", included: false }], product: { components: { app: { live: { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, tests: "hidden", values: {} } } } }, requirements: { body: { ...WANTED, acceptance: [{ id: "AC-1", text: "x" }], hidden: { scenarios } } } } as unknown as GateInput);
    for (const from of [undefined, null, 1]) { assert.equal((await look(scenario("S-1", from, home))).pass, true); const bad = await look(scenario("S-1", from, share)); assert.equal(bad.pass, false); assert.match(bad.remarks![0]!.text, /Failed twice on the live product at step 1: status 404/); }
  } finally { server.closeAllConnections(); server.close(); }
});
test("only the agent that writes the tests learns about the field", () => {
  const input = (output: string) => writePrompt({ output, stage: output, product: { id: "p", title: "P", components: { app: { kind: "web", repository: "r", path: ".", provides: [], uses: [], image: "", commands: {}, env: {}, start: { command: "run", port: 1, ready: "/", seconds: 1, values: {}, about: "" } } } }, component: null, phase: null, feature: {}, earlier: {}, previous: null, feedback: null, context: { notes: [] }, settings: { text: "" }, allow_hosts: [] } as unknown as AgentInput);
  const text = input("requirements"); assert.match(text, /"new_from": 2/); assert.match(text, /"new_from" is the number of the first step that needs what is asked for/); assert.match(text, /a page that shows a form again with an error often answers with 200 too/); assert.match(text, /send the whole preparation of each test/); assert.doesNotMatch(input("plan"), /new_from/);
});
test("a broken test goes back before anybody is asked, and nothing of it reaches another agent", { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 120_000 }, async () => {
  const l = await lab({ script: { plan: { phases: [{ name: "All", changes: [{ component: "app", task: "Do it" }] }] }, lame: true } });
  try {
    for (const id of ["run", "second"]) await l.start("fix", "notes", "", (d) => { const gate = { id: "hidden-tests", check: "hidden-tests", run: null, level: "overridable" as const, wait_minutes: 1, watch: false }; d.stages.define = { id: "define", role: "analyst", output: "requirements", per: "run", gates: [gate], approval: "always", effects: [], repairs: null }; d.stages.build!.gates.push(gate); d.pipelines.fix = ["define", ...d.pipelines.fix!]; }, id);
    l.boot(); const asked: string[] = []; for (const run of ["run", "second"]) assert.equal((await l.drive((w) => { if (run === "run") asked.push(w.topic); return yes(); }, { run })).state, "finished"); assert.deepEqual(asked, ["define#1/approval", "check@1#1/approval"]);
    const calls = l.calls().filter((c) => c.input.run === "run"), define = calls.filter((c) => c.input.stage === "define"); assert.equal(define.length, 2); assert.match(define[1].input.feedback, /hidden-tests: S-1 fails at step 1 of \/hidden-path/);
    const clean = (what: unknown, where: string) => assert.ok(!/hidden-path|hidden-value/.test(JSON.stringify(what)), where); for (const c of l.calls()) if (c.input.stage !== "define") clean(c.input, `the input of ${c.input.stage}`);
    clean(await l.store.lessons("proposed"), "the lessons, also after the same failure in two runs"); clean(l.world(), "the outside world"); assert.equal((await l.store.events("run")).filter((e) => e.type === "gate.failed").length, 1);
    const { messageOf } = await import("../src/messages/messages.ts"), row = (await l.store.run("run"))!, d = await l.store.definition("run"), events = await l.store.events("run"); for (const e of events) clean(messageOf(e, row, d, events, null) ?? "", "a message");
    // The person reads it on the page.
    assert.match(JSON.stringify(runOf({ row, d, events, v: viewOf(row, d, events) }, false).log), /hidden-path/);
  } finally { await l.close(); }
});
