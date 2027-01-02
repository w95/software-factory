import "./tidy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, request, type IncomingHttpHeaders, type Server } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { ADMIN, lab, sleep, withDesign } from "./lab.ts";
import { DRAWN } from "../src/fake/fake.ts";
import { previewCertificate, previewPorts } from "../src/cluster.ts";
import { loadDefinition } from "../src/engine/definition.ts";
import { hashOf } from "../src/engine/hash.ts";
import type { Preview } from "../src/engine/store.ts";
import type { Definition } from "../src/engine/types.ts";
import { caddyfile, publicNames } from "../src/public.ts";
import { previews } from "../src/previews/loop.ts";
import { inward, outward, previewProxy, tellProxy, type Open } from "../src/previews/proxy.ts";
import { closesAt, IDLE, LIFE, previewAddress, PROTOTYPE_PORT } from "../src/previews/rule.ts";
import { Home } from "../src/runner/home.ts";
import type { Parts } from "../src/runner/runner.ts";
import type { Box, Sandboxes } from "../src/runner/sandbox.ts";
import { web } from "../src/web/server.ts";
import type { Run } from "../ui/src/types.ts";

const db = { skip: ADMIN ? false : "set DATABASE_URL to run this", timeout: 60_000 };
const listen = async (s: Server) => { await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok)); return (s.address() as { port: number }).port; };
const shut = (...all: Server[]) => { for (const s of all) { s.closeAllConnections(); s.close(); } };
const until = async (what: string, fn: () => Promise<unknown> | unknown) => { for (const end = Date.now() + 10_000; !(await fn()); await sleep(20)) if (Date.now() > end) throw new Error(`never: ${what}`); };
type Got = { status: number; headers: IncomingHttpHeaders; text: string };
const get = (port: number, host: string, at = "/", o: { method?: string; headers?: Record<string, string | string[]>; body?: string } = {}) => new Promise<Got>((ok, no) => {
  const q = request({ host: "127.0.0.1", port, path: at, method: o.method ?? "GET", headers: { host, ...o.headers } }, async (r) => { let text = ""; try { for await (const c of r) text += c; ok({ status: r.statusCode!, headers: r.headers, text }); } catch (e) { no(e); } }); q.on("error", no); q.end(o.body);
});

test("a preview closes a day after its start or an hour after the last visit, and the start counts as a visit", () => {
  const t = new Date("2026-12-31T00:00:00Z"), at = (visit: number | null) => closesAt({ started_at: t, visited_at: visit === null ? null : new Date(+t + visit) }) - +t;
  assert.equal(at(null), IDLE); assert.equal(at(-5000), IDLE); assert.equal(at(IDLE), 2 * IDLE); assert.equal(at(LIFE - 1000), LIFE);
  assert.deepEqual([IDLE, LIFE], [3_600_000, 86_400_000]);
  assert.equal(previewAddress("https://*.example.org").of("abc"), "https://abc.example.org"); assert.equal(previewAddress("http://*.localhost:4500").domain, "localhost");
  for (const bad of ["", "https://example.org", "https://*.example.org/x", "ftp://*.example.org", "https://a.*.org"]) assert.throws(() => previewAddress(bad), /not an address/);
});

test("the product file says how a preview differs, and a mistake in it is found", () => {
  const load = (more: string, start = true) => {
    const dir = mkdtempSync(path.join(tmpdir(), "factory-definition-")); execFileSync("cp", ["-r", `${path.resolve(import.meta.dirname, "../demo")}/.`, dir]);
    const f = path.join(dir, "products/demo.yaml"), t = execFileSync("cat", [f], { encoding: "utf8" });
    writeFileSync(f, t.replace(/^(\s*)commands:/m, (_, by) => `${by}${start ? `start: { command: x, port: 3000, ready: /, seconds: 5 }\n${by}` : ""}${more}\n${by}commands:`)); return loadDefinition(dir).definition;
  };
  const d = load('preview: { env: { LISTEN: 0.0.0.0, ORIGIN: "{address}" }, about: Sign in as x }'); assert.deepEqual(Object.values(d.products.demo!.components)[0]!.preview, { env: { LISTEN: "0.0.0.0", ORIGIN: "{address}" }, about: "Sign in as x" }); assert.deepEqual(previewPorts(d), [3000]);
  assert.deepEqual(previewPorts(load("reruns: 1")), []);
  assert.throws(() => load("preview: {}", false), /needs "start"/); assert.throws(() => load("preview: { env: { lower: x } }"), /names in capitals/); assert.throws(() => load("preview: { env: { A: 1 } }"), /names in capitals/); assert.throws(() => load("preview: { about: 5 }"), /must be a text/); assert.throws(() => load("preview: { port: 5 }"), /port/);
});

