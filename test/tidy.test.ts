import "./tidy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { sweep } from "./tidy.ts";

const here = import.meta.dirname;
/** A test file of its own, with an empty place for its folders. Each test in it makes a folder, and so does a program that it starts. */
function suite(end: string) {
  const dir = mkdtempSync(path.join(tmpdir(), "suite-")), base = path.join(dir, "tmp"), file = path.join(dir, "a.test.mjs"), { FACTORY_TESTS_IN: _, NODE_TEST_CONTEXT: __, ...env } = process.env; mkdirSync(base);
  const make = 'import { mkdtempSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import path from "node:path"; writeFileSync(path.join(mkdtempSync(path.join(tmpdir(), "factory-")), "a"), "");';
  writeFileSync(path.join(dir, "child.mjs"), `import ${JSON.stringify(path.join(here, "tidy.ts"))};\n${make}`);
  writeFileSync(file, `import ${JSON.stringify(path.join(here, "tidy.ts"))};\n${make}\nimport test from "node:test"; import { execFileSync } from "node:child_process";\ntest("a", async () => { execFileSync(process.execPath, [${JSON.stringify(path.join(dir, "child.mjs"))}]); ${end} });\n`);
  return { base, file, env: { ...env, TMPDIR: base }, left: () => readdirSync(base).filter((f) => !f.startsWith("node-")) };
}

test("what passed tests made is gone, and after a failure it stays and is named", () => {
  for (const args of [[], ["--test"]]) {
    const good = suite(""), a = spawnSync(process.execPath, [...args, good.file], { env: good.env, encoding: "utf8" }); assert.equal(a.status, 0, a.stdout + a.stderr); assert.deepEqual(good.left(), []);
    const bad = suite('throw new Error("no")'), b = spawnSync(process.execPath, [...args, bad.file], { env: bad.env, encoding: "utf8" }); assert.notEqual(b.status, 0);
    assert.equal(bad.left().length, 1); assert.equal(readdirSync(path.join(bad.base, bad.left()[0]!)).length, 2, "the folder of the test and the one of its program"); assert.ok((b.stdout + b.stderr).includes(bad.left()[0]!));
  }
});
test("a killed run leaves its folder, and only a later one removes it, never that of a living run", { timeout: 30_000 }, async () => {
  const s = suite('process.stdout.write("ready"); await new Promise((r) => setTimeout(r, 60_000));'), c = spawn(process.execPath, [s.file], { env: s.env, stdio: ["ignore", "pipe", "ignore"] }), ended = new Promise((r) => c.once("exit", r));
  await new Promise<void>((r) => { let said = ""; c.stdout.on("data", (d) => { said += d; if (said.includes("ready")) r(); }); });
  const [name] = s.left(), dir = path.join(s.base, name!), old = new Date(Date.now() - 3 * 3_600_000), other = path.join(s.base, "factory-abc123"); mkdirSync(other);
  utimesSync(dir, old, old); utimesSync(other, old, old); sweep(s.base); assert.ok(existsSync(dir), "it is alive, so its age does not count");
  c.kill("SIGKILL"); await ended; sweep(s.base); assert.ok(!existsSync(dir)); assert.ok(existsSync(other), "a folder with another name is nobody's business here");
  const fresh = path.join(s.base, `factory-tests-${c.pid}-1`); mkdirSync(fresh); sweep(s.base); assert.ok(existsSync(fresh), "somebody may still want to read it");
});
test("every test file tidies up, and begins with that", () => {
  const all = ["", "live"].flatMap((d) => readdirSync(path.join(here, d)).filter((f) => /\.test\.(ts|mjs)$/.test(f)).map((f) => path.join(here, d, f))); assert.ok(all.length > 40);
  const first = (f: string) => readFileSync(f, "utf8").split("\n").find((l) => l.startsWith("import "));
  assert.deepEqual(all.filter((f) => !/^import "\.\.?\/tidy\.ts";$/.test(first(f) ?? "")), []);
});
