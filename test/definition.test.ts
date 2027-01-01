import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parse } from "yaml";
import { loadDefinition, warningsOf } from "../src/engine/definition.ts";
import { unsafeOrder, waves } from "../src/engine/system.ts";
import { Home } from "../src/runner/home.ts";
import { ownKeys, writeLiteLLM } from "../src/runner/litellm.ts";

const examples = path.resolve(import.meta.dirname, "../examples");
const { definition: d, version } = loadDefinition(examples);
const shop = d.products.shop!;
const change = (component: string, contracts = {}, adopts: string[] = []) => ({ component, task: "t", contracts, adopts });

test("the same folder always has the same version, and any change gives a new one", () => {
  assert.equal(loadDefinition(examples).version, version);
  const dir = mkdtempSync(path.join(tmpdir(), "factory-")); cpSync(examples, dir, { recursive: true });
  assert.equal(loadDefinition(dir).version, version);
  writeFileSync(path.join(dir, "roles/builder.md"), "Do something else");
  assert.notEqual(loadDefinition(dir).version, version);
});
test("hidden scenarios are not part of what the engine loads", () => {
  assert.ok(!JSON.stringify(d).includes("ACCEPTANCE_USER_TOKEN"));
});
test("mistakes in the folder are errors", () => {
  const broken = (file: string, from: string, to: string, message: RegExp) => {
    const dir = mkdtempSync(path.join(tmpdir(), "factory-")); cpSync(examples, dir, { recursive: true });
    const f = path.join(dir, file), text = readFileSync(f, "utf8"); assert.ok(text.includes(from), from);
    writeFileSync(f, text.replace(from, to)); assert.throws(() => loadDefinition(dir), message);
  };
  broken("stages/build.yaml", "level: block", "level: blok", /use one of/);
  broken("stages/build.yaml", "gates:", "gaets:", /unknown field "gaets"/);
  broken("stages/build.yaml", "role: builder", "role: bilder", /no role file/);
  broken("stages/build.yaml", "gates:", "gates:\n  - { id: review, check: review, level: block }", /a review needs a role/);
  broken("stages/build.yaml", "gates:", "gates:\n  - { id: review, check: review, role: nobody, level: block }", /no role file roles\/nobody.md/);
  broken("roles/researcher.md", "github.search_issues", "github.create_issue", /"github.create_issue" is not listed in tools.yaml/);
  broken("factory.yaml", "harness: claude-code", "harness: claude-cod", /harness: use one of/);
  broken("products/notes.yaml", "{ secret: true, test:", "{ secret: true, value:", /a secret has only a name here/);
  broken("products/notes.yaml", "DATABASE_URL", "VITE_DATABASE_URL", /sent to the browser/);
  broken("products/notes.yaml", "LOG_LEVEL: { value: debug,", "LOG_LEVEL: {", /give a value, or mark it as a secret/);
  broken("factory.yaml", "[plan, build, check, release]", "[build, check, release]", /needs an earlier stage that outputs a plan/);
  broken("factory.yaml", "[plan, build, check, release]", "[plan, check, build, release]", /not an earlier stage/);
  broken("products/shop.yaml", "uses: [public-api]", "uses: [pubic-api]", /nothing provides pubic-api/);
  broken("knowledge/shop/money-in-cents.md", "components: [payments, orders]", "components: [payment]", /no component "payment"/);
  broken("features/shared-notes.yaml", "product: notes", "product: nots", /no product "nots"/);
});
test("providers go first, and independent services go together", () => {
  assert.deepEqual(waves(shop, Object.keys(shop.components)), [["catalog", "payments"], ["orders"], ["gateway"], ["web"]]);
  assert.deepEqual(waves(shop, ["web", "payments"]), [["payments", "web"]]);
});
test("services that need each other share a wave", () => {
  const c = (provides: string[], uses: string[]) => ({ kind: "service" as const, repository: "r", path: ".", provides, uses, image: "", ci: "github" as const, reruns: 1, commands: {}, env: {} });
  const p = { id: "p", title: "", origin: "new" as const, merge: { by: "factory" as const, method: "squash" as const }, components: { a: c(["a"], ["b"]), b: c(["b"], ["a"]), z: c([], ["a"]) } };
  assert.deepEqual(waves(p, ["a", "b", "z"]), [["a", "b"], ["z"]]);
});
test("a breaking change needs three moves", () => {
  const add = { name: "", changes: [change("payments", { "payments-api": "additive" })] };
  const move = { name: "", changes: [change("orders", {}, ["payments-api"])] };
  const remove = { name: "", changes: [change("payments", { "payments-api": "breaking" })] };
  assert.deepEqual(unsafeOrder(shop, [add, move, remove]), []);
  assert.equal(unsafeOrder(shop, [remove]).length, 1);
  assert.match(unsafeOrder(shop, [add, remove])[0]!, /orders must move/);
  assert.equal(unsafeOrder(shop, [move, add, remove]).length, 1);
  assert.equal(unsafeOrder(shop, [{ name: "", changes: [...add.changes, ...move.changes] }, remove]).length, 1);
  const web = { name: "", changes: [change("catalog", { "catalog-api": "additive" })] }, late = { name: "", changes: [change("catalog", { "catalog-api": "breaking" })] };
  assert.match(unsafeOrder(shop, [web, { name: "", changes: [change("orders", {}, ["catalog-api"])] }, late])[0]!, /gateway must move/);
});