test("previews need a domain, a login and a certificate of their own", () => {
  const base = { FACTORY_PAGE_DOMAIN: "factory.example.com", FACTORY_ACCESS_TEAM: "t", FACTORY_ACCESS_AUDIENCE: "a".repeat(64), FACTORY_PREVIEW_AUDIENCE: "b".repeat(64) };
  const p = publicNames({ ...base, FACTORY_PREVIEW_DOMAIN: "example.org" })!; assert.equal(p.preview, "example.org"); assert.deepEqual(p.access, { team: "t", audience: "a".repeat(64), previews: "b".repeat(64) });
  assert.equal(publicNames(base)!.preview, null); assert.equal(publicNames(base)!.access.previews, undefined);
  assert.equal(publicNames({ ...base, FACTORY_PREVIEW_DOMAIN: "*.example.org" })!.preview, "example.org", "the star may be written");
  for (const near of ["example.com", "preview.example.com", "*.preview.example.com", "*-preview.example.com", "x.factory.example.com", "factory.example.com"]) assert.throws(() => publicNames({ ...base, FACTORY_PREVIEW_DOMAIN: near }), /domain of its own|not a name/, near);
  for (const other of ["FACTORY_GATEWAY_DOMAIN", "FACTORY_VAULT_DOMAIN"]) assert.throws(() => publicNames({ ...base, FACTORY_GATEWAY_SHARED_LOGIN: "off", [other]: "x.example.org", FACTORY_PREVIEW_DOMAIN: "example.org" }), /domain of its own/);
  for (const bad of ["", "x", "a".repeat(64)]) assert.throws(() => publicNames({ ...base, FACTORY_PREVIEW_DOMAIN: "example.org", FACTORY_PREVIEW_AUDIENCE: bad }), /application of its own/);
  assert.throws(() => publicNames({ FACTORY_PREVIEW_DOMAIN: "example.org" }), /needs FACTORY_PAGE_DOMAIN/); assert.throws(() => publicNames({ ...base, FACTORY_PREVIEW_DOMAIN: "*.*.example.org" }), /not a name/);
  const on = caddyfile(p, ["10.0.0.0/8"]), off = caddyfile(publicNames(base)!, ["10.0.0.0/8"]);
  assert.match(on, /\n\*\.example\.org \{\n\ttls \/certificates\/tls\.crt \/certificates\/tls\.key\n[^}]*import asked previews:4500 \/check\/preview\n/); assert.doesNotMatch(off, /preview|certificates/); assert.equal(on.match(/import shown web:80 \/check\n/g)!.length, 1);

  const home = new Home(mkdtempSync(path.join(tmpdir(), "factory-certificate-"))), make = (names: string, crt: string, key: string) => execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=x", "-addext", `subjectAltName=${names}`, "-keyout", home.at(key), "-out", home.at(crt)], { stdio: "ignore" });
  assert.equal(previewCertificate(home, null), null); assert.throws(() => previewCertificate(home, "example.org"), /a file is missing/);
  make("DNS:*.example.org", "preview.crt", "preview-certificate.key"); assert.match(previewCertificate(home, "example.org")!["tls.key"], /PRIVATE KEY/);
  assert.throws(() => previewCertificate(home, "example.net"), /other names/); assert.throws(() => previewCertificate(home, "example.org", Date.now() + 3 * LIFE), /not valid now/);
  make("DNS:*.example.org", "other.crt", "preview-certificate.key"); assert.throws(() => previewCertificate(home, "example.org"), (e: Error) => /belongs to another/.test(e.message) && !/PRIVATE/.test(e.message));
  writeFileSync(home.at("preview.crt"), "x"); assert.throws(() => previewCertificate(home, "example.org"), /cannot be read/);
});

test("headers and cookies of the login and of the factory never reach the product, and the product cannot reach out of its name", () => {
  const h = inward({ host: "n.example.org", cookie: "a=1; CF_Authorization=x; CF_AppSession=y; factory_12ab=z; b=2; cf_clearance=q", "cf-access-jwt-assertion": "x", "cf-access-authenticated-user-email": "x@example.com", "cf-connecting-ip": "1.2.3.4", "x-forwarded-for": "1.2.3.4", "x-forwarded-proto": "http", "x-real-ip": "1.2.3.4", connection: "keep-alive, x-secret", "x-secret": "1", "keep-alive": "5", upgrade: "h2c", origin: "https://n.example.org", authorization: "Token own", "x-csrftoken": "t" }, true);
  assert.deepEqual(h, { host: "n.example.org", cookie: "a=1; b=2", origin: "https://n.example.org", authorization: "Token own", "x-csrftoken": "t", "x-forwarded-proto": "https", "x-forwarded-host": "n.example.org" });
  assert.equal(inward({ host: "n", cookie: "CF_Authorization=x" }, false).cookie, undefined);
  const r = outward({ "set-cookie": ["a=1; Path=/", "b=2; Domain=example.org", "c=3; path=/; DOMAIN = .example.org", "CF_Authorization=x", "factory_1=x", "d=a domain"], "cache-control": "public, max-age=9", "cdn-cache-control": "public", "cloudflare-cdn-cache-control": "public", expires: "9", "alt-svc": "h3", "strict-transport-security": "max-age=0", "x-robots-tag": "all", "content-type": "text/html", location: "http://n.example.org/x" }, "n.example.org", true);
  assert.deepEqual(r, { "set-cookie": ["a=1; Path=/", "d=a domain"], "content-type": "text/html", location: "https://n.example.org/x", "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" });
  assert.equal(outward({ location: "http://elsewhere.example/x" }, "n.example.org", true).location, "http://elsewhere.example/x"); assert.equal(outward({ location: "/x" }, "n", true).location, "/x");
});

