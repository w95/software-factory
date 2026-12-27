// Runs inside a SuperPlane JavaScript step on a task in Verify.
import { featureFromDescription, loadConfig, loadContract } from "../contract.mjs";
import { publicReport, runAcceptance, waitForVersion } from "../accept.mjs";
import { FactoryError } from "../util.mjs";

export const CONTEXT = "factory/acceptance";
export const PREVIEW_KEY = "preview-environment";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** `sdk` is SuperPlane's client. The commit status is what blocks the merge. */
export async function acceptanceRun({ sdk, root, env = process.env, log = console.log, pollMs = 10_000 }) {
  const config = loadConfig(root);
  const task = await sdk.tasks.getCurrent();
  if (!task) throw new FactoryError("This automation must run on a task");
  const open = task.pull_requests.filter((p) => p.state === "open" && p.head_sha);
  if (open.length === 0) { log("No open pull request yet; nothing to test."); return { state: "skipped" }; }

  const status = async (pr, state, description) => sdk.github.publishCommitStatus({ repository: pr.repository, sha: pr.head_sha, state, context: CONTEXT, description: description.slice(0, 140) });
  const finish = async (state, score, max, level, reason, prs = open) => {
    await sdk.checks.add({ checks: [{ key: "factory-acceptance", name: "Acceptance", score, max_score: max, level, reason }] });
    for (const pr of prs) await status(pr, state, reason);
    log(reason);
    return { state, reason };
  };

  try {
    const id = featureFromDescription(task.description);
    if (id === null) return await finish("failure", 0, 1, "critical", 'Add "Factory-Feature: <id>" to the task, or "Factory-Feature: none" for work without a contract.');
    if (id === "none") return await finish("success", 0, 1, "caution", "No contract: a person marked this task as Factory-Feature: none.");
    const contract = loadContract(root, id);
    const prs = open.filter((p) => p.repository.toLowerCase() === contract.repository.toLowerCase());
    if (prs.length !== 1) return await finish("failure", 0, 1, "critical", `Expected one open pull request in ${contract.repository}, found ${prs.length}.`);
    const [pr] = prs;
    await status(pr, "pending", "Waiting for the preview");

    const deadline = Date.now() + config.preview.wait_minutes * 60_000;
    let url;
    for (;;) {
      const { artifacts } = await sdk.artifacts.list({ type: "link" });
      url = artifacts.find((a) => a.key === PREVIEW_KEY)?.url;
      if (url || Date.now() + pollMs > deadline) break;
      await sleep(pollMs);
    }
    if (!url) return await finish("failure", 0, 1, "critical", "No preview was deployed in time.", prs);
    const target = { baseUrl: url, allowedHosts: config.preview.allowed_hosts };
    if (config.preview.version_path !== null) {
      const fresh = await waitForVersion({ ...target, versionPath: config.preview.version_path, sha: pr.head_sha, deadline, pollMs });
      if (!fresh) return await finish("failure", 0, 1, "critical", `The preview never reported commit ${pr.head_sha.slice(0, 8)}.`, prs);
    }
    const report = publicReport(await runAcceptance({ root, contract, ...target, env }));
    await sdk.artifacts.add({ type: "markdown", key: "factory-acceptance", title: "Acceptance report", body: report.markdown });
    const manual = report.manual.length ? ` Check by hand: ${report.manual.join(", ")}.` : "";
    return report.passed
      ? await finish("success", report.met, Math.max(report.total, 1), report.manual.length ? "caution" : "positive", `${report.met} of ${report.total} criteria met.${manual}`, prs)
      : await finish("failure", report.met, report.total, "critical", `Not met: ${report.unmet.join(", ")}.${manual}`, prs);
  } catch (error) {
    // Never leave an old green status in place, and never print test detail into the run log.
    for (const pr of open) await status(pr, "error", "Acceptance could not run. See the factory repository.").catch(() => {});
    throw error instanceof FactoryError ? new FactoryError("Acceptance could not run. Run `factory validate` in the factory repository.") : new Error("Acceptance could not run.");
  }
}
