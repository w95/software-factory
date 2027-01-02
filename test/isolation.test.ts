import "./tidy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { connect, createServer, type AddressInfo } from "node:net";
import { isolation, sandboxService } from "../src/cluster.ts";
import { allowed, exit, makePass, outside, readPass } from "../src/exit.ts";
import { fence } from "../src/runner/sandbox.ts";

const key = "k".repeat(48), soon = () => Date.now() + 60_000;

test("a pass is good only as the engine made it, and only for its time", () => {
  const p = { hosts: ["api.example.com"], until: soon() }, pass = makePass(key, p);
  assert.deepEqual(readPass(key, pass), p);
  const [, seal] = pass.split("."), wider = Buffer.from(JSON.stringify({ ...p, hosts: ["*.com"] })).toString("base64url");
  for (const bad of ["", ".", "x", "x.y", `${pass}.x`, `${wider}.${seal}`, makePass("other", p), makePass(key, { ...p, until: Date.now() - 1 })]) assert.equal(readPass(key, bad), null, bad);
  assert.equal(readPass("", makePass("", p)), null, "without a key nothing is good");
});
test("a host is allowed by its exact name or by a star, and never when it is on the inside", () => {
  assert.ok(allowed("api.example.com", ["API.example.com"])); assert.ok(allowed("a.b.example.com", ["*.example.com"]));
  for (const bad of ["example.com", "evilexample.com", ".example.com", "example.com.evil.org"]) assert.ok(!allowed(bad, ["*.example.com"]), bad);
  assert.ok(!allowed("x.api.example.com", ["api.example.com"]));
  for (const a of ["1.1.1.1", "104.16.0.1"]) assert.ok(outside(a), a);
  for (const a of ["10.43.0.1", "127.0.0.1", "169.254.169.254", "172.17.0.1", "192.168.1.1", "100.64.0.1", "0.0.0.0", "::1", "x"]) assert.ok(!outside(a), a);
});
test("the way out connects to the hosts in the pass and refuses everything else", async () => {
  const far = createServer((s) => s.pipe(s)).listen(0, "127.0.0.1"); await new Promise((r) => far.once("listening", r));
  const said: string[] = [], find = async (h: string) => (h === "inside.example.com" ? ["1.1.1.1", "10.0.0.1"] : ["1.1.1.1"]);
  const way = exit(key, { find, open: () => connect((far.address() as AddressInfo).port, "127.0.0.1"), say: (l) => said.push(l) }).listen(0, "127.0.0.1"); await new Promise((r) => way.once("listening", r));
  const pass = makePass(key, { hosts: ["api.example.com", "inside.example.com"], until: soon() });
  const ask = (path: string, p = pass) => new Promise<{ code: number; echo: string }>((ok, no) => {
    const q = request({ port: (way.address() as AddressInfo).port, host: "127.0.0.1", method: "CONNECT", path, headers: { "proxy-authorization": `Basic ${Buffer.from(`sandbox:${p}`).toString("base64")}` } });
    q.on("error", no); q.on("connect", (r, s) => { if (r.statusCode !== 200) { s.destroy(); return ok({ code: r.statusCode!, echo: "" }); } s.on("data", (d) => { s.destroy(); ok({ code: 200, echo: String(d) }); }); s.write("hello"); }); q.end();
  });
  try {
    assert.deepEqual(await ask("api.example.com:443"), { code: 200, echo: "hello" });
    for (const [path, p, code] of [["api.example.com:80", pass, 403], ["other.example.com:443", pass, 403], ["1.1.1.1:443", pass, 403], ["inside.example.com:443", pass, 403], ["api.example.com:443", "wrong", 407]] as const) assert.equal((await ask(path, p)).code, code, path);
    assert.ok(!said.join().includes(pass), "a pass is not written to the log");
    assert.equal((await fetch(`http://127.0.0.1:${(way.address() as AddressInfo).port}/`)).status, 405);
  } finally { way.close(); far.close(); }
});
test("gVisor is the rule in a cluster, and ordinary containers have to be chosen", () => {
  assert.equal(isolation({}), "gvisor"); assert.equal(isolation({ FACTORY_ISOLATION: "container" }), "container"); assert.throws(() => isolation({ FACTORY_ISOLATION: "none" }), /not "none"/);
  const text = readFileSync(new URL("../infra/kubernetes/opensandbox.yaml", import.meta.url), "utf8");
  assert.equal(sandboxService(text, "container"), text); assert.match(sandboxService(text, "gvisor"), /\n    \[secure_runtime\]\n    type = "gvisor"\n    k8s_runtime_class = "gvisor"\n    \[ingress\]\n/);
  assert.match(sandboxService(text, "gvisor"), /restartPolicy: Never\\n      dnsPolicy: None\\n      dnsConfig: \{ nameservers: \[127\.0\.0\.1\] \}\\n      termination/);
  assert.throws(() => sandboxService("", "gvisor"), /no place/);
});
test("a sandbox that is not in gVisor, or whose network is open, is not used", async () => {
  const open = createServer(() => {}).listen(0, "127.0.0.1"); await new Promise((r) => open.once("listening", r)); const at = `127.0.0.1/${(open.address() as AddressInfo).port}`;
  // A pretend kernel name, and no waiting between the tries.
  const run = (kernel: string, inner: string, exit: string | null) => spawnSync("bash", ["-c", `uname() { echo ${kernel}; }; sleep() { :; }; ${fence(inner, exit)}`], { encoding: "utf8" }), shut = "127.0.0.1/1";
  try {
    assert.match(run("6.8.0-generic", shut, null).stdout, /not run in gVisor/);
    assert.equal(run("4.19.0-gvisor", shut, at).status, 0); assert.equal(run("4.19.0-gvisor", shut, null).status, 0);
    assert.match(run("4.19.0-gvisor", at, null).stdout, /not closed/); assert.match(run("4.19.0-gvisor", shut, shut).stdout, /not closed, or the way out/);
  } finally { open.close(); }
});
