import "./tidy.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadDefinition } from "../src/engine/definition.ts";
import { buildImages, has, imageBuild, productImages } from "../src/local.ts";
import { Home } from "../src/runner/home.ts";

const put = (dir: string, files: Record<string, string>) => { for (const [f, text] of Object.entries(files)) { mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); writeFileSync(path.join(dir, f), text); } };

test("only a Dockerfile that takes something from the factory gets its folder", () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "factory-images-"))), file = path.join(dir, "app.Dockerfile"), build = (text: string) => { writeFileSync(file, text); return imageBuild(file, "x:1", "/files"); };
  const before = ["build", "-t", "x:1", "-f", file, "/files"], now = ["build", "-t", "x:1", "-f", file, "--build-context", `factory=${dir}`, "/files"];
  for (const text of ["FROM a\nCOPY package.json /x\n", "FROM factory/claude-code:2\n", "FROM a AS factory-tools\nCOPY --from=factory-tools /a /b\n", "COPY --from=factory/scanners:1 /a /b\n"]) assert.deepEqual(build(text), before, text);
  for (const text of ["FROM a\nCOPY --from=factory help /help\n", "COPY --chmod=755 --from=factory help /help\n", "RUN --mount=type=bind,from=factory,target=/f cp /f/help /help\n"]) assert.deepEqual(build(text), now, text);
});

const docker = (...a: string[]) => execFileSync("docker", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(), built = { skip: has(["buildx", "version"]) && has(["info"]) ? false : "needs Docker with BuildKit", timeout: 60_000 };
const AGENT = "name: t\nlimits: { repair_rounds: 0, max_cost_usd: 1, context_chars: 100 }\nagent: { harness: claude-code, model: claude-sonnet-5-6, budget_usd: 1, minutes: 5 }\npipelines: { onboard: [survey] }\n";
/** A factory folder with one product whose code is in the folder "shop" beside it. Images are made from nothing, so that none has to be there. */
function folder(dockerfile: string, product = (code: string, image: string) => `survey: { repositories: ["${code}"], image: "${image}" }`) {
  const dir = mkdtempSync(path.join(tmpdir(), "factory-images-")), code = path.join(dir, "shop"), root = path.join(dir, "root"), image = `factory-test/shop:${path.basename(dir).toLowerCase()}`, home = new Home(path.join(dir, "home")), said: string[] = [];
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { cwd: code, stdio: "ignore" });
  put(code, { "list.json": "of the product\n", helper: "of the product\n" }); git("init", "-q", "-b", "main"); git("add", "."); git("commit", "-qm", "x");
  put(root, { "factory.yaml": AGENT, "stages/survey.yaml": readFileSync(path.join(import.meta.dirname, "../examples/stages/survey.yaml"), "utf8"), "roles/surveyor.md": "You map.\n", "products/shop.yaml": `id: shop\ntitle: Shop\norigin: existing\n${product(code, image)}\n`, "images/shop.Dockerfile": dockerfile, "images/helper": "of the factory\n" });
  return { dir, code, root, image, home, said, up: () => buildImages(home, root, loadDefinition(root).definition, (l) => said.push(l)), clean: () => { if (has(["image", "inspect", image])) docker("image", "rm", image); } };
}

test("the image of a product that nobody has mapped yet holds its own files and a helper of the factory", built, async () => {
  // "helper" is in both folders, and the factory's one is asked for by name.
  const f = folder("FROM scratch\nCOPY list.json /list\nCOPY --from=factory helper /helper\n"); let box = "";
  try {
    assert.deepEqual([await f.up(), await f.up()], [{}, {}]); assert.equal(f.said.length, 1, "an image that is there is not built again");
    box = docker("create", f.image, "none"); docker("cp", `${box}:/list`, path.join(f.dir, "list")); docker("cp", `${box}:/helper`, path.join(f.dir, "helper"));
    assert.deepEqual(["list", "helper"].map((x) => readFileSync(path.join(f.dir, x), "utf8")), ["of the product\n", "of the factory\n"]);
  } finally { if (box) docker("rm", box); f.clean(); }
});

test("an unmapped product without an image stops nothing, says why without a secret, and is tried again", built, async () => {
  const f = folder("FROM scratch\nCOPY pretend-secret-0001 /x\n"); put(f.home.dir, { "secrets.env": "SOME_KEY=pretend-secret-0001\n" });
  try {
    const missing = await f.up(); assert.deepEqual(Object.keys(missing), ["shop"]); assert.ok(missing.shop!.startsWith(`${f.image}: `)); assert.match(missing.shop!, /\[hidden\].*not found/); assert.ok(!/pretend-secret|\n/.test(missing.shop!), missing.shop);
    assert.match(f.said.at(-1)!, /^Warning: there is no sandbox image for shop, so it cannot be mapped yet\. Everything else goes on\./); assert.ok(!f.said.join().includes("pretend-secret"));
    const d = loadDefinition(f.root).definition; assert.deepEqual(productImages(d), [], "an image that is not here cannot be given to a cluster");
    put(f.root, { "images/shop.Dockerfile": "FROM scratch\nCOPY list.json /x\n" }); assert.deepEqual(await f.up(), {}); assert.deepEqual(productImages(d), [f.image]);
  } finally { f.clean(); }
  const gone = folder("FROM scratch\nCOPY list.json /x\n", (code, image) => `survey: { repositories: ["${code}-gone"], image: "${image}" }`);
  put(gone.root, { "images/shop-gone.Dockerfile": "FROM scratch\n" }); assert.match((await gone.up()).shop!, /git clone: .*does not exist/);
});

test("a product that is in use still stops everything when its image cannot be made", built, async () => {
  const used = (code: string, image: string) => `components:\n  shop: { kind: web, repository: "${code}", image: "${image}" }`, f = folder("FROM scratch\nCOPY nothing /x\n", used);
  await assert.rejects(f.up(), /docker build failed/); assert.deepEqual(productImages(loadDefinition(f.root).definition), [f.image], "so a cluster asks for it, and says that it is missing");
  const gone = folder("FROM scratch\n", (code, image) => used(`${code}-gone`, image)); await assert.rejects(gone.up(), /does not exist/);
});