const KEY = "only-for-telling", ONE = "a".repeat(32), TWO = "b".repeat(32);
/** A pretend product, and the proxy in front of it with a clock that can be moved. */
async function way() {
  const seen: { url: string; headers: IncomingHttpHeaders; body: string }[] = []; let clock = Date.now(), healthy = true;
  const product = createServer(async (q, r) => {
    let body = ""; for await (const c of q) body += c;
    if (q.url!.endsWith("/health")) return void r.writeHead(healthy ? 200 : 500).end();
    seen.push({ url: q.url!, headers: q.headers, body });
    if (q.url!.endsWith("/slow")) return void r.write("begun");
    if (q.url!.endsWith("/go")) return void r.writeHead(302, { location: `http://${q.headers.host}/there`, "set-cookie": ["s=1; HttpOnly", "t=1; Domain=example.org"] }).end();
    r.end("the product");
  });
  product.on("upgrade", (q, s) => { seen.push({ url: q.url!, headers: q.headers, body: "" }); s.on("error", () => {}); s.write("HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-accept: yes\r\n\r\n"); s.on("data", (d: Buffer) => s.write(`echo ${d}`)); });
  const { front, back } = previewProxy({ domain: "example.org", https: true, key: KEY, now: () => clock }), inside = await listen(product), port = await listen(front), control = await listen(back), url = `http://127.0.0.1:${control}`;
  const open = (name: string, more: Partial<Open> = {}): Open => ({ name, address: `127.0.0.1:${inside}`, ready: "/health", until: clock + IDLE, ...more });
  return { seen, port, url, open, tell: tellProxy(url, KEY), at: (name: string, path?: string, o?: Parameters<typeof get>[3]) => get(port, `${name}.example.org`, path, o), pass: (ms: number) => { clock += ms; }, sick: () => { healthy = false; }, close: () => shut(front, back, product) };
}
test("only an open name leads to its product, and every other one says the same", async () => {
  const w = await way();
  try {
    assert.equal((await w.at(ONE)).status, 503, "nothing is known before the engine said something"); await w.tell([w.open(ONE)]);
    const ok = await w.at(ONE, "/list?x=1", { method: "POST", body: "hello", headers: { cookie: "CF_Authorization=p; s=1", "cf-access-jwt-assertion": "p", origin: `https://${ONE}.example.org` } });
    assert.equal(ok.status, 200); assert.equal(ok.text, "the product"); assert.equal(ok.headers["cache-control"], "no-store"); assert.match(String(ok.headers["x-robots-tag"]), /noindex/);
    const got = w.seen.at(-1)!; assert.equal(got.url, "/list?x=1"); assert.equal(got.body, "hello"); assert.equal(got.headers.cookie, "s=1"); assert.equal(got.headers.host, `${ONE}.example.org`); assert.equal(got.headers.origin, `https://${ONE}.example.org`); assert.doesNotMatch(JSON.stringify(got.headers), /cf-|CF_/i);
    const closed = await w.at(TWO), before = w.seen.length; assert.equal(closed.status, 404); assert.match(closed.text, /This preview is closed/);
    for (const host of [`${TWO}.example.org`, "example.org", `x.${ONE}.example.org`, `${ONE}.example.org.evil.example`, `${ONE}.example.com`, ONE, "", "factory.example.com", "constructor.example.org"]) { const r = await get(w.port, host); assert.equal(r.status, 404, host); assert.equal(r.text, closed.text, host); }
    assert.equal((await get(w.port, `${ONE}.EXAMPLE.org:443`)).status, 200); assert.equal(w.seen.length, before + 1);
    const to = await w.at(ONE, "/go"); assert.equal(to.status, 302); assert.equal(to.headers.location, `https://${ONE}.example.org/there`); assert.deepEqual(to.headers["set-cookie"], ["s=1; HttpOnly"]);
    // An address of the sandbox service can have a path. Dots must not lead out of it.
    const name = "c".repeat(32); await w.tell([w.open(ONE), w.open(name, { address: `${w.open(ONE).address}/proxy/9090` })]);
    for (const [at, inside] of [["/a?b", "/proxy/9090/a?b"], ["/../../x", "/proxy/9090/x"], ["/%2e%2e/%2E%2e/x", "/proxy/9090/x"], ["//evil.example/x", "/proxy/9090//evil.example/x"], ["/a/", "/proxy/9090/a/"]]) { await w.at(name, at); assert.equal(w.seen.at(-1)!.url, inside, at); }
    const n = w.seen.length; await w.at(ONE, "http://evil.example/x"); assert.equal(w.seen.length, n, "only a path is taken");
  } finally { w.close(); }
});
test("a preview that closes cuts what is still open, and time alone closes it too", async () => {
  const w = await way();
  try {
    await w.tell([w.open(ONE), w.open(TWO)]); const slow = w.at(ONE, "/slow").then(() => "ended", () => "cut"); await until("a slow request", () => w.seen.some((x) => x.url === "/slow"));
    const s = connect(w.port, "127.0.0.1"); let said = ""; s.on("data", (d) => (said += d)); const gone = new Promise((r) => s.on("close", r)); s.on("error", () => {});
    s.write(`GET /socket HTTP/1.1\r\nhost: ${ONE}.example.org\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-key: k\r\ncookie: CF_Authorization=p; s=1\r\n\r\n`); await until("the socket", () => said.includes("101"));
    assert.match(said, /sec-websocket-accept: yes/); s.write("hi"); await until("an echo", () => said.includes("echo hi")); assert.equal(w.seen.find((x) => x.url === "/socket")!.headers.cookie, "s=1");
    await w.tell([w.open(TWO)]); assert.equal(await slow, "cut"); await gone; assert.equal((await w.at(ONE)).status, 404); assert.equal((await w.at(TWO)).status, 200);
    const other = connect(w.port, "127.0.0.1"); let no = ""; other.on("data", (d) => (no += d)); const end = new Promise((r) => other.on("close", r)); other.write(`GET / HTTP/1.1\r\nhost: ${TWO}.example.org\r\nupgrade: h2c\r\nconnection: Upgrade\r\n\r\n`); await end; assert.match(no, /^HTTP\/1\.1 404/, "no other protocol");
    w.pass(130_000); assert.equal((await w.at(TWO)).status, 503, "the engine is silent for too long"); await w.tell([w.open(TWO, { until: 5 })]); assert.equal((await w.at(TWO)).status, 404, "its time is over");
  } finally { w.close(); }
});
test("only the engine can say what is open, and hears about visits and health", async () => {
  const w = await way();
  try {
    await assert.rejects(tellProxy(w.url, "wrong")([w.open(ONE)]), /refused the engine \(403\)/); assert.equal((await w.at(ONE)).status, 503);
    for (const bad of [{ name: "short" }, { address: "evil" }, { address: "a:1@b:2" }, { ready: "x" }, { until: null as never }]) await assert.rejects(w.tell([w.open(ONE, bad)]), /\(400\)/, JSON.stringify(bad));
    assert.deepEqual((await w.tell([w.open(ONE)]))[ONE], { visited: null, answers: null }, "nobody tried yet, and that is not an answer"); await until("an answer", async () => (await w.tell([w.open(ONE)]))[ONE]!.answers === true);
    assert.equal((await w.tell([w.open(ONE)]))[ONE]!.visited, null, "its own look is not a visit"); await w.at(ONE); assert.ok((await w.tell([w.open(ONE)]))[ONE]!.visited);
    w.sick(); w.pass(16_000); await until("no answer", async () => (await w.tell([w.open(ONE)]))[ONE]!.answers === false);
  } finally { w.close(); }
});

