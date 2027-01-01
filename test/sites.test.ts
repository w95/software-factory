import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, request, type IncomingHttpHeaders, type Server } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseAllDocuments } from "yaml";
import { sitesFile } from "../src/cluster.ts";
import { loadDefinition } from "../src/engine/definition.ts";
import { caddyfile, publicNames } from "../src/public.ts";
import { fromNeighbour, marked, sitesFrom, siteProxy, unmarked } from "../src/sites/proxy.ts";
import { insideOf, openAt, SITE_NAME, sitesOf } from "../src/sites/rule.ts";

const root = path.resolve(import.meta.dirname, ".."), INSIDE = "http://shop.shop-live.svc.cluster.local:8080";
const listen = async (s: Server) => { await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok)); return (s.address() as { port: number }).port; };

test("a product file gives a name and never a domain, and a mistake in it is found", () => {
  const load = (live: string) => {
    const dir = mkdtempSync(path.join(tmpdir(), "factory-definition-")); execFileSync("cp", ["-r", `${root}/linkding/.`, dir]); const f = path.join(dir, "products/linkding.yaml"), t = readFileSync(f, "utf8");
    writeFileSync(f, t.replace(/^      url: .*\n      public_name: .*\n/m, () => live.split("\n").map((l) => `      ${l}\n`).join(""))); return loadDefinition(dir).definition;
  };
  const d = load(`url: ${INSIDE}\npublic_name: shop`); assert.deepEqual(sitesOf(d), [{ name: "shop", address: "shop.shop-live.svc.cluster.local:8080", namespace: "shop-live", port: 8080 }]);
  assert.deepEqual(sitesOf(load(`url: ${INSIDE}`)), []);
  for (const bad of ["Shop", "a.b", "-a", "a-", "x".repeat(19), "5"]) assert.throws(() => load(`url: ${INSIDE}\npublic_name: ${bad}`), /one short name/, bad);
  assert.throws(() => load(`url: ${INSIDE}\npublic_name: shop\npublic_url: https://shop.example.com`), /not both/);
  for (const url of ["https://shop.example.com", "http://localhost:80", "http://openbao.factory.svc:8200", "http://x.factory-sandboxes.svc:80", "http://kubernetes.default.svc:443", "http://x.kube-system.svc:80"]) assert.throws(() => load(`url: ${url}\npublic_name: shop`), /inside the cluster/, url);
  assert.equal(insideOf("http://a.b.svc")!.address, "a.b.svc:80");
  // A preview's name has at least 20 characters, so it is never one of these.
  assert.ok(SITE_NAME.test("x".repeat(18))); assert.ok(!SITE_NAME.test(crypto.randomUUID()));
});

test("the page links the name only where the domain is known, and a whole address as it stands", () => {
  assert.equal(openAt({ public_name: "shop" }, "https://*.example.org"), "https://shop.example.org"); assert.equal(openAt({ public_name: "shop" }, ""), undefined);
  assert.equal(openAt({ public_url: "https://shop.example.com" }, "https://*.example.org"), "https://shop.example.com"); assert.equal(openAt({}, "https://*.example.org"), undefined);
});

