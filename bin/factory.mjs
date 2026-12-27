#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { loadConfig, loadContract, listFeatureIds } from "../src/contract.mjs";
import { publicReport, runAcceptance } from "../src/accept.mjs";
import { reviewFeature } from "../src/outcome.mjs";
import { posthogClient } from "../src/posthog.mjs";
import { validateRoot } from "../src/validate.mjs";
import { FactoryError } from "../src/util.mjs";

const HELP = `factory <command>

  validate                              Check contracts, hidden scenarios and SuperPlane files
  accept --feature ID --base-url URL    Run a feature's hidden acceptance tests
         [--detail FILE]                Save how each test failed. Never share it with a building agent
  outcome [--feature ID] [--today DATE] Recommend keep, change or remove (reads POSTHOG_API_KEY)

  --root DIR   Folder with features/, scenarios/ and factory.config.yaml (default: this repository)

Exit codes: 0 passed, 1 not met, 2 could not run`;

const here = path.resolve(import.meta.dirname, "..");
try {
  const { values: o, positionals: [command] } = parseArgs({ allowPositionals: true, options: { root: { type: "string" }, feature: { type: "string" }, "base-url": { type: "string" }, detail: { type: "string" }, today: { type: "string" }, help: { type: "boolean", short: "h" } } });
  const root = path.resolve(o.root ?? here);
  if (o.help || !command) console.log(HELP);
  else if (command === "validate") {
    const { errors, notes, features } = validateRoot(root);
    for (const n of notes) console.log(`note   ${n}`);
    for (const e of errors) console.error(`error  ${e}`);
    console.log(errors.length ? `${errors.length} problem(s)` : `OK: ${features} feature(s)`);
    process.exitCode = errors.length ? 1 : 0;
  } else if (command === "accept") {
    if (!o.feature || !o["base-url"]) throw new FactoryError("accept needs --feature and --base-url");
    const report = await runAcceptance({ root, contract: loadContract(root, o.feature), baseUrl: o["base-url"], allowedHosts: loadConfig(root).preview.allowed_hosts, env: process.env });
    if (o.detail) writeFileSync(o.detail, JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
    console.log(publicReport(report).markdown);
    process.exitCode = report.passed ? 0 : 1;
  } else if (command === "outcome") {
    const { posthog } = loadConfig(root);
    let client;
    const query = (...a) => (client ??= posthogClient({ host: posthog.host, projectId: posthog.project_id, apiKey: process.env.POSTHOG_API_KEY }))(...a);
    for (const id of o.feature ? [o.feature] : listFeatureIds(root)) {
      const r = await reviewFeature(loadContract(root, id), { today: o.today ?? new Date().toISOString().slice(0, 10), query });
      console.log(`${id}: ${r.recommendation ? `${r.recommendation.result}. ${r.recommendation.reason}` : r.reason}`);
    }
  } else throw new FactoryError(`Unknown command "${command}"\n\n${HELP}`);
} catch (error) {
  console.error(error instanceof FactoryError || error.code?.startsWith?.("ERR_PARSE_ARGS") ? error.message : error);
  process.exitCode = 2;
}
