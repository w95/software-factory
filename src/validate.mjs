import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { listFeatureIds, loadConfig, loadContract } from "./contract.mjs";
import { coverageErrors, loadScenarios } from "./scenario.mjs";
import { readYaml } from "./util.mjs";

/** Checks contracts, scenarios and that every SuperPlane file the manifest names exists. */
export function validateRoot(root) {
  const errors = [], notes = [];
  const attempt = (fn) => { try { return fn(); } catch (e) { errors.push(e.message); } };
  const config = attempt(() => loadConfig(root));
  if (config?.preview.allowed_hosts.some((h) => h.endsWith("example.com"))) notes.push("factory.config.yaml: preview.allowed_hosts is still the placeholder");
  if (config?.posthog.project_id === "REPLACE_ME") notes.push("factory.config.yaml: posthog.project_id is still the placeholder");
  const ids = listFeatureIds(root);
  for (const id of ids) attempt(() => {
    const c = loadContract(root, id);
    const gaps = coverageErrors(c, loadScenarios(root, id));
    if (gaps.length) (c.status === "planned" ? notes : errors).push(`${id}: ${gaps.join("; ")}`);
  });
  const dir = path.join(root, "scenarios");
  if (existsSync(dir)) for (const d of readdirSync(dir, { withFileTypes: true })) if (d.isDirectory() && !ids.includes(d.name)) errors.push(`scenarios/${d.name}: no matching feature`);
  const manifest = path.join(root, ".superplane", "main.yml");
  if (existsSync(manifest)) attempt(() => {
    for (const stage of readYaml(manifest).stages) for (const a of stage.automations ?? []) {
      if (!a.uses.startsWith("@") && !existsSync(path.join(root, ".superplane", a.uses))) errors.push(`.superplane/main.yml: ${a.uses} does not exist`);
    }
  });
  return { errors, notes, features: ids.length };
}
