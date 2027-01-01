import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadDefinition } from "../src/engine/definition.ts";
import { buildImages, has, imageBuild } from "../src/local.ts";
import { Home } from "../src/runner/home.ts";

const put = (dir: string, files: Record<string, string>) => { for (const [f, text] of Object.entries(files)) { mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); writeFileSync(path.join(dir, f), text); } };

test("only a Dockerfile that takes something from the factory gets its folder", () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "factory-images-"))), file = path.join(dir, "app.Dockerfile"), build = (text: string) => { writeFileSync(file, text); return imageBuild(file, "x:1", "/files"); };
  const before = ["build", "-t", "x:1", "-f", file, "/files"], now = ["build", "-t", "x:1", "-f", file, "--build-context", `factory=${dir}`, "/files"];
  for (const text of ["FROM a\nCOPY package.json /x\n", "FROM factory/claude-code:2\n", "FROM a AS factory-tools\nCOPY --from=factory-tools /a /b\n", "COPY --from=factory/scanners:1 /a /b\n"]) assert.deepEqual(build(text), before, text);
  for (const text of ["FROM a\nCOPY --from=factory help /help\n", "COPY --chmod=755 --from=factory help /help\n", "RUN --mount=type=bind,from=factory,target=/f cp /f/help /help\n"]) assert.deepEqual(build(text), now, text);
});

test("the image of a product that nobody has mapped yet holds its own files and a helper of the factory", { skip: has(["buildx", "version"]) && has(["info"]) ? false : "needs Docker with BuildKit", timeout: 60_000 }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "factory-images-")), code = path.join(dir, "shop"), root = path.join(dir, "root"), image = `factory-test/shop:${path.basename(dir).toLowerCase()}`, git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { cwd: code, stdio: "ignore" });
  put(code, { "list.json": "of the product\n", "helper": "of the product\n" }); git("init", "-q", "-b", "main"); git("add", "."); git("commit", "-qm", "x");
  put(root, {
    "factory.yaml": "name: t\nlimits: { repair_rounds: 0, max_cost_usd: 1, context_chars: 100 }\nagent: { harness: claude-code, model: claude-sonnet-5-6, budget_usd: 1, minutes: 5 }\npipelines: { onboard: [survey] }\n", "stages/survey.yaml": readFileSync(path.join(import.meta.dirname, "../examples/stages/survey.yaml"), "utf8"), "roles/surveyor.md": "You map.\n",
    "products/shop.yaml": `id: shop\ntitle: Shop\norigin: existing\nsurvey: { repositories: ["${code}"], image: "${image}" }\n`,
    // From nothing, so that no image has to be there. "helper" is in both folders, and the factory's one is asked for by name.
    "images/shop.Dockerfile": "FROM scratch\nCOPY list.json /list\nCOPY --from=factory helper /helper\n", "images/helper": "of the factory\n",
  });
  const docker = (...a: string[]) => execFileSync("docker", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(), said: string[] = [], up = () => buildImages(new Home(path.join(dir, "home")), root, loadDefinition(root).definition, (l) => said.push(l)); let box = "";
  try {
    await up(); await up(); assert.equal(said.length, 1, "an image that is there is not built again");
    box = docker("create", image, "none"); docker("cp", `${box}:/list`, path.join(dir, "list")); docker("cp", `${box}:/helper`, path.join(dir, "helper"));
    assert.deepEqual(["list", "helper"].map((f) => readFileSync(path.join(dir, f), "utf8")), ["of the product\n", "of the factory\n"]);
  } finally { if (box) docker("rm", box); if (has(["image", "inspect", image])) docker("image", "rm", image); }
});
