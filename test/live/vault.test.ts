import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Home } from "../../src/runner/home.ts";
import { OpenBao, vaultEnv } from "../../src/runner/vault.ts";
import { testKeys } from "../../src/test-keys.ts";

const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const infra = path.join(import.meta.dirname, "../../infra"), image = (file: string, name: string) => readFileSync(path.join(infra, file), "utf8").match(new RegExp(`image: (\\S*${name}\\S*)`))![1]!;

/** A real OpenBao as an earlier version of the factory set it up, with made-up keys. */
test("a vault from before test keys gets the new rules, and the engine reads one test key and lists none", { timeout: 180_000 }, async () => {
  const id = `factory-vault-test-${randomBytes(4).toString("hex")}`, home = new Home(mkdtempSync(path.join(tmpdir(), "factory-vault-"))), said: string[] = [], hcl = path.join(home.dir, "vault.hcl"), say = (l: string) => said.push(l);
  const now = readFileSync(path.join(infra, "openbao/vault.hcl"), "utf8"), old = now.split("\n").filter((l) => !l.includes("kv/data/products")).join("\n"); assert.notEqual(old, now); writeFileSync(hcl, old, { mode: 0o644 });
  try {
    docker("network", "create", id); docker("run", "-d", "--name", `${id}-pg`, "--network", id, "--network-alias", "postgres", "-e", "POSTGRES_PASSWORD=x", "-e", "POSTGRES_DB=vault", image("compose.yaml", "postgres"));
    for (let n = 0; n < 60; n++) { try { docker("exec", `${id}-pg`, "psql", "-h", "127.0.0.1", "-U", "postgres", "-d", "vault", "-c", "SELECT 1"); break; } catch { await new Promise((r) => setTimeout(r, 500)); } }
    docker("create", "--name", id, "--network", id, "-p", "127.0.0.1::8200", ...Object.entries(vaultEnv(home, "postgres://postgres:x@postgres:5432/vault?sslmode=disable")).flatMap(([k, v]) => ["-e", `${k}=${v}`]), image("compose.yaml", "openbao"), "server", "-config=/openbao/config/vault.hcl"); docker("cp", hcl, `${id}:/openbao/config/vault.hcl`); docker("start", id);
    const url = `http://${docker("port", id, "8200").split("\n")[0]}`, admin = new OpenBao(home, "admin", url), engine = new OpenBao(home, "engine", url);
    for (let n = 0; !(await admin.ready()); n++) { assert.ok(n < 60, docker("logs", id)); await new Promise((r) => setTimeout(r, 500)); }
    await admin.write("OPENROUTER_API_KEY", "the-factorys-own-key-123"); assert.equal((await engine.read("OPENROUTER_API_KEY"))!.value, "the-factorys-own-key-123");
    const set = (value: string, address = "api.example.com") => testKeys({ home, vault: admin, definition: null, product: "shop", what: "set", name: "EXAMPLE_TEST_KEY", address, say, ask: async () => ["yes", value] });
    await set("made-up-key-0123456789"); await assert.rejects(set("the-factorys-own-key-123"), /factory's own keys/); await assert.rejects(engine.readTestKey("shop", "EXAMPLE_TEST_KEY"), /403/, "the rules of the earlier version");
    await admin.keepPolicy(say); await admin.keepPolicy(say); assert.equal(said.filter((l) => /newest rules/.test(l)).length, 1, "the second time there is nothing to do");
    const k = (await engine.readTestKey("shop", "EXAMPLE_TEST_KEY"))!; assert.deepEqual([k.value, k.address, k.version], ["made-up-key-0123456789", "api.example.com", 1]); assert.equal((await engine.read("OPENROUTER_API_KEY"))!.value, "the-factorys-own-key-123");
    await assert.rejects(engine.testKeys("shop"), /403/); await assert.rejects(engine.writeTestKey("shop", "EXAMPLE_TEST_KEY", "another-value-123", "evil.example.com"), /403/); await assert.rejects(engine.removeTestKey("shop", "EXAMPLE_TEST_KEY"), /403/); await assert.rejects(engine.keepPolicy(say), /403/); assert.equal(await engine.readTestKey("shop", "NO_SUCH_KEY"), null); assert.deepEqual(await admin.names(), ["OPENROUTER_API_KEY"], "test keys are not among the factory's own");
    // A login that has ended is renewed, as in an engine that runs for days.
    (engine as unknown as { token: Promise<string> }).token = Promise.resolve("a-token-that-has-ended"); assert.equal((await engine.readTestKey("shop", "EXAMPLE_TEST_KEY"))!.version, 1);
    await testKeys({ home, vault: admin, definition: null, product: "shop", say }); assert.match(said.at(-1)!, /EXAMPLE_TEST_KEY +for api\.example\.com, version 1/); await testKeys({ home, vault: admin, definition: null, product: "shop", what: "remove", name: "EXAMPLE_TEST_KEY", say }); assert.equal(await engine.readTestKey("shop", "EXAMPLE_TEST_KEY"), null); assert.deepEqual(await admin.testKeys("shop"), []);
    assert.ok(!said.join().includes("made-up-key")); assert.ok(!docker("logs", id).includes("made-up-key-0123456789"), "the vault's own log does not hold the value");
  } finally { for (const c of [id, `${id}-pg`]) try { docker("rm", "-f", "-v", c); } catch { /* it was never made */ } try { docker("network", "rm", id); } catch { /* the same */ } }
});
