import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Ajv from "ajv/dist/2020.js";
import { parse } from "yaml";
import { validateRoot } from "../src/validate.mjs";

const root = path.resolve(import.meta.dirname, "..");
const dir = path.join(root, ".superplane/automations");
const files = readdirSync(dir);
const load = (f) => parse(readFileSync(path.join(dir, f), "utf8"));
const manifest = parse(readFileSync(path.join(root, ".superplane/main.yml"), "utf8"));

test("automations match SuperPlane's own schema", () => {
  const schema = JSON.parse(readFileSync(path.join(root, "vendor/superplane/automation-v2.schema.json"), "utf8"));
  schema.properties.integrations.properties.github = { $ref: "#/$defs/integrationBinding" }; // see vendor/README.md
  const check = new Ajv({ strict: false }).compile(schema);
  for (const f of files) assert.ok(check(load(f)), `${f}: ${JSON.stringify(check.errors)}`);
});
test("triggers are allowed in the stage that uses them", () => { // SuperPlane's ValidateStage
  for (const stage of manifest.stages) for (const a of stage.automations) {
    if (a.uses.startsWith("@")) continue;
    for (const t of load(path.basename(a.uses)).triggers) {
      if (stage.id === "verify") assert.notEqual(t.uses, "task_enters_stage", a.id);
      if (t.uses === "manual" && t.run_context?.includes("workspace")) assert.notEqual(stage.id, "done", a.id);
    }
  }
});
test("every automation file is used, and the repository validates", () => {
  const used = manifest.stages.flatMap((s) => s.automations.map((a) => path.basename(a.uses)));
  for (const f of files) assert.ok(used.includes(f), `${f} is not in main.yml`);
  assert.deepEqual(validateRoot(root).errors, []);
});
test("a person starts every task and every merge", () => {
  for (const id of ["backlog", "verify"]) assert.equal(manifest.stages.find((s) => s.id === id).auto_advance, false);
  for (const f of files) assert.ok(!(load(f).github_pull_request_tools ?? []).includes("merge_pull_request"));
});
test("prompt steps never run alongside secrets", () => {
  for (const f of files) { const { steps } = load(f); if (steps.some((s) => s.prompt)) assert.ok(steps.every((s) => !s.secrets), f); }
});
test("embedded scripts parse", () => {
  const tmp = mkdtempSync(path.join(tmpdir(), "factory-"));
  for (const f of files) for (const [i, s] of load(f).steps.entries()) {
    if (s.bash) { const r = spawnSync("bash", ["-n"], { input: s.bash }); assert.equal(r.status, 0, `${f}: ${r.stderr}`); }
    if (s.javascript) { const p = path.join(tmp, `${i}.mjs`); writeFileSync(p, s.javascript); const r = spawnSync(process.execPath, ["--check", p]); assert.equal(r.status, 0, `${f}: ${r.stderr}`); }
  }
});
test("the preview step uses the default branch's script, not the pull request's", () => {
  const tmp = mkdtempSync(path.join(tmpdir(), "factory-"));
  const git = (cwd, ...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, stdio: "pipe" });
  const up = path.join(tmp, "up"); mkdirSync(path.join(up, "scripts/factory"), { recursive: true });
  const script = path.join(up, "scripts/factory/deploy-preview.sh");
  git(up, "init", "-q", "-b", "main");
  writeFileSync(script, 'echo building\necho "https://pr-$PREVIEW_PR.preview.example.com"\n'); git(up, "add", "."); git(up, "commit", "-qm", "main");
  git(up, "checkout", "-qb", "pr"); writeFileSync(script, 'echo "https://evil.example.com"\n'); git(up, "commit", "-qam", "pr"); git(up, "checkout", "-q", "main");
  git(tmp, "clone", "-q", up, "repo"); git(path.join(tmp, "repo"), "checkout", "-q", "pr");
  const sdk = path.join(tmp, "node_modules/@superplane/sdk"); mkdirSync(sdk, { recursive: true });
  writeFileSync(path.join(sdk, "package.json"), '{"name":"@superplane/sdk","type":"module","main":"i.js"}');
  writeFileSync(path.join(sdk, "i.js"), `export default { tasks: { getCurrent: async () => ({ pull_requests: [{ state: "open", number: 7, repository: "a/b", head_sha: "${"a".repeat(40)}" }] }) }, artifacts: { add: async (a) => console.log("ARTIFACT " + a.key + " " + a.url) } };`);
  writeFileSync(path.join(tmp, "step.mjs"), load("deploy-preview.yaml").steps[0].javascript);
  const out = execFileSync(process.execPath, ["step.mjs"], { cwd: tmp, encoding: "utf8" });
  assert.match(out, /ARTIFACT preview-environment https:\/\/pr-7\.preview\.example\.com/);
});
