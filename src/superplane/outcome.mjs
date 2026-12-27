// Runs inside a SuperPlane JavaScript step, once a day.
import { listFeatureIds, loadConfig, loadContract } from "../contract.mjs";
import { reviewFeature, reviewTask } from "../outcome.mjs";
import { posthogClient } from "../posthog.mjs";

export async function outcomeRun({ sdk, root, env = process.env, today = new Date().toISOString().slice(0, 10), log = console.log, query }) {
  const config = loadConfig(root);
  const failures = [];
  const opened = [];
  for (const id of listFeatureIds(root)) {
    try {
      const contract = loadContract(root, id);
      const review = await reviewFeature(contract, {
        today,
        query: (...args) => (query ??= posthogClient({ host: config.posthog.host, projectId: config.posthog.project_id, apiKey: env.POSTHOG_API_KEY }))(...args),
      });
      if (!review.due) { log(`${id}: ${review.reason}`); continue; }
      const origin = `https://github.com/${env.FACTORY_REPO ?? "factory/factory"}/blob/main/features/${id}.yaml?review=${contract.released_at}`;
      const task = await sdk.tasks.create({ ...reviewTask(contract, review), origin });
      log(`${id}: ${review.recommendation.result}. ${task.created ? "Opened" : "Already open as"} ${task.key}`);
      opened.push({ id, result: review.recommendation.result, created: task.created });
    } catch (error) {
      failures.push(`${id}: ${error.message}`); // one broken contract must not hide the others
    }
  }
  if (failures.length) throw new Error(`Some reviews failed:\n${failures.join("\n")}`);
  return opened;
}
