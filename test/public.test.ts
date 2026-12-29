import test from "node:test";
import assert from "node:assert/strict";
import { caddyfile, cloudflareRanges, loginFiles, publicNames } from "../src/public.ts";

test("names on the internet are off unless they are chosen, and the gateway needs its shared login to be off", () => {
  assert.equal(publicNames({}), null);
  assert.deepEqual(publicNames({ FACTORY_PAGE_DOMAIN: "factory.example.com" }), { page: "factory.example.com", gateway: null });
  const both = { FACTORY_PAGE_DOMAIN: "factory.example.com", FACTORY_GATEWAY_DOMAIN: "gateway.example.com" };
  assert.throws(() => publicNames(both), /own admin account/);
  assert.deepEqual(publicNames({ ...both, FACTORY_GATEWAY_SHARED_LOGIN: "off" }), { page: "factory.example.com", gateway: "gateway.example.com" });
  assert.throws(() => publicNames({ FACTORY_GATEWAY_DOMAIN: "gateway.example.com", FACTORY_GATEWAY_SHARED_LOGIN: "off" }), /needs FACTORY_PAGE_DOMAIN/);
  for (const bad of ["localhost", "https://factory.example.com", "a.example.com { respond ok }", "a.example.com\nb.example.com", "*.example.com"]) assert.throws(() => publicNames({ FACTORY_PAGE_DOMAIN: bad }), /not a name/);
});
test("a strange list of addresses opens nothing", () => {
  const good = "173.245.48.0/20\n103.21.244.0/22\n103.22.200.0/22\n103.31.4.0/22\n172.64.0.0/13\n";
  assert.equal(cloudflareRanges(good).length, 5);
  for (const bad of ["", "<html></html>", `${good}0.0.0.0/0\n`, `${good}1.2.3.4\n`, `${good}1.2.3.4/20/1\n`, "1.2.3.0/24"]) assert.throws(() => cloudflareRanges(bad), /does not look right/);
});
test("the password is in no file, and the gateway is absent until it is chosen", () => {
  const files = loginFiles({ page: "factory.example.com", gateway: null }, "secret-password", "store-key"), all = Object.values(files).join("\n") + caddyfile({ page: "factory.example.com", gateway: null }, ["10.0.0.0/8"]);
  assert.doesNotMatch(all, /secret-password|store-key|gateway/);
});