test("the cluster gets a way to exactly these products, and none without a name", () => {
  const sites = [{ name: "shop", address: "shop.shop-live.svc:8080", namespace: "shop-live", port: 8080 }], text = sitesFile(readFileSync(`${root}/infra/kubernetes/public-sites.yaml`, "utf8"), sites, "factory/engine:1", "https://*.example.org");
  const all = parseAllDocuments(text).map((x) => { assert.deepEqual(x.errors, []); return x.toJS(); }), of = (kind: string, name: string) => all.find((x) => x.kind === kind && x.metadata.name === name);
  const c = of("Deployment", "sites").spec.template.spec.containers[0]; assert.equal(c.image, "factory/engine:1");
  const env = Object.fromEntries(c.env.map((e: { name: string; value: string }) => [e.name, e.value])); assert.equal(env.FACTORY_LIVE_URL, "https://*.example.org"); assert.deepEqual(sitesFrom(env.FACTORY_SITES), [{ name: "shop", address: "shop.shop-live.svc:8080" }]);
  const out = of("NetworkPolicy", "sites").spec.egress; assert.equal(out.length, 2); assert.deepEqual(out[1], { to: [{ namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": "shop-live" } } }], ports: [{ port: 8080 }] });
  for (const bad of ["[]", "{}", '[{"name":"SHOP","address":"a:1"}]', '[{"name":"shop","address":"a/b:1"}]']) assert.throws(() => sitesFrom(bad), /not a list/);
  const p = publicNames({ FACTORY_PAGE_DOMAIN: "factory.example.com", FACTORY_ACCESS_TEAM: "t", FACTORY_ACCESS_AUDIENCE: "a".repeat(64), FACTORY_PREVIEW_AUDIENCE: "b".repeat(64), FACTORY_PREVIEW_DOMAIN: "example.org" })!;
  const on = caddyfile(p, ["10.0.0.0/8"], ["shop"]); assert.match(on, /\nshop\.example\.org \{\n\ttls \/certificates\/tls\.crt [^\n]+\n\timport marked\n\thandle \{\n\t\timport asked sites:4500 \/check\/preview\n/); assert.match(on, /\n\*\.example\.org \{\n[^}]*import asked previews:4500 \/check\/preview\n/);
  assert.doesNotMatch(caddyfile(p, ["10.0.0.0/8"]), /sites/);
});

test("linkding lets in the engine and this way in, and nobody else", () => {
  const all = parseAllDocuments(readFileSync(`${root}/linkding/deploy/linkding.yaml`, "utf8")).map((x) => x.toJS()), rule = all.find((x) => x.kind === "NetworkPolicy").spec.ingress;
  assert.deepEqual(rule, [{ from: [{ namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": "factory" } }, podSelector: { matchExpressions: [{ key: "app", operator: "In", values: ["engine", "sites"] }] } }], ports: [{ port: 9090 }] }]);
  // The command for the server that is there already has to say the same.
  const patch = readFileSync(`${root}/linkding/deploy/README.md`, "utf8").match(/patch networkpolicy linkding --type=json -p '(.+)'/)![1]!; assert.deepEqual(JSON.parse(patch), [{ op: "replace", path: "/spec/ingress", value: rule }]);
});

test("the product gets only cookies that no neighbour can set", () => {
  assert.equal(unmarked({ cookie: "__Host-s=1; s=evil; __Secure-s=2; __host-s=3; __Host-t=a=b" }).cookie, "s=1; t=a=b"); assert.ok(!("cookie" in unmarked({ cookie: "s=evil" })));
  assert.deepEqual(marked({ "set-cookie": ["s=1; HttpOnly; Path=/app; SameSite=Lax", "t=; Max-Age=0; secure", "=x", "odd"], a: "b" }), { a: "b", "set-cookie": ["__Host-s=1; HttpOnly; SameSite=Lax; Path=/; Secure", "__Host-t=; Max-Age=0; Path=/; Secure"] });
});

test("a neighbouring page is refused, a link and the product's own page are not", () => {
  const is = (method: string, h: IncomingHttpHeaders) => fromNeighbour({ method, headers: { host: "shop.example.org", ...h } }, "example.org"), link = { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" };
  for (const origin of ["https://x.example.org", "https://example.org", "https://a.shop.example.org"]) assert.equal(is("POST", { origin }), true, origin);
  for (const origin of ["https://shop.example.org", "https://notexample.org", "null"]) assert.equal(is("POST", { origin }), false, origin);
  assert.equal(is("GET", { "sec-fetch-site": "same-site", ...link }), false); assert.equal(is("POST", { "sec-fetch-site": "same-site", ...link }), true); assert.equal(is("GET", { "sec-fetch-site": "same-site", ...link, "sec-fetch-dest": "iframe" }), true);
  assert.equal(is("GET", { "sec-fetch-site": "same-site", "sec-fetch-mode": "no-cors" }), true); assert.equal(is("GET", { "sec-fetch-site": "same-origin" }), false); assert.equal(is("GET", {}), false);
});

test("only the name leads to the product, and a refused request never arrives there", async () => {
  const seen: IncomingHttpHeaders[] = [], product = createServer((q, r) => { seen.push(q.headers); r.writeHead(302, { location: `http://${q.headers.host}/in`, "set-cookie": ["s=1; HttpOnly; Path=/", "w=1; Domain=example.org"] }).end(); });
  product.on("upgrade", (q, s) => { seen.push(q.headers); s.write("HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\n\r\n"); s.on("error", () => {}); s.on("data", (d: Buffer) => s.write(`echo ${d}`)); });
  const inside = await listen(product), front = siteProxy({ domain: "example.org", https: true, sites: [{ name: "shop", address: `127.0.0.1:${inside}` }] }), port = await listen(front);
  const ask = (host: string, headers: Record<string, string> = {}, method = "GET") => new Promise<{ status: number; headers: IncomingHttpHeaders }>((ok, no) => { request({ port, host: "127.0.0.1", method, headers: { host, ...headers } }, (r) => { r.resume(); ok({ status: r.statusCode!, headers: r.headers }); }).on("error", no).end(); });
  const socket = (origin: string) => new Promise<string>((ok) => { const s = connect(port, "127.0.0.1"); let t = ""; s.on("error", () => {}); s.on("data", (d) => { t += d; if (t.includes("101") && !t.includes("echo")) s.write("hi"); if (t.includes("echo hi")) s.destroy(); }); s.on("close", () => ok(t)); s.write(`GET /w HTTP/1.1\r\nhost: shop.example.org\r\norigin: ${origin}\r\nupgrade: websocket\r\nconnection: Upgrade\r\n\r\n`); });
  try {
    const r = await ask("shop.example.org", { cookie: "__Host-s=1; s=evil; CF_Authorization=p; __Host-CF_Authorization=q", "cf-access-jwt-assertion": "p", origin: "https://shop.example.org" }, "POST");
    assert.equal(r.status, 302); assert.equal(r.headers.location, "https://shop.example.org/in"); assert.deepEqual(r.headers["set-cookie"], ["__Host-s=1; HttpOnly; Path=/; Secure"]);
    assert.equal(seen[0]!.cookie, "s=1"); assert.equal(seen[0]!.host, "shop.example.org"); assert.equal(seen[0]!["x-forwarded-proto"], "https"); assert.doesNotMatch(JSON.stringify(seen[0]), /cf-|evil/i);
    for (const host of ["other.example.org", "example.org", "x.shop.example.org", "shop.example.com", "shop", "constructor"]) assert.equal((await ask(host)).status, 404, host);
    assert.equal((await ask("shop.example.org", { origin: "https://x.example.org" }, "POST")).status, 403); assert.equal(seen.length, 1);
    assert.match(await socket("https://x.example.org"), /^HTTP\/1\.1 403/); assert.equal(seen.length, 1); assert.match(await socket("https://shop.example.org"), /echo hi/);
    product.closeAllConnections(); product.close(); assert.equal((await ask("shop.example.org")).status, 502);
  } finally { for (const s of [front, product]) { s.closeAllConnections(); s.close(); } }
});