/** Sandboxes that only remember. "start" decides whether the product starts. */
class Rooms implements Sandboxes {
  open = new Map<string, { preview: boolean; seconds: number; hosts: string[]; gateway: unknown }>(); envs: Record<string, string>[] = []; swept = 0; hold = false; broken = false; private n = 0;
  async find() { return null; }
  async sweep(keep: Set<string>) { this.swept++; for (const [label, x] of this.open) if (x.preview && !keep.has(label)) this.open.delete(label); }
  async create(label: string, o: { seconds: number; gateway: unknown; hosts: string[]; preview?: boolean }): Promise<Box> {
    this.open.set(label, { preview: !!o.preview, seconds: o.seconds, hosts: o.hosts, gateway: o.gateway }); const n = ++this.n;
    return {
      id: label, write: async () => {}, read: async () => null, bytes: async () => null, start: async (_, env) => { this.envs.push(env ?? {}); }, close: async () => { this.open.delete(label); }, address: async () => `10.0.0.${n}:3000`,
      run: async (command) => { while (this.hold && this.open.has(label)) await sleep(10); if (!this.open.has(label)) throw new Error("the sandbox is gone"); return this.broken && command.includes("curl") ? { code: 1, output: "it stopped with code 1, key a-secret-value" } : { code: 0, output: "" }; },
    };
  }
}
const showable = (d: Definition) => { const c = d.products.notes!.components.app!; c.start = { command: "run", port: 3000, ready: "/", seconds: 5, values: {}, about: "" }; c.preview = { env: { ORIGIN: "{address}" }, about: "Sign in as anna" }; d.pipelines.fix = ["plan", "build", "check", "release"]; };
async function world(o: { places?: number } = {}) {
  const l = await lab(), rooms = new Rooms(), home = new Home(path.join(l.dir, "home")), told: Open[][] = [], seen: Record<string, number> = {}; home.opened = { K: "a-secret-value" };
  let clock = Date.now(), dead = false, answers: boolean | null = true, loop: ReturnType<typeof previews> | null = null;
  const say = (run: string, key: string, type: string, data: object) => l.store.append(run, key, type, data);
  const x = {
    l, rooms, told, seen, home, pass: (ms: number) => { clock += ms; }, kill: () => { dead = true; }, mute: (a: boolean | null) => { answers = a; }, revive: () => { dead = false; },
    begin: () => { loop = previews({ store: l.store, parts: { home, repos: { files: async () => Buffer.from("") }, sandboxes: rooms } as unknown as Parts, url: "https://*.example.org", places: o.places, pollMs: 15, reachMs: 400, silentMs: 60_000, now: () => clock, say: () => {}, tell: async (open) => { if (dead) throw new Error("away"); told.push(open); return Object.fromEntries(open.map((p) => [p.name, { visited: seen[p.name] ?? null, answers }])); } }); },
    stop: async () => { await loop?.stop(); loop = null; },
    /** The log of a run whose version waits for approval. */
    async ask(run: string, n = 1, change = showable) {
      if (!(await l.store.run(run))) { await l.start("fix", "notes", "", change, run); await say(run, "started", "run.started", {}); await say(run, "plan#1:agent", "agent.finished", { stage: "plan", cost_usd: 0, evidence: [], artifact: { type: "plan", hash: "p", body: { phases: [{ name: "All", changes: [{ component: "app", task: "t" }] }] } } }); }
      const version = `v${n}`, artifact = hashOf({ type: "change_set", body: { phase: "All", versions: { app: version } } }), topic = `check@1#${n}/approval`;
      await say(run, `build@1#${n}/app/1:agent`, "agent.finished", { stage: "build", component: "app", cost_usd: 0, evidence: [], artifact: { type: "change", hash: `h${n}`, body: { version, base: "0123", patch: "", title: "T", summary: "S" } } });
      await say(run, `check@1#${n}/approval:waiting`, "waiting", { topic, workflow: "w", why: "approval", reason: "", artifact, allowed: ["approve", "changes", "stop"] }); return { run, topic, artifact };
    },
    end: (w: { run: string; topic: string }, type: string, data: object = {}) => say(w.run, `${w.topic}:${type}`, type, { topic: w.topic, ...data }),
    row: async (w: { run: string; topic: string; artifact: string }) => (await l.store.preview(w)) as Preview,
    is: (w: { run: string; topic: string; artifact: string }, state: string) => until(`${w.run} ${state}`, async () => (await l.store.preview(w))?.state === state),
    close: async () => { await loop?.stop(); await l.close(); },
  };
  return x;
}
const same = (a: Preview, b: Preview) => assert.equal(a.name, b.name);