test("LiteLLM's settings name secrets, offer only approved tools, and use OpenRouter as the backup", () => {
  const home = new Home(mkdtempSync(path.join(tmpdir(), "factory-home-"))), tool = { description: "Approved", input_schema: { type: "object" } };
  home.prepare(); writeFileSync(home.at("vault.kind"), "file"); writeFileSync(home.at("secrets.env"), "ANTHROPIC_API_KEY=value-1\nOPENROUTER_API_KEY=value-2\nREAD=value-3\n");
  const tools = { github: { url: "http://x/mcp", secret: "READ", read: ["look", "new_one"] }, other: { url: "http://y/mcp", secret: "GONE", read: ["look"] } } as any;
  const { missing, names } = writeLiteLLM(home, tools, { github: { look: tool, not_listed: tool } }, { monthUsd: 9 });
  const text = readFileSync(home.at("gateway", "litellm.yaml"), "utf8"), c = parse(text);
  assert.doesNotMatch(text, /value-\d/); assert.deepEqual(missing, ["GONE"]); assert.deepEqual(names, ["ANTHROPIC_API_KEY", "OPENROUTER_API_KEY", "READ"]);
  assert.deepEqual(Object.keys(c.mcp_servers), ["github"]); assert.deepEqual(c.mcp_servers.github.allowed_tools, ["look"]); assert.deepEqual(c.mcp_servers.github.pinned_tools, { look: tool });
  const ways = (m: string) => c.model_list.filter((x: any) => x.model_name === m).map((x: any) => [x.litellm_params.order, x.litellm_params.litellm_credential_name]);
  assert.deepEqual(ways("claude-sonnet-5-6"), [[1, "anthropic"], [2, "openrouter"]]); assert.deepEqual(ways("z-ai/glm-5.4"), [[1, "openrouter"]]);
  assert.deepEqual(c.credential_list.map((x: any) => [x.credential_name, x.credential_values]), [["anthropic", { api_key: "os.environ/ANTHROPIC_API_KEY" }], ["openrouter", { api_key: "os.environ/OPENROUTER_API_KEY", api_base: "https://openrouter.ai/api" }]]); assert.ok(c.credential_list.every((x: any) => x.credential_info.description));
  assert.ok(c.model_list.every((x: any) => x.litellm_params.model === x.model_name && x.litellm_params.custom_llm_provider === "anthropic" && !x.litellm_params.api_key && !x.litellm_params.api_base), "the maker's own name, and each key only once");
  const credentials = (secrets: string, anthropicUrl?: string) => { writeFileSync(home.at("secrets.env"), secrets); writeLiteLLM(home, {}, {}, { anthropicUrl }); const x = parse(readFileSync(home.at("gateway", "litellm.yaml"), "utf8")); const used = new Set(x.model_list.map((m: any) => m.litellm_params.litellm_credential_name)); assert.deepEqual([...used].sort(), x.credential_list.map((y: any) => y.credential_name).sort()); return x.credential_list.map((y: any) => [y.credential_name, y.credential_values.api_base ?? ""]); };
  assert.deepEqual(credentials("ANTHROPIC_API_KEY=a\n"), [["anthropic", ""]]); assert.deepEqual(credentials("OPENROUTER_API_KEY=o\n"), [["openrouter", "https://openrouter.ai/api"]]); assert.deepEqual(credentials("ANTHROPIC_API_KEY=a\n", "http://model:9000/v1"), [["anthropic", "http://model:9000"]]);
  assert.ok(c.model_list.every((x: any) => x.litellm_params.input_cost_per_token > 0 && x.litellm_params.cache_read_input_token_cost > 0), "a call without a price would escape the budget");
  assert.deepEqual(c.litellm_settings.callbacks, ["charged.handler", "reading.handler"]); assert.ok(existsSync(home.at("gateway", "charged.py")) && existsSync(home.at("gateway", "reading.py")), "LiteLLM does not start without it");
  assert.equal(c.general_settings.store_prompts_in_spend_logs, true); assert.equal(c.general_settings.store_model_in_db, false, "LiteLLM's page must not win over this file");
  assert.match(ownKeys(home).LITELLM_MASTER_KEY!, /^sk-[0-9a-f]{64}$/);
});

