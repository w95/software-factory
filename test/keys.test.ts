import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer as httpsServer } from "node:https";
import { type IncomingMessage, type ServerResponse } from "node:http";
import { connect as plain, type AddressInfo, type Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { connect as tls } from "node:tls";
import { authorityCertificate, certificates, trusted } from "../src/authority.ts";
import { exit, makePass, readPass } from "../src/exit.ts";
import { close as sealed, open as unsealed, spellings, Watch, type LentKey, type Order, type Receipt } from "../src/exit-keys.ts";

// Every key here is made up, and the API is a small program in this file.
const EXIT = "exit-key-of-a-test", OTHER = "authority-of-the-pretend-api", HOST = "api.example.com", KEY = "made-up-key-0123456789-abcdefghij", HOLDER = "the-factory-adds-the-real-key";
type Answer = (q: IncomingMessage, r: ServerResponse) => void;

async function world(o: { answer?: Answer; now?: () => number; name?: string } = {}) {
  const got: { method: string; url: string; headers: IncomingMessage["headers"]; raw: string[]; body: string }[] = [], said: string[] = [], opened: string[] = [];
  const api = httpsServer({ ...certificates(OTHER)(o.name ?? HOST) }, (q, r) => { let body = ""; q.on("data", (c) => body += c).on("end", () => { got.push({ method: q.method!, url: q.url!, headers: q.headers, raw: q.rawHeaders, body }); (o.answer ?? ((_, r) => r.end("hello")))(q, r); }); });
  await new Promise<void>((ok) => api.listen(0, "127.0.0.1", ok)); const far = (api.address() as AddressInfo).port;
  const start = async (port = 0, desk = 0) => { const x = exit(EXIT, { find: async (h) => h === "inside.example.com" ? ["10.0.0.7"] : ["93.184.216.34"], open: (a) => { opened.push(a); return plain(far, "127.0.0.1"); }, say: (l) => said.push(l), trust: [authorityCertificate(OTHER)], ...(o.now ? { now: o.now } : {}) }); await new Promise<void>((ok) => x.desk.listen(desk, "127.0.0.1", ok)); await new Promise<void>((ok) => x.listen(port, "127.0.0.1", ok)); return x; };
  let x = await start(); const port = (x.address() as AddressInfo).port, desk = (x.desk.address() as AddressInfo).port;
  const clock = o.now ?? Date.now; let at = 0;
  const send = async (order: object) => { const r = await fetch(`http://127.0.0.1:${desk}/loans`, { method: "POST", body: new Uint8Array(sealed(EXIT, { at: at = Math.max(at + 1, clock()), after: { boot: "", n: 0 }, ...order } as Order)) }); return { status: r.status, receipt: r.status === 200 ? await r.json() as Receipt : null }; };
  const lent = (more: Partial<LentKey> = {}): LentKey => ({ host: HOST, key: KEY, header: "authorization: Bearer {key}", requests: ["GET /v1/orders", "GET /v1/orders/*", "POST /v1/orders"], most: 200, ...more });
  const pass = (id = "one", hosts = [HOST], keyed = hosts) => makePass(EXIT, { hosts, until: Date.now() + 60_000, loan: { id, hosts: keyed } });
  /** A connection as a sandbox makes it. `from` is another address on this machine, so another sandbox. */
  const line = (host = HOST, p = pass(), from = "127.0.0.1") => new Promise<Socket>((ok, fail) => {
    const s = plain({ port, host: "127.0.0.1", localAddress: from }); s.on("error", fail); s.write(`CONNECT ${host}:443 HTTP/1.1\r\nhost: ${host}:443\r\nproxy-authorization: Basic ${Buffer.from(`sandbox:${p}`).toString("base64")}\r\n\r\n`);
    s.once("data", (d) => { const code = String(d).split(" ")[1]; if (code !== "200") { s.destroy(); return fail(new Error(`CONNECT ${code}`)); } const t = tls({ socket: s, servername: host, ca: [authorityCertificate(EXIT)], ALPNProtocols: ["http/1.1"] }, () => ok(t)); t.on("error", fail); });
  });
  /** Sends exactly these signs, and gives back everything that came. */
  const raw = async (text: string, o: { host?: string; pass?: string; from?: string } = {}) => { const s = await line(o.host, o.pass, o.from); let out = ""; s.on("error", () => {}); s.on("data", (d) => out += d.toString("latin1")); s.write(text); await new Promise((ok) => s.on("close", ok)); return out; };
  const ask = (method: string, way: string, headers: Record<string, string> = {}, body = "", o = {}) => raw(`${method} ${way} HTTP/1.1\r\n${Object.entries({ host: HOST, authorization: `Bearer ${HOLDER}`, connection: "close", ...(body ? { "content-length": String(Buffer.byteLength(body)) } : {}), ...headers }).map(([k, v]) => `${k}: ${v}\r\n`).join("")}\r\n${body}`, o);
  return { got, said, opened, send, lent, pass, line, raw, ask, port, desk, lend: (keys = [lent()], more = {}) => send({ do: "lend", id: "one", ms: 120_000, keys, used: {}, ...more }), end: (more = {}) => send({ do: "end", id: "one", ...more }),
    restart: async () => { x.closeAllConnections(); x.desk.closeAllConnections(); await Promise.all([new Promise((ok) => x.close(ok)), new Promise((ok) => x.desk.listening ? x.desk.close(ok) : ok(0))]); x = await start(port, desk); },
    close: () => { x.closeAllConnections(); x.close(); x.desk.closeAllConnections(); x.desk.close(); api.closeAllConnections(); api.close(); } };
}
type World = Awaited<ReturnType<typeof world>>;
const withWorld = (name: string, o: Parameters<typeof world>[0], run: (w: World) => Promise<void>) => test(name, { timeout: 15_000 }, async () => { const w = await world(o); try { await run(w); } finally { w.close(); } });
const status = (answer: string) => Number(answer.split(" ")[1]);

withWorld("the way out adds the key, and nothing else of the request changes", {}, async (w) => {
  await w.lend(); const r = await w.ask("POST", "/v1/orders?size=big&q=a%2Fb", { "x-own": "yes", "accept-encoding": "gzip, br", range: "bytes=0-3" }, "{\"n\":1}");
  assert.equal(status(r), 200, r);assert.match(r, /hello$/); assert.ok(!r.includes(KEY));
  const [q] = w.got; assert.deepEqual([q!.method, q!.url, q!.body, q!.headers.authorization, q!.headers["x-own"], q!.headers["accept-encoding"], q!.headers.range], ["POST", "/v1/orders?size=big&q=a%2Fb", "{\"n\":1}", `Bearer ${KEY}`, "yes", "identity", undefined]);
  assert.equal(q!.raw.filter((h) => h.toLowerCase() === "authorization").length, 1); assert.ok(!JSON.stringify(q).includes(HOLDER)); assert.ok(!Object.keys(q!.headers).some((h) => h.startsWith("proxy-")));
  const { receipt } = await w.end(); assert.deepEqual(receipt!.calls.map((c) => [c.host, c.method, c.path, c.answer]), [[HOST, "POST", "/v1/orders", "200"]]);
  assert.ok(!JSON.stringify([w.said, receipt]).match(new RegExp(`${KEY}|${HOLDER}|size=big|x-own`)), "no key, no header and nothing after the question mark is written down");
});
withWorld("a request that the plan does not name never leaves", {}, async (w) => {
  await w.lend(); const no = async (code: number, a: Promise<string>, what: string) => { const r = await a; assert.equal(status(r), code, `${what}: ${r.slice(0, 300)}`); };
  await no(403, w.ask("GET", "/v1/customers"), "another path"); await no(403, w.ask("DELETE", "/v1/orders/1"), "another method"); await no(403, w.ask("GET", "/v1/ordersx"), "a longer name"); await no(403, w.ask("get", "/v1/orders").then((r) => r || "x 403"), "a small method");
  for (const trick of ["/v1/orders/../customers", "/v1/orders/./1", "/v1/orders/%2e%2e/customers", "/v1/orders/%2E./customers", "/v1/orders/..%2fcustomers", "/v1/orders/%2F", "/v1/orders/a%5cb", "/v1/orders/a\\..\\b", "/v1/orders//x", "//v1/orders", "/v1/orders/..;/customers", "/v1/orders/%00", "/v1/orders/%", `https://${HOST}/v1/orders`, "https://other.example.com/v1/orders", "*"]) { const r = await w.ask("GET", trick); assert.ok(status(r) === 400 || status(r) === 403, `${trick}: ${r.slice(0, 200)}`); }
  await no(421, w.ask("GET", "/v1/orders", { host: "other.example.com" }), "another Host"); await no(421, w.ask("GET", "/v1/orders", { host: `${HOST}:8443` }), "another port");
  await no(501, w.ask("GET", "/v1/orders", { connection: "upgrade", upgrade: "websocket" }), "a WebSocket"); await no(403, w.ask("POST", "/v1/orders", { "x-http-method-override": "DELETE" }), "another method in a header"); await no(403, w.ask("POST", "/v1/orders?_method=DELETE"), "another method in the address");
  const two = await w.raw(`GET /v1/orders HTTP/1.1\r\nhost: ${HOST}\r\nhost: other.example.com\r\nconnection: close\r\n\r\n`); assert.ok([400, 421].includes(status(two)) || two === "", two.slice(0, 99));
  const smuggled = await w.raw(`POST /v1/orders HTTP/1.1\r\nhost: ${HOST}\r\ncontent-length: 4\r\ntransfer-encoding: chunked\r\n\r\n0\r\n\r\nDELETE /v1/orders/1 HTTP/1.1\r\nhost: ${HOST}\r\nconnection: close\r\n\r\n`); assert.ok(!smuggled.includes("hello"), smuggled.slice(0, 99));
  assert.deepEqual(w.got, [], "the API saw none of them"); assert.ok((await w.end()).receipt!.calls.every((c) => c.answer.startsWith("refused: ")));
});
withWorld("each request on one connection is checked on its own", {}, async (w) => {
  await w.lend(); const r = await w.raw(`GET /v1/orders HTTP/1.1\r\nhost: ${HOST}\r\n\r\nGET /v1/orders/7 HTTP/1.1\r\nhost: ${HOST}\r\n\r\nDELETE /v1/orders/7 HTTP/1.1\r\nhost: ${HOST}\r\nconnection: close\r\n\r\n`);
  assert.deepEqual([...r.matchAll(/HTTP\/1\.1 (\d+)/g)].map((m) => m[1]), ["200", "200", "403"]); assert.deepEqual(w.got.map((g) => g.method), ["GET", "GET"]);
});
withWorld("a key works only for its address, its sandbox and its time", {}, async (w) => {
  const b = w.pass("one", [HOST, "b.example.com"], [HOST, "b.example.com"]);
  assert.equal(status(await w.ask("GET", "/v1/orders")), 503, "nothing is lent yet, and nothing is passed on unread"); await w.lend();
  assert.equal(status(await w.ask("GET", "/v1/orders", { host: "b.example.com" }, "", { host: "b.example.com", pass: b })), 503); await assert.rejects(w.line("c.example.com"), /CONNECT 403/);
  assert.equal(status(await w.ask("GET", "/v1/orders")), 200); assert.match(await w.ask("GET", "/v1/orders", {}, "", { from: "127.0.0.2" }), / 403 [\s\S]*belongs to another sandbox/, "the same pass from another sandbox");
  assert.equal(status(await w.ask("GET", "/v1/orders", {}, "", { pass: w.pass("two") })), 503, "another sandbox has another loan");
  const stolen = JSON.parse(Buffer.from(w.pass("two").split(".")[0]!, "base64url").toString()); stolen.loan.id = "one"; assert.equal(readPass(EXIT, `${Buffer.from(JSON.stringify(stolen)).toString("base64url")}.${w.pass("two").split(".")[1]}`), null, "a pass cannot be changed");
  await w.end(); assert.equal(status(await w.ask("GET", "/v1/orders")), 503); assert.equal(w.got.length, 1);
});
withWorld("a name that leads inside, or an API that is not who it says, gets no key", { name: "other.example.com" }, async (w) => {
  const inside = "inside.example.com"; await w.lend([w.lent({ host: inside }), w.lent()]);
  assert.match(await w.ask("GET", "/v1/orders", { host: inside }, "", { host: inside, pass: w.pass("one", [inside, HOST]) }), / 502 [\s\S]*does not lead to the internet/); assert.deepEqual(w.opened, []);
  assert.match(await w.ask("GET", "/v1/orders"), / 502 [\s\S]*ERR_TLS_CERT_ALTNAME_INVALID/); assert.deepEqual(w.opened, ["93.184.216.34"], "it goes to the address that was checked"); assert.deepEqual(w.got, []);
});
const echo: Answer = (q, r) => {
  const key = q.headers.authorization!.slice(7), slow = (parts: (string | Buffer)[]) => { const [p, ...rest] = parts; if (p === undefined) return r.end(); r.write(p); setTimeout(() => slow(rest), 15); };
  switch (q.url!.split("/").pop()) {
    case "whole": return void r.end(`you sent ${key} to us`); case "split": return slow(["start ", key.slice(0, 5), key.slice(5, 20), key.slice(20), " end"]); case "signs": return slow([...`x${key}y`]);
    case "base64": return slow([Buffer.from(`user:${key}!`).toString("base64").slice(0, 21), Buffer.from(`user:${key}!`).toString("base64").slice(21)]); case "base64url": return void r.end(Buffer.from(key).toString("base64url"));
    case "hex": return void r.end(Buffer.from(key).toString("hex")); case "most": return void r.end(key.slice(3, -2)); case "header": return void r.writeHead(200, { "x-echo": `a ${key}` }).end("x"); case "cookie": return void r.writeHead(200, { "set-cookie": `k=${Buffer.from(key).toString("base64")}` }).end("x"); case "reason": return void r.writeHead(200, key).end("x");
    case "zip": return void r.writeHead(200, { "content-encoding": "gzip" }).end("x"); case "part": return void r.writeHead(206, { "content-range": "bytes 0-3/9" }).end(key.slice(0, 4)); case "trailer": r.writeHead(200, { trailer: "x-end" }); r.write("x"); r.addTrailers({ "x-end": key }); return void r.end();
    case "away": return void r.writeHead(302, { location: "https://evil.example.com/take" }).end(); case "events": r.writeHead(200, { "content-type": "text/event-stream" }); r.write("data: 1\n\n"); return void setTimeout(() => r.end("data: 2\n\n"), 400);
    default: r.end("ok");
  }
};
withWorld("an answer that holds the key is cut off", { answer: echo }, async (w) => {
  await w.lend(); const holds = (r: string) => spellings(KEY).some((s) => r.includes(s.toString("latin1")));
  for (const way of ["whole", "split", "signs", "base64", "base64url", "hex", "most"]) { const r = await w.ask("GET", `/v1/orders/${way}`); assert.ok(!holds(r), way); assert.ok(!r.includes(" end"), way); assert.ok(!/\r\n0\r\n\r\n$/.test(r), `${way} does not look complete`); }
  for (const way of ["header", "cookie", "reason", "zip", "part"]) assert.equal(status(await w.ask("GET", `/v1/orders/${way}`)), 502, way);
  assert.ok(!(await w.ask("GET", "/v1/orders/trailer")).includes(KEY)); assert.ok((await w.end()).receipt!.calls.filter((c) => /held the key/.test(c.answer)).length >= 10);
});
withWorld("a redirect goes back to the sandbox, which has no key for the other address", { answer: echo }, async (w) => {
  await w.lend(); const r = await w.ask("GET", "/v1/orders/away"); assert.equal(status(r), 302); assert.match(r, /location: https:\/\/evil\.example\.com\/take/i); assert.equal(w.got.length, 1); await assert.rejects(w.line("evil.example.com"), /CONNECT 403/);
});
withWorld("an answer that comes in pieces arrives in pieces", { answer: echo }, async (w) => {
  await w.lend(); const s = await w.line(), at: number[] = []; s.write(`GET /v1/orders/events HTTP/1.1\r\nhost: ${HOST}\r\nconnection: close\r\n\r\n`); s.on("data", (d) => { if (String(d).includes("data: ")) at.push(Date.now()); }); await new Promise((ok) => s.on("close", ok)); assert.ok(at.length === 2 && at[1]! - at[0]! > 250, String(at));
});
test("nothing is held back that cannot be the key, and random pieces never let it through", async () => {
  for (let round = 0; round < 300; round++) {
    const text = Buffer.from(`${"made-up-".repeat(round % 4)}${round % 2 ? KEY : KEY.slice(0, 9)}tail`), w = new Watch(spellings(KEY)); let out = "", failed = false; w.on("data", (d) => out += d).on("error", () => failed = true);
    for (let i = 0; i < text.length;) { const n = 1 + Math.floor(Math.random() * 9); w.write(text.subarray(i, i + n)); i += n; } w.end(); await new Promise((ok) => w.on("close", ok));
    if (round % 2) { assert.ok(failed); assert.ok(!spellings(KEY).some((s) => out.includes(s.toString("latin1")))); } else assert.equal(out, text.toString());
  }
});
withWorld("the approved number of requests is the limit, also after a restart", {}, async (w) => {
  const k = [w.lent({ most: 2 })]; await w.lend(k); assert.equal(status(await w.ask("GET", "/v1/orders")), 200); const { receipt } = await w.lend(k); assert.deepEqual(receipt!.used, { [HOST]: 1 });
  await w.restart(); assert.equal(status(await w.ask("GET", "/v1/orders")), 503, "after a restart nothing is lent"); await w.lend(k, { used: receipt!.used });
  assert.equal(status(await w.ask("GET", "/v1/orders")), 200); assert.match(await w.ask("GET", "/v1/orders"), / 429 [\s\S]*limit of 2 requests/); assert.equal(w.got.length, 2);
});
test("a loan ends by itself, a late order changes nothing, and only the engine lends", { timeout: 30_000 }, async () => {
  let clock = Date.now(); const w = await world({ now: () => clock });
  try {
    await w.lend(); assert.equal(status(await w.ask("GET", "/v1/orders")), 200); clock += 121_000; assert.equal(status(await w.ask("GET", "/v1/orders")), 503);
    const calls = (await w.lend()).receipt!.calls; assert.deepEqual(calls.map((c) => c.answer.slice(0, 7)), ["200"], "an engine that was away still gets the list"); assert.equal(status(await w.ask("GET", "/v1/orders")), 200);
    const at = clock; clock += 1000; assert.equal((await w.end()).status, 200); assert.equal((await w.lend(undefined, { at })).status, 409); assert.equal((await w.lend(undefined, { at: clock - 61_000, id: "x" })).status, 409); assert.equal(status(await w.ask("GET", "/v1/orders")), 503);
    const post = (body: Uint8Array) => fetch(`http://127.0.0.1:${w.desk}/loans`, { method: "POST", body: new Uint8Array(body) }).then((r) => r.status), order = { do: "lend", id: "one", at: clock + 5, ms: 1000, keys: [w.lent()], used: {}, after: { boot: "", n: 0 } } as Order;
    assert.equal(await post(sealed("another key", order)), 403); assert.equal(await post(Buffer.from(JSON.stringify(order))), 403); const changed = sealed(EXIT, order); changed[40]! ^= 1; assert.equal(await post(changed), 403); assert.ok(!sealed(EXIT, order).includes(KEY)); assert.equal(unsealed("", sealed("", order)), null);
  } finally { w.close(); }
});
withWorld("taking the key back stops a request that is under way", { answer: (_, r) => { r.write("begin"); } }, async (w) => {
  await w.lend(); const going = w.ask("GET", "/v1/orders"); while (!w.got.length) await new Promise((ok) => setTimeout(ok, 10)); await new Promise((ok) => setTimeout(ok, 50)); const { receipt } = await w.end(); assert.match(receipt!.calls[0]!.answer, /stopped/); assert.match(await going, /begin/);
});
withWorld("an address without a key passes unread, with its own certificate", {}, async (w) => {
  const p = w.pass("one", [HOST, "b.example.com"], ["b.example.com"]), s = plain(w.port, "127.0.0.1"); s.write(`CONNECT ${HOST}:443 HTTP/1.1\r\nproxy-authorization: Basic ${Buffer.from(`sandbox:${p}`).toString("base64")}\r\n\r\n`); await new Promise((ok) => s.once("data", ok));
  const t = tls({ socket: s, servername: HOST, ca: [authorityCertificate(OTHER)] }); await new Promise((ok, fail) => { t.once("secureConnect", ok); t.once("error", fail); }); t.destroy();
});

const has = (program: string, args: string[]) => new Promise<boolean>((ok) => execFile(program, args, (e) => ok(!e)));
const run = (program: string, args: string[], env: Record<string, string>) => new Promise<string>((ok, fail) => execFile(program, args, { env: { PATH: process.env.PATH!, HOME: tmpdir(), ...env }, timeout: 20_000 }, (e, out, err) => e ? fail(new Error(`${program}: ${err}`)) : ok(out)));
test("the certificates hold up before OpenSSL's strict check", { skip: !await has("openssl", ["version"]) }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "factory-certs-")), ca = path.join(dir, "ca.pem"), leaf = path.join(dir, "leaf.pem"); writeFileSync(ca, authorityCertificate(EXIT)); writeFileSync(leaf, certificates(EXIT)(HOST).cert);
  assert.match(await run("openssl", ["verify", "-x509_strict", "-purpose", "sslserver", "-verify_hostname", HOST, "-CAfile", ca, leaf], {}), /OK/); await assert.rejects(run("openssl", ["verify", "-verify_hostname", "b.example.com", "-CAfile", ca, leaf], {}));
  writeFileSync(ca, authorityCertificate(EXIT)); assert.match(await run("openssl", ["verify", "-x509_strict", "-CAfile", ca, leaf], {}), /OK/, "the same authority after a restart"); assert.notEqual(authorityCertificate(EXIT), authorityCertificate(OTHER));
});
test("curl, Python and Node find the key's address through the settings of a sandbox", { timeout: 90_000 }, async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "factory-clients-")), ca = path.join(dir, "ca.pem"), all = path.join(dir, "all.pem"), w = await world(); writeFileSync(ca, authorityCertificate(EXIT)); writeFileSync(all, trusted(EXIT));
  try {
    await w.lend(); const way = `http://sandbox:${w.pass()}@127.0.0.1:${w.port}`, env = { HTTPS_PROXY: way, https_proxy: way, NODE_USE_ENV_PROXY: "1", NODE_EXTRA_CA_CERTS: ca, SSL_CERT_FILE: all, REQUESTS_CA_BUNDLE: all, CURL_CA_BUNDLE: all, PIP_CERT: all, EXAMPLE_API_KEY: HOLDER }, url = `https://${HOST}/v1/orders`;
    const programs: [string, string[], string[]][] = [
      ["curl", ["--version"], ["-sS", "-H", `authorization: Bearer ${HOLDER}`, url]],
      ["python3", ["-c", ""], ["-c", `import os,urllib.request as u;print(u.urlopen(u.Request("${url}",headers={"Authorization":"Bearer "+os.environ["EXAMPLE_API_KEY"]})).read().decode())`]],
      ["python3", ["-c", "import requests"], ["-c", `import os,requests;print(requests.get("${url}",headers={"Authorization":"Bearer "+os.environ["EXAMPLE_API_KEY"]}).text)`]],
      ["ruby", ["-e", ""], ["-e", `require "net/http";puts Net::HTTP.get(URI("${url}"))`]],
      [process.execPath, ["-v"], ["-e", `fetch("${url}",{headers:{authorization:"Bearer "+process.env.EXAMPLE_API_KEY}}).then(r=>r.text()).then(console.log)`]],
      [process.execPath, ["-v"], ["-e", `require("https").get("${url}",r=>r.pipe(process.stdout))`]],
    ];
    for (const [program, probe, args] of programs) { if (!await has(program, probe)) { t.diagnostic(`${program} ${probe.join(" ")} is not here, so it was not tried`); continue; } const before = w.got.length; assert.match(await run(program, args, { ...env, http_proxy: way }), /hello/, program); assert.equal(w.got.length, before + 1); assert.equal(w.got.at(-1)!.headers.authorization, `Bearer ${KEY}`, program); }
  } finally { w.close(); }
});
