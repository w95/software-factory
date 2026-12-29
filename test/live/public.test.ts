// The login in front of the public names, with the real Caddy and Authelia of infra/kubernetes/public.yaml. What is behind them is pretend.
// Needs Docker. Certificates are made here, and this machine plays Cloudflare.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:https";
import { request as plain } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { caddyfile, loginFiles } from "../../src/public.ts";

const id = `public-test-${process.pid}`, dir = mkdtempSync(path.join(tmpdir(), "factory-public-")), PASSWORD = "a-long-invented-password", PAGE = "factory.example.com", GATEWAY = "gateway.example.com";
const docker = (...a: string[]) => execFileSync("docker", a, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const manifest = readFileSync(path.join(import.meta.dirname, "../../infra/kubernetes/public.yaml"), "utf8"), image = (name: string) => manifest.match(new RegExp(`image: (\\S*${name}@\\S+)`))![1]!;
let https = 0, http = 0;
type Got = { status: number; headers: Record<string, any>; text: string };
const ask = (host: string, at: string, o: { method?: string; headers?: Record<string, string>; body?: string; visitor?: string; plain?: boolean } = {}) => new Promise<Got>((ok, no) => {
  const q = (o.plain ? plain : request)({ host: "127.0.0.1", port: o.plain ? http : https, ...(o.plain ? {} : { servername: host, rejectUnauthorized: false }), path: at, method: o.method ?? "GET", headers: { host, "cf-connecting-ip": o.visitor ?? "198.51.100.1", ...(o.body ? { "content-type": "application/json", "content-length": String(Buffer.byteLength(o.body)) } : {}), ...o.headers } }, async (r) => { let text = ""; for await (const c of r) text += c; ok({ status: r.statusCode!, headers: r.headers, text }); });
  q.on("error", no); q.end(o.body);
});
const enter = (host: string, password: string, visitor: string, more: Record<string, string> = {}) => ask(host, "/authelia/api/firstfactor", { method: "POST", visitor, headers: { origin: `https://${host}`, ...more }, body: JSON.stringify({ username: "admin", password, keepMeLoggedIn: false }) });

before(async () => {
  for (const d of ["login", "proxy"]) mkdirSync(path.join(dir, d));
  const p = { page: PAGE, gateway: GATEWAY };
  for (const [name, text] of Object.entries(loginFiles(p, PASSWORD, "store"))) writeFileSync(path.join(dir, "login", name), text);
  writeFileSync(path.join(dir, "proxy/Caddyfile"), caddyfile(p, ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"]).replace(/tls \{[\s\S]*?\n\t\}/, "tls internal"));
  docker("network", "create", id);
  const echo = 'require("http").createServer((q,r)=>{r.setHeader("content-type","application/json");r.end(JSON.stringify({behind:process.env.ME,url:q.url,method:q.method,headers:q.headers}))}).listen(process.env.PORT)';
  for (const [name, port] of [["web", "80"], ["gateway", "4000"]]) docker("run", "-d", "--name", `${id}-${name}`, "--network", id, "--network-alias", name!, "-e", `PORT=${port}`, "-e", `ME=${name}`, "node:22-bookworm", "node", "-e", echo);
  const tight = ["--network", id, "--user", "1000:1000", "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges"];
  docker("run", "-d", "--name", `${id}-login`, "--network-alias", "login", ...tight, "--tmpfs", "/data:uid=1000", "-v", `${dir}/login:/config:ro`, "--entrypoint", "/app/authelia", image("authelia"), "--config", "/config/configuration.yml");
  docker("run", "-d", "--name", `${id}-proxy`, ...tight, "--cap-add", "NET_BIND_SERVICE", "--tmpfs", "/data:uid=1000", "--tmpfs", "/tmp:uid=1000", "-e", "XDG_DATA_HOME=/data", "-e", "XDG_CONFIG_HOME=/tmp", "-p", "127.0.0.1::8080", "-p", "127.0.0.1::8443", "-v", `${dir}/proxy:/config:ro`, image("caddy"), "caddy", "run", "--config", "/config/Caddyfile", "--adapter", "caddyfile");
  const port = (n: number) => Number(docker("port", `${id}-proxy`, String(n)).split("\n")[0]!.split(":").pop());
  https = port(8443); http = port(8080);
  for (let n = 0; ; n++) { const r = await ask(PAGE, "/authelia/api/health").catch(() => null); if (r?.status === 200) break; if (n > 60) throw new Error(`not ready\n${["login", "proxy"].map((x) => execFileSync("sh", ["-c", `docker logs ${id}-${x} 2>&1 | tail -15`], { encoding: "utf8" })).join("\n")}`); await new Promise((r) => setTimeout(r, 500)); }
}, { timeout: 180_000 });
after(() => { for (const n of ["web", "gateway", "login", "proxy"]) try { docker("rm", "-fv", `${id}-${n}`); } catch { /* it never started */ } try { docker("network", "rm", id); } catch { /* the same */ } rmSync(dir, { recursive: true, force: true }); });

test("without a session nothing behind the login answers, on any path or with any trick", async () => {
  const paths = ["/", "/healthz", "/style.css", "/static/x.js", "/runs/run-1", "/invented", "/v1/models", "/v1/messages", "/key/generate", "/ui/", "/health/readiness", "/?key=x", "/authelia/../healthz", "/authelia/%2e%2e/healthz", "/Authelia/x", "//healthz", "/authelia%2f..%2fhealthz", "/.well-known/acme-challenge/x", "/api/authz/forward-auth"];
  const tricks: Record<string, string>[] = [{}, { authorization: "Bearer sk-x" }, { authorization: `Basic ${Buffer.from(`admin:${PASSWORD}`).toString("base64")}` }, { "proxy-authorization": `Basic ${Buffer.from(`admin:${PASSWORD}`).toString("base64")}` }, { "remote-user": "admin", "x-forwarded-uri": "/authelia/", "x-forwarded-host": "other.example.com", "x-original-url": "https://x/" }, { cookie: "factory_login=invented" }, { accept: "text/html" }];
  for (const host of [PAGE, GATEWAY]) for (const at of paths) for (const headers of tricks) for (const method of ["GET", "POST", "OPTIONS"]) {
    const r = await ask(host, at, { headers, method });
    assert.doesNotMatch(r.text, /"behind"/, `${method} ${host}${at} ${JSON.stringify(headers)}`);
    if (!/authelia/i.test(at)) assert.ok([302, 303, 401, 403].includes(r.status), `${method} ${host}${at} gave ${r.status}`);
  }
  assert.match((await ask(PAGE, "/", { headers: { accept: "text/html" } })).headers.location, /^https:\/\/factory\.example\.com\/authelia\/\?rd=/);
});
test("the password opens one name only, and what is behind does not see the session", async () => {
  const r = await enter(PAGE, PASSWORD, "198.51.100.2"); assert.equal(r.status, 200, r.text);
  const set = r.headers["set-cookie"][0] as string; assert.match(set, /HttpOnly/i); assert.match(set, /Secure/i); assert.match(set, /SameSite=Lax/i); assert.match(set, /domain=factory\.example\.com/i);
  const cookie = set.split(";")[0]!, page = await ask(PAGE, "/runs?x=1", { headers: { cookie: `a=1; ${cookie}; b=2`, authorization: "Bearer own", origin: `https://${PAGE}` }, visitor: "198.51.100.2" }), seen = JSON.parse(page.text);
  assert.equal(seen.behind, "web"); assert.equal(seen.url, "/runs?x=1"); assert.equal(seen.headers.host, PAGE); assert.equal(seen.headers.origin, `https://${PAGE}`); assert.equal(seen.headers["x-forwarded-proto"], "https"); assert.equal(seen.headers["x-forwarded-for"], "198.51.100.2"); assert.equal(seen.headers.authorization, "Bearer own");
  assert.doesNotMatch(seen.headers.cookie, /factory_login/); assert.match(seen.headers.cookie, /a=1.*b=2/); assert.equal(page.headers["cloudflare-cdn-cache-control"], "no-store");
  assert.doesNotMatch((await ask(GATEWAY, "/v1/models", { headers: { cookie } })).text, /"behind"/, "the session of the page does not open the gateway");
  const g = (await enter(GATEWAY, PASSWORD, "198.51.100.2")).headers["set-cookie"][0].split(";")[0]; assert.equal(JSON.parse((await ask(GATEWAY, "/ui/", { headers: { cookie: g } })).text).behind, "gateway");
});
test("after five wrong passwords that visitor is shut out, also with the right one, and nobody else", async () => {
  for (let n = 0; n < 5; n++) assert.notEqual((await enter(PAGE, "wrong", "203.0.113.9", { "x-forwarded-for": `192.0.2.${n}` })).status, 200);
  assert.notEqual((await enter(PAGE, PASSWORD, "203.0.113.9")).status, 200, "shut out"); assert.equal((await enter(PAGE, PASSWORD, "203.0.113.10")).status, 200, "another visitor gets in");
});
test("without https there is only the way to https", async () => {
  const r = await ask(PAGE, "/healthz", { plain: true }); assert.equal(r.status, 308); assert.equal(r.headers.location, `https://${PAGE}/healthz`);
});
