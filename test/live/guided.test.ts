// The guided run on a factory folder that works through GitHub. Docker, sandboxes, the gateway and Claude Code are real; GitHub and the model's answers are pretend.
import "../tidy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pretendGitHub } from "../github/github.ts";

const host = process.env.TEST_HOST ?? "172.17.0.1", here = import.meta.dirname, factory = path.join(here, "../.."), image = "factory/guided-test:1";
test("a request becomes a merged pull request, and a comment takes the question back", { timeout: 900_000 }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "factory-guided-")), root = path.join(dir, "factory"), home = path.join(dir, "home"), pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const hub = await pretendGitHub({
    "src/server.mjs": `import { createServer } from "node:http";
function send(res, status, body) { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); }
export function handle(req, res) {
  const { pathname } = new URL(req.url, "http://localhost");
  if (pathname === "/version") return send(res, 200, { sha: "x" });
  return send(res, 404, { error: "Not found" });
}
export function start(port) { const s = createServer(handle); return new Promise((r) => s.listen(port, () => r(s))); }
`, "package.json": '{"type":"module","scripts":{"test":"node --test"}}', "test/version.test.mjs": 'import test from "node:test";import "../src/server.mjs";test("loads",()=>{});\n',
  }, { host, ci: (read) => ({ ok: !read("src/server.mjs").includes("/time") || read("src/server.mjs").includes("toISOString"), log: "##[error]failed" }) });
  hub.setKey(pair.publicKey.export({ type: "spki", format: "pem" }).toString());
  cpSync(path.join(factory, "demo"), root, { recursive: true }); rmSync(path.join(root, "stages"), { recursive: true }); cpSync(path.join(factory, "linkding/stages"), path.join(root, "stages"), { recursive: true }); cpSync(path.join(factory, "linkding/roles/analyst.md"), path.join(root, "roles/analyst.md"));
  writeFileSync(path.join(root, "factory.yaml"), `name: test\ngithub: ${hub.url}\nlimits: { repair_rounds: 2, max_cost_usd: 5, context_chars: 24000 }\nagent: { harness: claude-code, model: claude-sonnet-5-6, budget_usd: 2, minutes: 10 }\npipelines: { change: [define, plan, build, ship, after-merge] }\n`);
  writeFileSync(path.join(root, "products/demo.yaml"), `id: demo\ntitle: Demo\norigin: existing\ncomponents:\n  app: { kind: web, repository: acme/shop, image: "${image}", commands: { test: "test -f /opt/list.json && npm test" }, start: { command: "exec node -e 'import(\\"./src/server.mjs\\").then((m) => m.start(9090))'", port: 9090, ready: /version } }\n`);
  mkdirSync(path.join(root, "images")); writeFileSync(path.join(root, "images/app.Dockerfile"), "FROM factory/claude-code:2\nCOPY package.json /opt/list.json\n");
  mkdirSync(home); writeFileSync(path.join(home, "secrets.env"), "ANTHROPIC_API_KEY=sk-pretend-0001\n"); writeFileSync(path.join(home, "github-app.json"), JSON.stringify({ id: 77, slug: "f", key: pair.privateKey.export({ type: "pkcs1", format: "pem" }) }));
  const env = { ...process.env, FACTORY_STACK: "factoryguided", FACTORY_DB_PORT: "55441", FACTORY_SANDBOX_PORT: "8097", FACTORY_HOME: home, FACTORY_ANTHROPIC_URL: `http://${host}:9000/v1`, DATABASE_URL: "" };
  const model = spawn(process.execPath, [path.join(here, "model.mjs")], { stdio: "ignore" }), docker = (...a: string[]) => { try { execFileSync("docker", a, { stdio: "ignore", env }); } catch { /* not there */ } };
  docker("image", "rm", image);
  let out = "", asked = 0, commented = false;
  try {
    const c = spawn(process.execPath, [path.join(factory, "src/cli.ts"), "first-run", "--root", root, "--request", "Show the time at /time"], { cwd: dir, env });
    c.stderr.on("data", (d) => (out += d));
    c.stdout.on("data", (d) => {
      out += d; const n = out.split("Your answer (").length - 1;
      if (n === asked) return; asked = n;
      if (/Approve change_set/.test(out) && !commented) { commented = true; hub.comment("ann", "Is this in UTC? Please make sure."); return; }
      c.stdin.write("approve\n");
    });
    const code = await new Promise((r) => c.on("exit", r));
    assert.equal(code, 0, out);
    assert.match(out, /Approve requirements/); assert.match(out, /Building the sandbox image for app/); assert.match(out, /Pull request: http/); assert.match(out, /The question above no longer counts[\s\S]*Is this in UTC/); assert.match(out, /Merged: http/); assert.match(out, /Ready: the main branch at [0-9a-f]{12}: CI passed/);
    assert.match(hub.git(["show", "main:src/server.mjs"]), /toISOString/); assert.equal(hub.pulls.length, 1); assert.doesNotMatch(readFileSync(path.join(factory, ".factory/first-run/report.txt"), "utf8"), /pretend-0001|PRIVATE/);
  } finally { model.kill(); execFileSync(process.execPath, [path.join(factory, "src/cli.ts"), "down"], { env, stdio: "ignore" }); docker("volume", "rm", "factoryguided_postgres", "factoryguided_sandboxes"); docker("image", "rm", image); await hub.close(); }
});