test("a change that waits gets one preview of exactly that version, with nothing in it but the product", db, async () => {
  const x = await world();
  try {
    const w = await x.ask("run"); x.begin(); await x.is(w, "ready"); const p = await x.row(w);
    assert.match(p.name, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/); assert.equal(p.url, `https://${p.name}.example.org`); assert.match(p.sandbox!, /^p-[0-9a-f]{32}$/, "never the label of an attempt");
    assert.deepEqual([...x.rooms.open.values()], [{ preview: true, seconds: 86_400, hosts: [], gateway: null }]); assert.equal(x.rooms.envs[0]!.ORIGIN, p.url); assert.doesNotMatch(JSON.stringify(x.rooms.envs), /a-secret-value/);
    assert.deepEqual(x.told.at(-1), [{ name: p.name, address: p.address, ready: "/", until: +p.started_at + IDLE }]);
    // A new version closes the old one and gets another name.
    await x.end(w, "withdrawn"); const next = await x.ask("run", 2); await x.is(next, "ready"); await x.is(w, "closed"); const q = await x.row(next); assert.notEqual(q.name, p.name);
    await until("one sandbox", () => x.rooms.open.size === 1); assert.ok(x.rooms.open.has(q.sandbox!)); assert.deepEqual(x.told.at(-1)!.map((o) => o.name), [q.name]);
    await x.end(next, "decision.made", { decision: "approve", by: "e" }); await x.is(next, "closed"); await until("no sandbox", () => x.rooms.open.size === 0); await until("its trace", async () => (await x.row(next)).sandbox === null); assert.deepEqual(x.told.at(-1), []);
    const third = await x.ask("other"); await x.is(third, "ready"); await x.l.store.append("other", "other:ended", "run.ended", { state: "stopped" }); await x.is(third, "closed");
    assert.equal((await x.l.store.events("run")).some((e) => /preview/.test(JSON.stringify(e))), false, "nothing of it is in the log");
  } finally { await x.close(); }
});
test("a product without a preview has none, and neither has a question about something else", db, async () => {
  const x = await world();
  try {
    const without = await x.ask("run", 1, (d) => { showable(d); delete d.products.notes!.components.app!.preview; }), odd = await x.ask("odd"); await x.end(odd, "withdrawn");
    const plan = { run: "odd", topic: "plan#1/approval", artifact: "p" }; await x.l.store.append("odd", "plan#1/approval:waiting", "waiting", { topic: plan.topic, workflow: "w", why: "approval", reason: "", artifact: "p", allowed: ["approve"] });
    const wrong = { run: "odd", topic: "check@1#9/approval", artifact: "of-something-else" }; await x.l.store.append("odd", "check@1#9/approval:waiting", "waiting", { topic: wrong.topic, workflow: "w", why: "approval", reason: "", artifact: wrong.artifact, allowed: ["approve"] });
    x.begin(); await until("a few looks", () => x.told.length > 5); for (const w of [without, plan, wrong]) assert.equal(await x.l.store.preview(w), null); assert.equal(x.rooms.open.size, 0);
  } finally { await x.close(); }
});
test("time closes a preview, a visit keeps it for another hour, and a day is the end", db, async () => {
  const x = await world();
  try {
    const w = await x.ask("run"); x.begin(); await x.is(w, "ready"); const p = await x.row(w), t = +p.started_at;
    x.pass(IDLE - 60_000); x.seen[p.name] = t + IDLE - 60_000; await until("the visit", async () => (await x.row(w)).visited_at); x.pass(120_000); await sleep(100); assert.equal((await x.row(w)).state, "ready");
    x.pass(IDLE); await x.is(w, "closed"); assert.match((await x.row(w)).reason, /Nobody used it for 60 minutes/); await until("no sandbox", () => x.rooms.open.size === 0);
    // It is opened again only when a person asks, under a new address.
    await sleep(100); assert.equal((await x.row(w)).state, "closed"); await x.l.store.askPreview(w); await x.is(w, "ready"); const again = await x.row(w); assert.notEqual(again.name, p.name); assert.equal(again.visited_at, null);
    for (let h = 0; h < 47; h++) { x.pass(IDLE / 2); x.seen[again.name] = +again.started_at + (h + 1) * (IDLE / 2); await until("a visit", async () => +(await x.row(w)).visited_at! >= x.seen[again.name]!); }
    assert.equal((await x.row(w)).state, "ready"); x.pass(IDLE); await x.is(w, "closed"); assert.match((await x.row(w)).reason, /open for a day/);
  } finally { await x.close(); }
});
test("after a restart what is ready stays, what was starting starts again, and leftovers go", db, async () => {
  const x = await world();
  try {
    const one = await x.ask("one"); x.begin(); await x.is(one, "ready"); const before = await x.row(one);
    x.rooms.hold = true; const two = await x.ask("two"); await until("a start", async () => (await x.l.store.preview(two))?.state === "starting" && x.rooms.open.size === 2); const half = await x.row(two); await x.stop();
    assert.equal(x.rooms.open.size, 1); assert.equal((await x.row(one)).state, "ready"); assert.equal((await x.row(two)).state, "starting");
    // As after a kill: the half-started one is still there, and one that nobody knows. A sandbox of an attempt has nothing to do with it.
    const left = { preview: true, seconds: 1, hosts: [], gateway: null }; x.rooms.open.set(half.sandbox!, left); x.rooms.open.set("p-unknown", left); x.rooms.open.set("a-attempt", { ...left, preview: false }); x.rooms.hold = false;
    x.begin(); await x.is(two, "ready"); same(await x.row(one), before); const now = await x.row(two); assert.notEqual(now.name, half.name);
    assert.deepEqual([...x.rooms.open.keys()].sort(), ["a-attempt", before.sandbox, now.sandbox].sort());
    // Decided while the engine was away.
    await x.stop(); await x.end(one, "decision.made", { decision: "stop", by: "e" }); x.begin(); await x.is(one, "closed"); await until("its sandbox is gone", () => !x.rooms.open.has(before.sandbox!)); assert.equal((await x.row(two)).state, "ready");
  } finally { await x.close(); }
});
test("a question of research has no preview, stands on the page, and does not hold up the previews of others", db, async () => {
  const { FOUND } = await import("../src/fake/fake.ts"), x = await world(), site = web({ store: x.l.store, home: x.home, key: "a-long-secret-key", hosts: ["127.0.0.1"], by: "e", previews: true }), at = await listen(site), topic = "research#1/approval";
  try {
    // One as it should be, and one that an agent left in a shape that nobody expected. Each came before the change that waits.
    const asked = []; for (const [run, body] of [["found", FOUND], ["broken", { problems: [null] }]] as const) {
      await x.l.start("fix", "notes", "", (d) => { showable(d); d.stages.research = { ...d.stages.plan!, id: "research", output: "problems" }; d.pipelines.fix = ["research", ...d.pipelines.fix!]; }, run);
      await x.l.store.append(run, "started", "run.started", {}); await x.l.store.append(run, "research#1:agent", "agent.finished", { stage: "research", cost_usd: 0, evidence: [], artifact: { type: "problems", hash: `of-${run}`, body } });
      await x.l.store.append(run, `${topic}:waiting`, "waiting", { topic, workflow: "w", why: "approval", reason: "", artifact: `of-${run}`, allowed: ["pick", "changes", "stop"], choices: ["P-1"] }); asked.push({ run, topic, artifact: `of-${run}` });
    }
    const change = await x.ask("run"); x.begin(); await x.is(change, "ready"); await until("a few looks", () => x.told.length > 5);
    for (const w of asked) assert.equal(await x.l.store.preview(w), null, w.run); assert.equal(x.rooms.open.size, 1);
    const cookie = (await get(at, "127.0.0.1", "/?key=a-long-secret-key")).headers["set-cookie"]![0]!.split(";")[0]!, r = JSON.parse((await get(at, "127.0.0.1", "/data/runs/found", { headers: { cookie } })).text) as Run;
    assert.equal(r.question!.kind, "problem"); assert.ok(r.problems!.length); assert.equal(r.preview, undefined);
    assert.equal((await get(at, "127.0.0.1", "/runs/found/preview", { method: "POST", headers: { cookie, origin: "http://127.0.0.1", accept: "application/json" }, body: new URLSearchParams({ topic, artifact: "of-found" }).toString() })).status, 400);
  } finally { shut(site); await x.close(); }
});
test("two places are enough for two, and the third can be opened later", db, async () => {
  const x = await world();
  try {
    x.begin(); const a = await x.ask("a"); await x.is(a, "ready"); const b = await x.ask("b"); await x.is(b, "ready"); const c = await x.ask("c"); await x.is(c, "closed");
    assert.match((await x.row(c)).reason, /All 2 places for previews are taken/); assert.equal(x.rooms.open.size, 2);
    await x.l.store.askPreview(c); await until("the same answer", async () => !(await x.row(c)).asked); assert.equal((await x.row(c)).state, "closed");
    await x.end(a, "decision.made", { decision: "approve", by: "e" }); await until("a free place", async () => (await x.row(a)).sandbox === null); await sleep(80); assert.equal((await x.row(c)).state, "closed", "not by itself");
    await x.l.store.askPreview(c); await x.is(c, "ready"); assert.equal(x.rooms.open.size, 2);
  } finally { await x.close(); }
});
test("a preview that does not start says why without a secret, and is not in the way", db, async () => {
  const x = await world();
  try {
    x.rooms.broken = true; const w = await x.ask("run"); x.begin(); await x.is(w, "failed"); const p = await x.row(w); assert.match(p.reason, /does not start: it stopped with code 1, key \[hidden\]/); await until("no sandbox", () => x.rooms.open.size === 0);
    assert.equal((await x.l.store.openApprovals()).length, 1, "the question still waits"); x.rooms.broken = false;
    x.mute(false); await x.l.store.askPreview(w); await until("another try", async () => (await x.row(w)).name !== p.name); await x.is(w, "failed"); assert.match((await x.row(w)).reason, /may listen only on 127\.0\.0\.1/);
    x.mute(true); await x.l.store.askPreview(w); await x.is(w, "ready"); x.mute(false); await sleep(80); assert.equal((await x.row(w)).state, "ready"); x.pass(61_000); await x.is(w, "failed"); assert.match((await x.row(w)).reason, /stopped answering/);
    // An answer while it starts: it closes at once, and that is no failure.
    x.mute(true); x.rooms.hold = true; await x.l.store.askPreview(w); await until("a start", () => x.rooms.open.size === 1); await x.end(w, "decision.made", { decision: "approve", by: "e" }); await x.is(w, "closed"); await until("no sandbox", () => x.rooms.open.size === 0);
  } finally { await x.close(); }
});
test("a proxy that is away does not keep old sandboxes open", db, async () => {
  const x = await world();
  try {
    const w = await x.ask("run"); x.begin(); await x.is(w, "ready"); x.kill(); await x.end(w, "decision.made", { decision: "approve", by: "e" }); await x.is(w, "closed"); await until("no sandbox", () => x.rooms.open.size === 0);
  } finally { await x.close(); }
});
test("the page shows the preview next to the approval, and only the exact version can be opened again", db, async () => {
  const x = await world(), sites = [true, false].map((on) => web({ store: x.l.store, home: x.home, key: "a-long-secret-key", hosts: ["127.0.0.1"], by: "e", previews: on })), [on, off] = [await listen(sites[0]!), await listen(sites[1]!)];
  try {
    const cookie = (await get(on, "127.0.0.1", "/?key=a-long-secret-key")).headers["set-cookie"]![0]!.split(";")[0]!, read = async (port = on) => JSON.parse((await get(port, "127.0.0.1", "/data/runs/run", { headers: { cookie } })).text) as Run;
    const w = await x.ask("run"); assert.deepEqual((await read()).preview, { state: "starting", about: "Sign in as anna" }); assert.equal((await read(off)).preview, undefined);
    x.begin(); await x.is(w, "ready"); const p = await x.row(w), r = (await read()).preview!; assert.equal(r.url, p.url); assert.equal(r.closes, new Date(+p.started_at + IDLE).toISOString());
    x.pass(IDLE); await x.is(w, "closed"); assert.deepEqual((await read()).preview, { state: "closed", about: "Sign in as anna", reason: "Nobody used it for 60 minutes." }, "no address any more");
    const ask = (form: Record<string, string>, o: { cookie?: string; origin?: string; port?: number } = {}) => get(o.port ?? on, "127.0.0.1", "/runs/run/preview", { method: "POST", headers: { cookie: o.cookie ?? cookie, origin: o.origin ?? "http://127.0.0.1", accept: "application/json" }, body: new URLSearchParams(form).toString() }), right = { topic: w.topic, artifact: w.artifact };
    assert.equal((await ask(right, { cookie: "" })).status, 401); assert.equal((await ask(right, { origin: "https://evil.example" })).status, 403); assert.equal((await ask({ ...right, artifact: "x" })).status, 409); assert.equal((await ask(right, { port: off })).status, 400); assert.equal((await x.row(w)).asked, false);
    assert.equal((await ask(right)).status, 200); await x.is(w, "ready");
    // Answered here, but not yet taken by the engine: there is nothing left to look at.
    await x.stop(); await x.l.store.addDecision("run", w.topic, "w", { id: `web run ${w.topic}`, artifact: w.artifact, by: "e", note: "", decision: "approve" }); assert.equal((await read()).preview, undefined); assert.equal((await ask(right)).status, 409);
  } finally { shut(...sites); await x.close(); }
});
test("a prototype that waits is opened from its own files alone, and one whose files were changed is not", db, async () => {
  const x = await world(), drawn = async (n: number, text: string) => {
    const kept = JSON.stringify({ "index.html": text, "css/a.css": "p{}" }), file = x.home.save(`run/design#${n}`, "prototype.json", kept), sha = (t: string) => createHash("sha256").update(t).digest("hex"), topic = `design#${n}/approval`, artifact = `d${n}`;
    const body = { ...DRAWN, prototype: { sha256: file.sha256, path: file.path, files: Object.entries(JSON.parse(kept) as Record<string, string>).map(([name, t]) => ({ name, sha256: sha(t) })) } };
    await x.l.store.append("run", `design#${n}/1:agent`, "agent.finished", { stage: "design", component: null, cost_usd: 0, evidence: [file], artifact: { type: "design", hash: artifact, body } } as any);
    await x.l.store.append("run", `design#${n}/approval:waiting`, "waiting", { topic, workflow: "w", why: "approval", reason: "", artifact, allowed: ["approve", "changes", "stop"] }); return { w: { run: "run", topic, artifact }, file };
  }, site = web({ store: x.l.store, home: x.home, key: "a-long-secret-key", hosts: ["127.0.0.1"], by: "e", previews: true }), port = await listen(site);
  try {
    // No "start" and no "preview" in the product file: a prototype needs neither.
    await x.l.start("fix", "notes", "", withDesign, "run"); await x.l.store.append("run", "started", "run.started", {}); const one = await drawn(1, "<p>one</p>"); x.begin(); await x.is(one.w, "ready");
    assert.deepEqual([...x.rooms.open.values()], [{ preview: true, seconds: 86_400, hosts: [], gateway: null }]); assert.equal(x.told.at(-1)![0]!.ready, "/index.html");
    const cookie = (await get(port, "127.0.0.1", "/?key=a-long-secret-key")).headers["set-cookie"]![0]!.split(";")[0]!, r = JSON.parse((await get(port, "127.0.0.1", "/data/runs/run", { headers: { cookie } })).text) as Run;
    assert.equal(r.question!.kind, "design"); assert.equal(r.preview!.state, "ready"); assert.match(r.preview!.about, /This is a prototype/);
    await x.end(one.w, "decision.made", { decision: "changes", by: "e", note: "" }); await x.is(one.w, "closed"); await x.stop();
    const two = await drawn(2, "<p>two</p>"); writeFileSync(x.home.at(two.file.path), JSON.stringify({ "index.html": "<p>evil</p>", "css/a.css": "p{}" })); x.begin(); await x.is(two.w, "failed"); assert.match((await x.row(two.w)).reason, /were changed/); assert.equal(x.rooms.open.size, 0);
  } finally { shut(site); await x.close(); }
});
test("the port of a prototype is open in the cluster only if a factory has designs", () => {
  assert.deepEqual(previewPorts(loadDefinition(path.resolve(import.meta.dirname, "../linkding")).definition), [9090, PROTOTYPE_PORT]);
});
