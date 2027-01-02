// Designs and their prototypes, with a pretend agent. The live test has the same with a real browser in real sandboxes.
import "./tidy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ADMIN, lab, withDesign, yes } from "./lab.ts";
import { loadDefinition } from "../src/engine/definition.ts";
import { AgentError, type AgentInput, type GateInput } from "../src/engine/types.ts";
import { refusal } from "../src/engine/survey.ts";
import { DRAWN } from "../src/fake/fake.ts";
import { designForPeople, designInWords, designProblems } from "../src/quality/design.mjs";
import { collectPrototype, lookingTools, prototypeFiles } from "../src/runner/design.ts";
import { Home } from "../src/runner/home.ts";
import { writePrompt } from "../src/runner/prompt.ts";
import { sandboxChecks, type Parts } from "../src/runner/runner.ts";
import type { Box } from "../src/runner/sandbox.ts";

const db = { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 120_000 }, linkding = path.join(import.meta.dirname, "../linkding");
const read = (change: (d: any) => void, wanted: string[] | null = ["AC-1", "AC-2"]) => { const d = structuredClone(DRAWN) as any; change(d); return designProblems(d, wanted, ["token"]).join("\n"); };
const first = (d: any) => d.screens[0].states[0], second = (d: any) => d.screens[0].states[1];

