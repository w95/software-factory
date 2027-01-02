// The login in front of the public names, with the real Caddy of infra/kubernetes/public.yaml and the real check of src/access.ts. What is behind
// them is pretend, and this machine plays Cloudflare: it makes the certificates, the signing keys and the passes. Needs Docker.
import "../tidy.ts";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:https";
import { createServer, request as plain } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { generateKeyPairSync, sign } from "node:crypto";
import { gate, Keys, type Access } from "../../src/access.ts";
import { connect } from "node:tls";
import { caddyfile } from "../../src/public.ts";
import { previewProxy, tellProxy } from "../../src/previews/proxy.ts";

const id = `public-test-${process.pid}`, dir = mkdtempSync(path.join(tmpdir(), "factory-public-")), PAGE = "factory.example.com", GATEWAY = "gateway.example.com", VAULT = "vault.example.com", PREVIEW = "example.org";
const docker = (...a: string[]) => execFileSync("docker", a, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const manifest = readFileSync(path.join(import.meta.dirname, "../../infra/kubernetes/public.yaml"), "utf8"), image = (name: string) => manifest.match(new RegExp(`image: (\\S*${name}@\\S+)`))![1]!;
let https = 0, http = 0;
type Got = { status: number; headers: Record<string, any>; text: string };
const ask = (host: string, at: string, o: { method?: string; headers?: Record<string, string>; body?: string; visitor?: string; plain?: boolean } = {}) => new Promise<Got>((ok, no) => {
  const q = (o.plain ? plain : request)({ host: "127.0.0.1", port: o.plain ? http : https, ...(o.plain ? {} : { servername: host, rejectUnauthorized: false }), path: at, method: o.method ?? "GET", headers: { host, "cf-connecting-ip": o.visitor ?? "198.51.100.1", ...(o.body ? { "content-type": "application/json", "content-length": String(Buffer.byteLength(o.body)) } : {}), ...o.headers } }, async (r) => { let text = ""; for await (const c of r) text += c; ok({ status: r.statusCode!, headers: r.headers, text }); });
  q.on("error", no); q.end(o.body);
});
const access: Access = { team: "example-team", audience: "a".repeat(64), previews: "c".repeat(64) }, ours = generateKeyPairSync("rsa", { modulusLength: 2048 }), other = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pass = (says: object = {}, key = ours.privateKey) => { const b = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url"), at = Math.floor(Date.now() / 1000), text = `${b({ alg: "RS256", kid: "k1" })}.${b({ iss: "https://example-team.cloudflareaccess.com", aud: [access.audience], type: "app", iat: at, nbf: at, exp: at + 600, ...says })}`; return `${text}.${sign("RSA-SHA256", Buffer.from(text), key).toString("base64url")}`; };
const asker = gate(access, new Keys(access, (async () => new Response(JSON.stringify({ keys: [{ ...ours.publicKey.export({ format: "jwk" }), kid: "k1" }] }))) as typeof fetch));

const NAME = "01234567-89ab-4cde-8f01-23456789abcd", previews = previewProxy({ domain: PREVIEW, https: true, key: "k" });
const product = createServer((q, r) => { r.setHeader("set-cookie", ["s=1; HttpOnly", `t=1; Domain=${PREVIEW}`]); r.setHeader("strict-transport-security", "max-age=0"); r.end(JSON.stringify({ behind: "preview", url: q.url, headers: q.headers })); });
product.on("upgrade", (q, s) => { s.on("error", () => {}); s.on("end", () => s.end()); s.write(`HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-accept: x\r\n\r\n${/cf_|cf-/i.test(JSON.stringify(q.headers)) ? "sees the pass" : "clean"} `); s.on("data", (d: Buffer) => s.write(`echo ${d}`)); });

before(async () => {
  mkdirSync(path.join(dir, "proxy")); await new Promise<void>((ok) => asker.listen(0, ok));
  const p = { page: PAGE, gateway: GATEWAY, vault: VAULT, access, preview: PREVIEW };
  writeFileSync(path.join(dir, "proxy/Caddyfile"), caddyfile(p, ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"]).replace(/issuer acme \{[\s\S]*?\n\t\t\}/, "issuer internal").replaceAll("gate:9091", `host.docker.internal:${(asker.address() as any).port}`));
  // The real proxy for previews, with a pretend product behind it, on this machine.
  const port = async (s: import("node:http").Server) => { await new Promise<void>((ok) => s.listen(0, ok)); return (s.address() as any).port as number; };
  const inside = await port(product), front = await port(previews.front); await tellProxy(`http://127.0.0.1:${await port(previews.back)}`, "k")([{ name: NAME, address: `127.0.0.1:${inside}`, ready: "/", until: Date.now() + 3_600_000 }]);
  const file = path.join(dir, "proxy/Caddyfile"); writeFileSync(file, readFileSync(file, "utf8").replaceAll("previews:4500", `host.docker.internal:${front}`));
  mkdirSync(path.join(dir, "certificates")); execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=previews", "-addext", `subjectAltName=DNS:*.${PREVIEW}`, "-keyout", path.join(dir, "certificates/tls.key"), "-out", path.join(dir, "certificates/tls.crt")], { stdio: "ignore" }); execFileSync("chmod", ["-R", "a+rX", dir]);
  docker("network", "create", id);
  const echo = 'require("http").createServer((q,r)=>{r.setHeader("content-type","application/json");r.end(JSON.stringify({behind:process.env.ME,url:q.url,method:q.method,headers:q.headers}))}).listen(process.env.PORT)';
  for (const [name, port] of [["web", "80"], ["gateway", "4000"], ["openbao", "8200"]]) docker("run", "-d", "--name", `${id}-${name}`, "--network", id, "--network-alias", name!, "-e", `PORT=${port}`, "-e", `ME=${name}`, "node:22-bookworm", "node", "-e", echo);
  const tight = ["--network", id, "--user", "1000:1000", "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges"];
  // Docker chooses these two ports from those that the system also gives to its own connections, so one can be taken. Then the next ones are tried.
  const start = () => docker("run", "-d", "--name", `${id}-proxy`, "--add-host", "host.docker.internal:host-gateway", ...tight, "--cap-add", "NET_BIND_SERVICE", "--tmpfs", "/data:uid=1000", "--tmpfs", "/tmp:uid=1000", "-e", "XDG_DATA_HOME=/data", "-e", "XDG_CONFIG_HOME=/tmp", "-p", "127.0.0.1::8080", "-p", "127.0.0.1::8443", "-v", `${dir}/proxy:/config:ro`, "-v", `${dir}/certificates:/certificates:ro`, image("caddy"), "caddy", "run", "--config", "/config/Caddyfile", "--adapter", "caddyfile");
  for (let n = 1; ; n++) try { start(); break; } catch (e) { if (n === 10 || !/address already in use|port is already allocated/.test(String((e as any).stderr))) throw e; docker("rm", "-fv", `${id}-proxy`); }
  const published = (n: number) => Number(docker("port", `${id}-proxy`, String(n)).split("\n")[0]!.split(":").pop());
  https = published(8443); http = published(8080);
  for (let n = 0; ; n++) { const r = await ask(PAGE, "/").catch(() => null); if (r?.status === 403) break; if (n > 60) throw new Error(`not ready\n${execFileSync("sh", ["-c", `docker logs ${id}-proxy 2>&1 | tail -15`], { encoding: "utf8" })}`); await new Promise((r) => setTimeout(r, 500)); }
}, { timeout: 180_000 });
after(() => { asker.close(); for (const s of [product, previews.front, previews.back]) { s.closeAllConnections(); s.close(); } for (const n of ["web", "gateway", "openbao", "proxy"]) try { docker("rm", "-fv", `${id}-${n}`); } catch { /* it never started */ } try { docker("network", "rm", id); } catch { /* the same */ } rmSync(dir, { recursive: true, force: true }); });

test("without a good pass nothing answers, on any path or with any trick", async () => {
  const paths = ["/", "/healthz", "/style.css", "/runs/run-1", "/invented", "/v1/models", "/v1/messages", "/v1/sys/health", "/v1/sys/seal-status", "/v1/auth/userpass/login/admin", "/key/generate", "/ui/", "/health/readiness", "/?key=x", "/check", "/ready", "//healthz", "/a/%2e%2e/healthz", "/.well-known/acme-challenge/x", "/cdn-cgi/access/certs"];
  const tricks: Record<string, string>[] = [{}, { authorization: "Bearer sk-x" }, { "cf-access-authenticated-user-email": "x@example.com" }, { "x-forwarded-uri": "/ready", "x-forwarded-host": "other.example.com", "x-forwarded-method": "GET" }, { cookie: `CF_Authorization=${pass()}` }, ...[pass({}, other.privateKey), pass({ aud: ["b".repeat(64)] }), pass({ exp: 1 }), pass({ iss: "https://evil.cloudflareaccess.com" }), "a.b.c", ""].map((p) => ({ "cf-access-jwt-assertion": p }))];
  for (const host of [PAGE, GATEWAY, VAULT]) for (const at of paths) for (const headers of tricks) for (const method of ["GET", "POST", "OPTIONS"]) { const r = await ask(host, at, { headers, method }); assert.equal(r.status, 403, `${method} ${host}${at} ${JSON.stringify(headers).slice(0, 90)}`); assert.doesNotMatch(r.text, /"behind"/); }
});
test("with a good pass all three answer, and only the page sees the pass, because it checks it again", async () => {
  for (const [host, behind] of [[PAGE, "web"], [GATEWAY, "gateway"], [VAULT, "openbao"]] as const) {
    const p = pass(), r = await ask(host, "/runs?x=1", { headers: { "cf-access-jwt-assertion": p, "cf-access-authenticated-user-email": "x@example.com", cookie: `a=1; CF_Authorization=${p}; b=2`, authorization: "Bearer own", origin: `https://${host}` }, visitor: "198.51.100.2" }), seen = JSON.parse(r.text);
    assert.equal(seen.behind, behind); assert.equal(seen.url, "/runs?x=1"); assert.equal(seen.headers.host, host); assert.equal(seen.headers.origin, `https://${host}`); assert.equal(seen.headers["x-forwarded-proto"], "https"); assert.equal(seen.headers["x-forwarded-for"], "198.51.100.2"); assert.equal(seen.headers.authorization, "Bearer own");
    assert.equal(seen.headers["cf-access-jwt-assertion"], host === PAGE ? p : undefined); assert.doesNotMatch(r.text, /CF_Authorization|cf-access-auth/i); assert.match(seen.headers.cookie, /a=1.*b=2/); assert.equal(r.headers["cloudflare-cdn-cache-control"], "no-store");
  }
});
test("the settings of the gateway's page are not found without a pass, and there with one", async () => {
  const at = "/litellm/.well-known/litellm-ui-config", get = (host: string, headers: Record<string, string> = {}, path = at, method = "GET") => ask(host, path, { headers, method });
  for (const headers of [{}, { cookie: `CF_Authorization=${pass({}, other.privateKey)}` }, { cookie: `CF_Authorization=${pass({ exp: 1 })}` }, { cookie: `CF_Authorization=${pass({ aud: ["b".repeat(64)] })}` }, { "cf-access-jwt-assertion": "a.b.c" }] as Record<string, string>[]) for (const method of ["GET", "POST"]) { const r = await get(GATEWAY, headers, at, method); assert.equal(r.status, 404); assert.doesNotMatch(r.text, /"behind"/); }
  const seen = await get(GATEWAY, { cookie: `a=1; CF_Authorization=${pass()}` }); assert.equal(JSON.parse(seen.text).behind, "gateway"); assert.doesNotMatch(seen.text, /CF_Authorization/);
  const good = { cookie: `CF_Authorization=${pass()}` }; assert.equal((await get(PAGE, good)).status, 403, "only on the gateway");
  for (const near of [`${at}/x`, `${at}/../../../v1/models`, `${at}/%2e%2e/%2e%2e/%2e%2e/v1/models`, "/litellm/v1/models", "/v1/models"]) for (const headers of [{}, good]) assert.doesNotMatch((await get(GATEWAY, headers, near)).text, /"behind"/, near);
});
test("the vault cannot be closed, opened, set up or given a new root key under its public name, even with a good pass", async () => {
  const go = (at: string, method = "POST") => ask(VAULT, at, { method, headers: { "cf-access-jwt-assertion": pass(), "x-vault-token": "own" } });
  const never = ["sys/seal", "sys/unseal", "sys/init", "sys/step-down", "sys/generate-root", "sys/generate-root/attempt", "sys/generate-root/update", "sys/generate-root-token/attempt", "sys/rekey/init", "sys/rekey/update", "sys/rekey/recovery-key-backup", "sys/rotate/root/init", "sys/rotate/recovery/update", "sys/raw/core/x", "sys/namespaces/a/b/seal", "sys/namespaces/a/unseal", "team/sys/seal", "a/b/sys/init"].map((x) => `/v1/${x}`);
  for (const at of [...never, "/v1/sys/seal/", "/v1//sys//seal", "//v1/sys/seal", "/v1/sys/%73eal", "/v1/sys%2Fseal", "/%761/sys/seal", "/v1/x/../sys/seal", "/v1/x/%2e%2e/sys/seal", "/v1/./sys/seal", "/V1/SYS/SEAL", "/v1/sys/seal?x=1"]) for (const method of ["GET", "POST", "PUT"]) { const r = await go(at, method); assert.equal(r.status, 403, `${method} ${at}`); assert.doesNotMatch(r.text, /"behind"/); }
  for (const at of ["/v1/sys/seal-status", "/v1/sys/health", "/v1/sys/internal/ui/mounts", "/v1/sys/rotate", "/v1/kv/data/factory/SEAL", "/v1/auth/userpass/login/admin", "/ui/vault/init"]) { const r = await go(at); assert.equal(JSON.parse(r.text).behind, "openbao", at); assert.equal(JSON.parse(r.text).headers["x-vault-token"], "own"); }
});
test("a preview opens only with a pass of its own kind, under its own name, and shows nothing of the factory", async () => {
  const mine = pass({ aud: [access.previews] }), host = `${NAME}.${PREVIEW}`, go = (h: string, p: string, at = "/bookmarks?x=1", more: Record<string, string> = {}) => ask(h, at, { headers: { ...(p ? { "cf-access-jwt-assertion": p } : {}), ...more } });
  for (const [p, n] of ["", pass(), pass({ aud: [access.previews] }, other.privateKey), pass({ aud: [access.previews], exp: 1 })].map((p, n) => [p, n] as const)) for (const h of [host, `x.${PREVIEW}`]) { const r = await go(h, p); assert.equal(r.status, 403, `${h} pass ${n}`); assert.doesNotMatch(r.text, /"behind"|closed/); }
  const r = await go(host, mine, undefined, { cookie: `s=1; CF_Authorization=${mine}; factory_ab=x`, "cf-access-authenticated-user-email": "x@example.com", origin: `https://${host}` }), seen = JSON.parse(r.text);
  assert.equal(seen.behind, "preview"); assert.equal(seen.url, "/bookmarks?x=1"); assert.equal(seen.headers.host, host); assert.equal(seen.headers.origin, `https://${host}`); assert.equal(seen.headers["x-forwarded-proto"], "https"); assert.match(seen.headers.cookie, /^s=1;?$/); assert.doesNotMatch(r.text, /cf-|CF_|factory_|198\.51/);
  assert.deepEqual(r.headers["set-cookie"], ["s=1; HttpOnly"]); assert.equal(r.headers["cache-control"], "no-store"); assert.match(String(r.headers["x-robots-tag"]), /noindex/); assert.equal(r.headers["strict-transport-security"], "max-age=31536000");
  for (const h of [`${"f".repeat(32)}.${PREVIEW}`, `x.${PREVIEW}`]) { const no = await go(h, mine); assert.equal(no.status, 404); assert.match(no.text, /This preview is closed/); }
  for (const h of [PAGE, GATEWAY, VAULT]) assert.equal((await go(h, mine)).status, 403, "a pass for previews opens nothing else");
  assert.doesNotMatch((await go(PAGE, pass())).text, /"behind":"preview"/);
  for (const h of [PAGE, GATEWAY, VAULT]) for (const method of ["GET", "POST"]) { const no = await ask(h, "/runs", { method, headers: { "cf-access-jwt-assertion": pass(), origin: `https://${host}` } }); assert.equal(no.status, 403); assert.match(no.text, /another page/); }
  const shows = (h: string) => new Promise<string>((ok, no) => { const s = connect({ host: "127.0.0.1", port: https, servername: h, rejectUnauthorized: false }, () => { ok(String(s.getPeerCertificate().subject?.CN ?? "")); s.destroy(); }); s.on("error", no); });
  assert.equal(await shows(host), "previews"); for (const h of [PAGE, GATEWAY, VAULT]) assert.notEqual(await shows(h), "previews", "each name of the factory keeps its own certificate");
  const socket = (p: string) => new Promise<string>((ok) => { let said = ""; const s = connect({ host: "127.0.0.1", port: https, servername: host, rejectUnauthorized: false, ALPNProtocols: ["http/1.1"] }, () => s.write(`GET /socket HTTP/1.1\r\nhost: ${host}\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-version: 13\r\nsec-websocket-key: dGhlIHNhbXBsZSBub25jZQ==\r\n${p ? `cf-access-jwt-assertion: ${p}\r\ncookie: CF_Authorization=${p}\r\n` : ""}\r\n`)); s.on("data", (d) => { const first = !said.includes("clean"); said += d; if (first && said.includes("clean")) s.write("hi"); if (/echo hi|403/.test(said)) s.destroy(); }); s.on("error", () => {}); s.on("close", () => ok(said)); setTimeout(() => s.destroy(), 5000).unref(); });
  assert.match(await socket(mine), /101 Switching[\s\S]*clean[\s\S]*echo hi/); assert.match(await socket(""), /^HTTP\/1\.1 403/);
});
test("without https there is only the way to https", async () => {
  const r = await ask(PAGE, "/healthz", { plain: true }); assert.equal(r.status, 308); assert.equal(r.headers.location, `https://${PAGE}/healthz`);
});
