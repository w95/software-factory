import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { gate, Keys, refusal, type Access } from "../src/access.ts";
import { cloudflareRanges, publicNames } from "../src/public.ts";

const access: Access = { team: "example-team", audience: "a".repeat(64) }, ACCESS = { FACTORY_ACCESS_TEAM: access.team, FACTORY_ACCESS_AUDIENCE: access.audience };

test("names on the internet are off unless they are chosen, and the gateway needs its shared login to be off", () => {
  assert.equal(publicNames({}), null);
  assert.deepEqual(publicNames({ ...ACCESS, FACTORY_PAGE_DOMAIN: "factory.example.com" }), { page: "factory.example.com", gateway: null, vault: null, access, preview: null, mcp: null });
  const both = { ...ACCESS, FACTORY_PAGE_DOMAIN: "factory.example.com", FACTORY_GATEWAY_DOMAIN: "gateway.example.com" };
  assert.throws(() => publicNames(both), /own admin account/);
  assert.deepEqual(publicNames({ ...both, FACTORY_GATEWAY_SHARED_LOGIN: "off" }), { page: "factory.example.com", gateway: "gateway.example.com", vault: null, access, preview: null, mcp: null });
  for (const missing of ["FACTORY_ACCESS_TEAM", "FACTORY_ACCESS_AUDIENCE"]) assert.throws(() => publicNames({ ...ACCESS, FACTORY_PAGE_DOMAIN: "factory.example.com", [missing]: "" }), /Cloudflare Access/);
  assert.throws(() => publicNames({ FACTORY_GATEWAY_DOMAIN: "gateway.example.com", FACTORY_GATEWAY_SHARED_LOGIN: "off" }), /needs FACTORY_PAGE_DOMAIN/);
  const third = { ...ACCESS, FACTORY_PAGE_DOMAIN: "factory.example.com", FACTORY_VAULT_DOMAIN: "vault.example.com" };
  assert.deepEqual(publicNames(third), { page: "factory.example.com", gateway: null, vault: "vault.example.com", access, preview: null, mcp: null });
  assert.throws(() => publicNames({ ...third, FACTORY_PAGE_DOMAIN: "" }), /FACTORY_VAULT_DOMAIN needs FACTORY_PAGE_DOMAIN/);
  assert.throws(() => publicNames({ ...third, FACTORY_VAULT_DOMAIN: "factory.example.com" }), /different names/); assert.throws(() => publicNames({ ...third, FACTORY_VAULT_DOMAIN: "x" }), /not a name/);
  for (const bad of ["localhost", "https://factory.example.com", "a.example.com { respond ok }", "a.example.com\nb.example.com", "*.example.com"]) assert.throws(() => publicNames({ FACTORY_PAGE_DOMAIN: bad }), /not a name/);
});
test("a strange list of addresses opens nothing", () => {
  const good = "173.245.48.0/20\n103.21.244.0/22\n103.22.200.0/22\n103.31.4.0/22\n172.64.0.0/13\n";
  assert.equal(cloudflareRanges(good).length, 5);
  for (const bad of ["", "<html></html>", `${good}0.0.0.0/0\n`, `${good}1.2.3.4\n`, `${good}1.2.3.4/20/1\n`, "1.2.3.0/24"]) assert.throws(() => cloudflareRanges(bad), /does not look right/);
});
const pair = () => generateKeyPairSync("rsa", { modulusLength: 2048 }), ours = pair(), other = pair(), now = Date.now(), at = Math.floor(now / 1000);
const pass = (says: object = {}, head: object = {}, key = ours.privateKey) => { const b = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url"), text = `${b({ alg: "RS256", kid: "k1", typ: "JWT", ...head })}.${b({ iss: "https://example-team.cloudflareaccess.com", aud: [access.audience], type: "app", iat: at, nbf: at, exp: at + 3600, email: "x@example.com", ...says })}`; return `${text}.${sign("RSA-SHA256", Buffer.from(text), key).toString("base64url")}`; };
test("only a pass that Cloudflare signed for this page and that is still valid lets anybody in", () => {
  const keys = new Map([["k1", ours.publicKey]]), no = (p?: string) => refusal(p, access, keys, now), good = pass();
  assert.equal(no(good), null); assert.equal(no(pass({ aud: access.audience })), null);
  for (const [bad, why] of [[undefined, /no pass/], ["", /no pass/], ["a.b.c", /not a pass/], ["x", /not a pass/], [pass({}, {}, other.privateKey), /not signed/], [pass({}, { kid: "k2" }), /not signed/], [pass({}, { alg: "none" }), /not signed/], [pass({}, { alg: "HS256" }), /not signed/], [`${good.split(".").slice(0, 2).join(".")}.`, /not signed/],
    [pass({ aud: ["b".repeat(64)] }), /something else/], [pass({ aud: undefined }), /something else/], [pass({ iss: "https://evil.cloudflareaccess.com" }), /another team/], [pass({ exp: at - 1 }), /too old/], [pass({ exp: undefined }), /too old/], [pass({ exp: "9999999999" }), /too old/], [pass({ nbf: at + 600 }), /not valid yet/], [pass({ type: "org" }), /not a pass for a page/]] as [string | undefined, RegExp][]) assert.match(no(bad) ?? "let in", why);
  const [h, , s] = good.split("."); assert.match(no(`${h}.${pass({ email: "y@example.com" }).split(".")[1]}.${s}`)!, /not signed/, "changed after signing");
});
test("without Cloudflare's keys nobody gets in", async () => {
  const errors = console.error; console.error = () => {};
  let up = false, asked = 0; const jwk = { ...ours.publicKey.export({ format: "jwk" }), kid: "k1" };
  const get = (async () => { asked++; if (!up) throw new Error("down"); return new Response(JSON.stringify({ keys: [jwk] })); }) as typeof fetch;
  const at = async (keys: Keys, path: string, p?: string) => { const s = gate(access, keys); await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok)); const r = await fetch(`http://127.0.0.1:${(s.address() as any).port}${path}`, { headers: p ? { "cf-access-jwt-assertion": p } : {} }); s.close(); return r.status; };
  try {
    const down = new Keys(access, get); assert.equal(await at(down, "/check", pass()), 403); assert.equal(await at(down, "/ready"), 503); assert.equal(asked, 1, "it does not ask again at once");
    up = true; const works = new Keys(access, get); assert.equal(await at(works, "/ready"), 200); assert.equal(await at(works, "/check", pass()), 200); assert.equal(await at(works, "/check"), 403); assert.equal(await at(works, "/check", pass({}, {}, other.privateKey)), 403);
  } finally { console.error = errors; }
});
test("a pass for the page does not open a preview, and a pass for previews does not open the page", async () => {
  const both: Access = { ...access, previews: "b".repeat(64) }, get = (async () => new Response(JSON.stringify({ keys: [{ ...ours.publicKey.export({ format: "jwk" }), kid: "k1" }] }))) as typeof fetch;
  const code = async (a: Access, path: string, p: string) => { const s = gate(a, new Keys(a, get)); await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok)); const r = await fetch(`http://127.0.0.1:${(s.address() as any).port}${path}`, { headers: p ? { "cf-access-jwt-assertion": p } : {} }); s.close(); return r.status; }, preview = pass({ aud: [both.previews] });
  assert.equal(await code(both, "/check/preview", preview), 200); assert.equal(await code(both, "/check", pass()), 200);
  for (const [path, p] of [["/check/preview", pass()], ["/check/preview?x=1", pass()], ["/check?/check/preview", preview], ["/check/other", pass()], ["/check", preview], ["/check/quiet", preview], ["/check/preview", ""], ["/check/preview", pass({ aud: [both.previews], exp: 1 })]] as const) assert.notEqual(await code(both, path, p), 200, path);
  for (const p of [pass(), preview, pass({ aud: [""] }), pass({ aud: undefined })]) assert.equal(await code(access, "/check/preview", p), 403, "without previews nobody gets in");
});
test("a page under another name, also a preview under the same domain, cannot ask the factory for anything with your login", async () => {
  const both: Access = { ...access, previews: "b".repeat(64) }, s = gate(both, new Keys(both, (async () => new Response(JSON.stringify({ keys: [{ ...ours.publicKey.export({ format: "jwk" }), kid: "k1" }] }))) as typeof fetch)); await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  const code = async (at: string, origin?: string, p = pass()) => (await fetch(`http://127.0.0.1:${(s.address() as any).port}${at}`, { headers: { "cf-access-jwt-assertion": p, "x-forwarded-host": "factory.example.com", ...(origin === undefined ? {} : { origin }) } })).status;
  for (const at of ["/check", "/check?x=1", "/check/quiet"]) {
    assert.equal(await code(at), 200, "a visit"); assert.equal(await code(at, "https://factory.example.com"), 200, "its own page");
    for (const from of ["https://x.preview.example.com", "https://x-preview.example.com", "https://example.com", "http://factory.example.com", "https://factory.example.com.evil.example", "null", ""]) assert.equal(await code(at, from), 403, from);
  }
  assert.equal(await code("/check/preview", "https://x.preview.example.com", pass({ aud: [both.previews] })), 200); s.close();
});