test("with the vault, an old key in the file is never used, and both are hidden in evidence", () => {
  const home = new Home(mkdtempSync(path.join(tmpdir(), "factory-home-"))); home.prepare();
  writeFileSync(home.at("secrets.env"), "ANTHROPIC_API_KEY=old-value-1\n"); assert.throws(() => home.secrets(), /not opened yet/, "the vault is the default");
  writeFileSync(home.at("vault.kind"), "file"); assert.equal(home.secrets().ANTHROPIC_API_KEY, "old-value-1");
  writeFileSync(home.at("vault.kind"), "openbao"); assert.throws(() => home.secrets(), /not opened yet/);
  home.opened = { ANTHROPIC_API_KEY: "new-value-1" }; assert.equal(home.secrets().ANTHROPIC_API_KEY, "new-value-1");
  assert.equal(home.blank("old-value-1 new-value-1"), "[hidden] [hidden]");
});
test("the settings for requests are checked, and the one who sorts them has no tools", () => {
  const linkding = path.resolve(import.meta.dirname, "../linkding"), { definition } = loadDefinition(linkding), at = "products/linkding.yaml", line = "requests: { github: [sissbruecker/linkding], sorter: sorter }";
  assert.deepEqual(definition.products.linkding!.requests, { github: ["sissbruecker/linkding"], sorter: "sorter" }); assert.deepEqual(definition.roles.sorter!.tools, []); assert.equal(d.products.shop!.requests, undefined);
  const broken = (file: string, from: string, to: string, message: RegExp) => {
    const dir = mkdtempSync(path.join(tmpdir(), "factory-")); cpSync(linkding, dir, { recursive: true });
    const f = path.join(dir, file), text = readFileSync(f, "utf8"); assert.ok(text.includes(from), from); writeFileSync(f, text.replace(from, to)); assert.throws(() => loadDefinition(dir), message);
  };
  for (const x of ["linkding", "a/b/c", "https://github.com/a/b", "a/..", "a/b repo:c/d"]) broken(at, line, `requests: { github: ["${x}"], sorter: sorter }`, /is not a name like owner\/repository/);
  broken(at, line, "requests: { github: [], sorter: sorter }", /name at least one repository/);
  broken(at, line, "requests: { github: [a/b, A/B], sorter: sorter }", /names a repository twice/);
  broken(at, line, "requests: { github: [a/b], sorter: nobody }", /no role file roles\/nobody.md/); broken(at, line, "requests: { github: [a/b] }", /no role file/);
  broken(at, line, "requests: { github: [a/b], sorter: researcher }", /researcher must have no tools/); broken(at, line, "requests: { github: [a/b], sorter: sorter, slack: x }", /unknown field "slack"/);
  broken("tools.yaml", "limit: repositories", "optional: true", /needs a server in tools.yaml with "limit: repositories" that reads list_issues/);
});
test("a file cannot say what strangers wrote", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "factory-")); cpSync(examples, dir, { recursive: true }); const f = path.join(dir, "features", readdirSync(path.join(dir, "features"))[0]!);
  writeFileSync(f, `${readFileSync(f, "utf8")}\noutside: ["x"]\n`); assert.throws(() => loadDefinition(dir), /"outside" comes from the factory itself/);
});
test("one person without a value that all others have is a warning, and nothing else is", () => {
  const of = (...names: string[]) => warningsOf({ products: { p: { id: "p", components: { app: { start: { values: Object.fromEntries(names.map((n) => [n, "x"])) } }, api: {} } } } } as never);
  const [w, ...more] = of("anna_token", "ben_token", "admin_token", "anna_password", "ben_password"); assert.deepEqual(more, []);
  assert.equal(w, "products/p.yaml app start.values: admin_password is missing. anna and ben have a password, admin does not. If that is on purpose, say so in start.about");
  assert.match(of("anna_token", "ben_token", "anna_password").join(), /ben_password is missing\. anna has a password, ben does not/); assert.match(of("new_user_token", "anna_token", "new_user_password").join(), /anna_password is missing/);
  for (const fine of [[], ["anna_token"], ["anna_token", "anna_password"], ["anna_token", "ben_token", "base_url", "port"], ["annaToken", "benToken", "annaPassword"], ["anna_token", "base_url"]]) assert.deepEqual(of(...fine), [], fine.join());
  assert.deepEqual(of("a_token", "b_token", "c_token", "a_password"), [], "when two lack it, it may be on purpose. The README says so");
  for (const folder of ["linkding", "demo", "examples"]) assert.deepEqual(warningsOf(loadDefinition(path.resolve(import.meta.dirname, "..", folder)).definition), [], folder);
});
test("validate prints the warning and still says that all is well", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "factory-")), file = path.join(dir, "products/linkding.yaml"), root = path.resolve(import.meta.dirname, ".."); cpSync(path.join(root, "linkding"), dir, { recursive: true });
  const text = readFileSync(file, "utf8"); assert.ok(text.includes(", admin_password: admin-password")); writeFileSync(file, text.replace(", admin_password: admin-password", ""));
  const r = spawnSync(process.execPath, [path.join(root, "src/cli.ts"), "validate", "--root", dir], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /^OK: [^\n]*\nWarning: products\/linkding\.yaml app start\.values: admin_password is missing/);
});