test("a design is read strictly, and every requirement needs a place in it", () => {
  assert.equal(read(() => {}), "");
  assert.match(read((d) => { d.sketch = 1; }), /unknown field "sketch"/); assert.match(read((d) => { delete d.summary; }), /summary/);
  assert.match(read((d) => { first(d).id = "../x"; }), /screens\[0\]\.states\[0\]\.id: use small letters/); assert.match(read((d) => { second(d).id = "note-open"; }), /used twice/);
  assert.match(read((d) => { first(d).prototype = "other.html#a"; }), /no file \/task\/out\/prototype\/other\.html/); assert.match(read((d) => { first(d).prototype = "https://example.com/"; }), /use a file of the prototype/);
  assert.match(read((d) => { second(d).prototype = first(d).prototype; second(d).size = "desktop"; }), /same address/); assert.equal(read((d) => { second(d).prototype = first(d).prototype; }), "", "the same place on a phone is another picture");
  assert.match(read((d) => { second(d).covers = []; d.flows = []; }), /AC-2: no state and no flow covers it/); assert.equal(read((d) => { second(d).covers = []; d.no_screen = [{ id: "AC-2", why: "Only programs see it" }]; }), "");
  assert.match(read((d) => { d.no_screen = [{ id: "AC-2", why: "x" }]; }), /covered by a state or a flow already/); assert.match(read((d) => { first(d).covers = ["AC-7"]; }), /AC-7 is not an approved requirement/);
  assert.match(read((d) => { first(d).shows = []; }), /shows/); assert.match(read((d) => { first(d).shows = ["{{run_id}}"]; }), /same in the prototype and in the product/); assert.match(read((d) => { first(d).size = "watch"; }), /desktop or phone/);
  assert.match(read((d) => { first(d).product = { steps: [{ open: "/{{thing}}" }] }; }), /nothing gives a value for \{\{thing\}\}/); assert.match(read((d) => { first(d).product = { steps: [{ click: "Add" }] }; }), /open an address first/);
  assert.match(read((d) => { first(d).product = { steps: [{ open: "//evil.example" }] }; }), /single \//); assert.match(read((d) => { first(d).product = { steps: [{ open: "/", click: "x" }] }; }), /each step is one of/); assert.match(read((d) => { first(d).product = { steps: [{ open: "/" }, { fill: "Name" }] }; }), /value: must be a text/);
  assert.match(read((d) => { first(d).product = { steps: [{ request: { method: "GO", path: "x" } }] }; }), /request\.method[\s\S]*request\.path/); assert.match(read((d) => { first(d).product = {}; }), /either "steps" or "manual"/); assert.match(read((d) => { first(d).product.manual = "x"; }), /either/);
  assert.match(read((d) => { d.flows[0].from = "nowhere"; }), /no state "nowhere"/); assert.match(read((d) => { d.flows[0].steps[0].to = "nowhere"; }), /no state "nowhere"/);
  assert.match(read((d) => { d.prototype.left_out = ["a.png is not a text file"]; }), /a\.png/); assert.match(read((d) => { d.screens[0].states = Array.from({ length: 25 }, (_, n) => ({ ...first(d), id: `s-${n}`, prototype: `index.html#${n}` })); }), /25 states, and 24/);
  assert.equal(read((d) => { d.screens = []; d.flows = []; d.no_screen = ["AC-1", "AC-2"].map((id) => ({ id, why: "Only programs see it" })); d.prototype.files = []; }), "", "a request without any screen");
  assert.match(read(() => {}, null), /AC-1 is not an approved requirement/); assert.equal(read((d) => { first(d).covers = undefined; second(d).covers = []; delete d.flows[0].covers; }, null), "", "a run without requirements");
  for (const odd of [null, [], "x", {}, { screens: [null], flows: [null], no_screen: [null] }, { screens: [{ states: [null, { product: { steps: [null] }, shows: [1] }] }], prototype: { files: [] } }]) { assert.ok(designProblems(odd as any, ["AC-1"]).length); assert.equal(typeof designForPeople(odd), "string"); }
});
test("others read the design in words, with the values they can use themselves", () => {
  const w = designInWords(DRAWN, { token: "t-1" }); assert.match(w, /note-open: Not shared \(AC-1\)/); assert.match(w, /open \/notes\/1, then prepare data: POST \/api\/notes with \{"name":"n a new word each time"\} \(authorization: Token t-1\)/);
  assert.match(w, /a person checks this, because It needs a second person/); assert.match(w, /From note-open: click "Share", which leads to note-denied/); assert.doesNotMatch(w, /sha256|"screens"/);
});
test("a factory folder cannot have a design that nobody opens, approves or compares", () => {
  const with_ = (file: string, from: string | RegExp, to: string) => { const dir = mkdtempSync(path.join(tmpdir(), "factory-")); cpSync(linkding, dir, { recursive: true }); const f = path.join(dir, file), t = readFileSync(f, "utf8"); assert.notEqual(t.replace(from, to), t); writeFileSync(f, t.replace(from, to)); return () => loadDefinition(dir); };
  const { definition: d } = loadDefinition(linkding); assert.deepEqual(d.pipelines.screens, ["define", "design", "plan", "build", "ship", "after-merge", "live"]); assert.ok(!d.pipelines.change!.includes("design") && !d.pipelines.discover!.includes("design"));
  assert.throws(with_("stages/design.yaml", "approval: always", "approval: never"), /approval: always/); assert.throws(with_("stages/design.yaml", /^ {2}- .*prototype.*$/m, "  []"), /needs the gate \{ id: prototype/); assert.throws(with_("stages/design.yaml", "level: block", "level: warn"), /needs the gate \{ id: prototype/);
  assert.throws(with_("stages/design.yaml", "approval: always", "approval: always\neffects: [branch]"), /no effects/); assert.throws(with_("stages/build.yaml", /^ {2}- \{ id: design-match.*\n/m, ""), /no stage after "design" has the gate design-match/);
  assert.throws(with_("factory.yaml", "[define, design, plan, build", "[design, define, plan, build"), /must come after the requirements/); assert.throws(with_("factory.yaml", "[define, design, plan, build", "[define, plan, design, build"), /must come before a stage that outputs a plan/);
  assert.throws(with_("stages/plan.yaml", "gates:", "gates:\n  - { id: prototype, check: prototype, level: block }"), /belongs to a stage that outputs a design/); assert.throws(with_("stages/ship.yaml", "gates:", "gates:\n  - { id: design-match, check: design-match, level: warn }"), /runs per component/);
  assert.throws(with_("stages/build.yaml", "check: design-match, level: overridable", "check: design-match, level: overridable, watch: true"), /cannot watch/);
});
test("a product that nobody has mapped yet can stand next to a path with a design", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "factory-")); cpSync(linkding, dir, { recursive: true });
  writeFileSync(path.join(dir, "products/old.yaml"), "id: old\ntitle: Old\norigin: existing\nsurvey: { repositories: [owner/web, owner/api] }\n");
  const { definition: d } = loadDefinition(dir); assert.ok(d.products.old!.survey); assert.match(refusal(d, "old", "screens")!, /Nobody has mapped "old" yet/); assert.equal(refusal(d, "linkding", "screens"), null);
});

/** A sandbox that only says which files are in it. */
const boxWith = (files: Record<string, string>, other: string[] = [], large = false) => ({ write: async () => {}, run: async () => ({ code: 0, output: "" }), read: async () => JSON.stringify({ files, other, large }) }) as unknown as Box;
const newHome = () => { const h = new Home(mkdtempSync(path.join(tmpdir(), "factory-home-"))); h.opened = { K: "a-secret-value" }; return h; };
test("the approval covers the exact files: one that is missing or different is an error, never a pass", async () => {
  const home = newHome(), { prototype, evidence } = await collectPrototype(boxWith({ "index.html": "<p>one a-secret-value and key-of-attempt</p>", "css/a.css": "p{}" }), home, "run/design#1", ["key-of-attempt"]);
  assert.equal(prototype.left_out, undefined); assert.equal(evidence.sha256, prototype.sha256); assert.deepEqual(prototype.files.map((f) => f.name), ["index.html", "css/a.css"]);
  const files = prototypeFiles(home, { prototype } as any); assert.equal(files["index.html"], "<p>one [hidden] and [hidden]</p>", "the fingerprint is that of what was saved, without any key"); assert.equal(files["css/a.css"], "p{}");
  const file = home.at(prototype.path), text = readFileSync(file, "utf8");
  assert.throws(() => prototypeFiles(home, { prototype: { ...prototype, files: prototype.files.slice(1) } } as any), /do not fit/); assert.throws(() => prototypeFiles(home, { prototype: { ...prototype, path: "../x" } } as any), /missing/); assert.throws(() => prototypeFiles(home, {}), /not named/);
  writeFileSync(file, text.replace("one", "two")); assert.throws(() => prototypeFiles(home, { prototype } as any), /were changed/); writeFileSync(file, text); prototypeFiles(home, { prototype } as any);
});
test("no screen is ever looked at with a way to the internet, whatever the factory's files and the approved plan open", async () => {
  const home = newHome(), { prototype } = await collectPrototype(boxWith({ "index.html": "x" }), home, "k", []), d = loadDefinition(linkding).definition, c = { ...d.products.linkding!.components.app!, packages: undefined }, opened: { hosts: string[]; gateway: unknown }[] = [];
  const parts = { home, sandboxes: { find: async () => null, create: async (_: string, o: { hosts: string[]; gateway: unknown }) => { opened.push({ hosts: o.hosts, gateway: o.gateway }); throw new Error("enough"); } }, repos: {} } as unknown as Parts, checks = sandboxChecks(parts);
  const design = { type: "design", hash: "h", body: { ...DRAWN, prototype } as any }, plan = { type: "plan", hash: "p", body: { phases: [{ name: "All", changes: [{ component: "app", task: "t", hosts: [{ name: "a.com", why: "x" }] }] }] } };
  const gate = (more: object) => ({ product: { ...d.products.linkding!, components: { app: c } }, allow_hosts: ["always.example.com", "a.com"], key: "run/x#1/1/g", failed: [], requirements: null, earlier: {}, ...more }) as unknown as GateInput;
  await assert.rejects(async () => checks.prototype!(gate({ artifact: design, component: null })), /enough/);
  await assert.rejects(async () => checks["design-match"]!(gate({ artifact: { type: "change", hash: "c", body: { base: "b", patch: "p", version: "v" } }, component: "app", earlier: { design, plan } })), /enough/);
  assert.deepEqual(opened, [{ hosts: [], gateway: null }, { hosts: [], gateway: null }]);
});
test("a screen that holds up the browser goes to whoever made it, and a browser that breaks does not", async () => {
  const home = newHome(), { prototype } = await collectPrototype(boxWith({ "index.html": "x" }), home, "k", []), d = loadDefinition(linkding).definition, c = { ...d.products.linkding!.components.app!, packages: undefined }, design = { type: "design", hash: "h", body: { ...DRAWN, prototype } as any };
  let code = 124; const box = { write: async () => {}, start: async () => {}, close: async () => {}, read: async () => null, run: async (x: string) => (x.includes("node /task/browser.mjs") ? { code, output: "no display" } : { code: 0, output: x.includes("curl") ? "200" : "" }) };
  const checks = sandboxChecks({ home, sandboxes: { find: async () => null, create: async () => box }, repos: { files: async () => Buffer.from("") } } as unknown as Parts), gate = (more: object) => ({ product: { ...d.products.linkding!, components: { app: c } }, allow_hosts: [], key: "run/x#1/1/g", failed: [], requirements: null, earlier: {}, ...more }) as unknown as GateInput;
  const drawn = () => checks.prototype!(gate({ artifact: design, component: null })), built = () => checks["design-match"]!(gate({ artifact: { type: "change", hash: "c", body: { base: "b", patch: "", version: "v" } }, component: "app", earlier: { design } }));
  for (code of [124, 137]) { const a = await drawn(), b = await built(); assert.deepEqual([a.pass, b.pass], [false, false]); assert.match(a.detail!, /did not finish in(?: 20 minutes| time).*script in it/); assert.match(b.detail!, /did not finish in(?: 20 minutes| time).*page or a script/); }
  code = 1; for (const x of [drawn, built]) await assert.rejects(async () => x(), (e) => !(e instanceof AgentError) && /could not be looked at: no display/.test((e as Error).message));
});
test("what cannot be a part of a prototype is named, so that the designer can repair it", async () => {
  const take = async (files: Record<string, string>, other?: string[], large?: boolean) => (await collectPrototype(boxWith(files, other, large), newHome(), "k", [])).prototype;
  assert.match((await take({ "index.html": "x" }, ["a.png"])).left_out!.join(), /a\.png is not a text file/); for (const bad of ["../x.html", "a/../x.html", ".x.html", "a b.html", "x.exe", "/x.html"]) { const p = await take({ [bad]: "x" }); assert.equal(p.files.length, 0, bad); assert.match(p.left_out!.join(), /not a usable name/); }
  const big = await take({ "index.html": "x".repeat(2 * 1024 * 1024 + 1) }); assert.equal(big.files.length, 0); assert.match(big.left_out!.join(), /larger than 2 MB/); assert.match((await take({}, [], true)).left_out!.join(), /larger/);
  assert.match((await take(Object.fromEntries(Array.from({ length: 61 }, (_, n) => [`${n}.html`, "x"])))).left_out!.join(), /61 files, and 60/);
});
test("a picture is saved as it is, up to 1 MB", () => {
  const home = newHome(), png = Buffer.from("89504e470d0a1a0aff00fe", "hex"), e = home.save("k", "a.png", png); assert.deepEqual(readFileSync(home.at(e.path)), png); assert.throws(() => home.save("k", "b.png", Buffer.alloc(1024 * 1024 + 1)), /larger than 1 MB/);
});
test("designer and builder get what they need to look at their own work, and nobody else does", async () => {
  const d = loadDefinition(linkding).definition, home = newHome(), { prototype } = await collectPrototype(boxWith({ "index.html": "x" }), home, "k", []), design = { type: "design", hash: "h", body: { ...DRAWN, prototype } as any };
  const input = (o: Partial<AgentInput>): AgentInput => ({ run: "r", key: "k", stage: "design", output: "design", role: "designer", settings: d.roles.designer!, allow_hosts: [], product: d.products.linkding!, component: null, phase: null, feature: { title: "Share" }, earlier: {}, previous: null, feedback: null, context: { notes: [], left_out: [], hash: "" }, ...o });
  const drawing = input({}), draws = writePrompt(drawing), tools = lookingTools(drawing, "app", home);
  for (const w of [/How to design/, /sh \/task\/start/, /\{\{anna_password\}\} \(here anna-password\)/, /no_screen/]) assert.match(draws, w); assert.match(tools.files["/task/start"]!, /export FOR_BROWSER='yes'\n[\s\S]*LD_CSRF_TRUSTED_ORIGINS='http:\/\/127\.0\.0\.1:9090'/); assert.match(tools.files["/task/look"]!, /out\/result\.json/); assert.deepEqual(tools.folders, {});
  const again = input({ previous: design, feedback: "prototype: F-1 is dead" }); assert.deepEqual(lookingTools(again, "app", home).folders, { "/task/out/prototype": { "index.html": "x" } }); assert.match(writePrompt(again), /files are in \/task\/out\/prototype\/ again/);
  const phase = { name: "All", changes: [{ component: "app", task: "Build it", contracts: {}, adopts: [] }] }, build = input({ stage: "build", output: "change", component: "app", phase, earlier: { design } }), told = writePrompt(build);
  assert.match(told, /Approved earlier: design[\s\S]*note-open: Not shared/); assert.match(told, /sh \/task\/look product/); assert.doesNotMatch(told, /sha256|How to design/); assert.deepEqual(lookingTools(build, "app", home).folders, { "/task/design": { "index.html": "x" } });
  const plan = input({ stage: "plan", output: "plan", earlier: { design } }); assert.match(writePrompt(plan), /approved design is fixed too/); assert.deepEqual(Object.keys(lookingTools(plan, null, home).files), []); assert.ok(lookingTools(plan, null, home).folders["/task/design"]);
  const usual = input({ settings: d.roles.builder!, stage: "build", output: "change", component: "app", phase }); assert.deepEqual(lookingTools(usual, "app", home), { files: {}, folders: {} }); assert.doesNotMatch(writePrompt(usual), /design/i);
  writeFileSync(home.at(prototype.path), "{}"); assert.throws(() => lookingTools(build, "app", home), /were changed/, "nobody builds from other files");
});

const one = { phases: [{ name: "All", changes: [{ component: "app", task: "Do it" }] }] };
test("a design goes back until it is right, a person approves it, and what was built unlike it goes back too", db, async () => {
  const l = await lab({ script: { plan: one, undrawn: true, unlike: ["build/app"] } });
  try {
    await l.start("fix", "notes", "", withDesign); l.boot(); const asked: string[] = [];
    assert.equal((await l.drive((w) => { asked.push(w.topic); return w.topic === "design#1/approval" ? { decision: "changes", note: "A bigger button" } : yes(); })).state, "finished");
    assert.deepEqual(asked, ["define#1/approval", "design#1/approval", "design#2/approval", "check@1#1/approval"]);
    const calls = l.calls(), of = (s: string) => calls.filter((c) => c.input.stage === s).map((c) => c.input as AgentInput); assert.equal(of("design").length, 3);
    assert.match(of("design")[1]!.feedback!, /design-valid: .*AC-9 is not an approved requirement/); assert.match(of("design")[2]!.feedback!, /A bigger button/); assert.equal(of("design")[2]!.previous!.type, "design");
    assert.equal(of("plan")[0]!.earlier.design!.type, "design"); assert.equal(of("build").length, 2); assert.match(of("build")[1]!.feedback!, /design-match: note-open was not reached/); assert.ok(!JSON.stringify(of("design")).includes("hidden-path"), "a designer sees no hidden test");
    const tried = (await l.store.events("run")).filter((e) => e.type === "gates.finished" && e.data.stage === "design").map((e) => (e.data.results as any[]).map((r) => `${r.id} ${r.outcome}`)); assert.deepEqual(tried[0], ["design-valid fail", "prototype skipped"]);
  } finally { await l.close(); }
});
test("kills around a design lose nothing and pay nothing twice", db, async () => {
  const l = await lab({ crashes: "design#1", script: { plan: one, unlike: ["build/app"] } });
  try {
    await l.start("fix", "notes", "", withDesign); l.boot(); assert.equal((await l.drive(yes)).state, "finished"); assert.ok(l.starts() > 3);
    const done = (await l.store.events("run")).filter((e) => e.type === "agent.finished"); assert.equal(done.length, 5); assert.equal(new Set(l.calls().map((c) => c.key)).size, 5);
  } finally { await l.close(); }
});
