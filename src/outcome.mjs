import { reviewDate } from "./contract.mjs";
import { fillQuery } from "./posthog.mjs";

/** Is this feature due for a decision? */
export function reviewState(contract, today) {
  if (contract.status !== "live") return { due: false, reason: `status is ${contract.status}` };
  if (contract.decision) return { due: false, reason: `decided: ${contract.decision.result} on ${contract.decision.on}` };
  const on = reviewDate(contract);
  return today < on ? { due: false, reason: `review due ${on}` } : { due: true, reason: `review was due ${on}` };
}

const round = (n) => Math.round(n * 1000) / 1000;

/**
 * Recommends keep, change, remove, or inconclusive. Fixed rules, no model: the same numbers
 * always give the same answer. A person makes the decision.
 */
export function recommend(contract, { metric, guardrails }) {
  const m = contract.outcome.metric;
  const broken = guardrails.filter((g) => g.value !== null && ((g.max !== undefined && g.value > g.max) || (g.min !== undefined && g.value < g.min)));
  if (broken.length) {
    return { result: "remove", reason: `Guardrail broken: ${broken.map((g) => `${g.name} is ${round(g.value)}, limit ${g.max ?? g.min}`).join("; ")}.` };
  }
  const blind = guardrails.filter((g) => g.value === null);
  if (blind.length) return { result: "inconclusive", reason: `No data for guardrail: ${blind.map((g) => g.name).join(", ")}.` };
  if (metric.value === null || (metric.sample ?? 0) < m.min_sample) {
    return { result: "inconclusive", reason: `Only ${metric.sample ?? 0} samples; ${m.min_sample} are needed.` };
  }
  const progress = (metric.value - m.baseline) / (m.target - m.baseline);
  const share = `${Math.round(progress * 100)}% of the way from ${m.baseline} to ${m.target}`;
  if (progress >= 1) return { result: "keep", reason: `Target met: ${m.name} is ${round(metric.value)}.`, progress };
  if (progress >= (m.change_at ?? 0.25)) return { result: "change", reason: `${m.name} is ${round(metric.value)}, ${share}.`, progress };
  return { result: "remove", reason: `${m.name} is ${round(metric.value)}, ${share}.`, progress };
}

export async function reviewFeature(contract, { today, query }) {
  const state = reviewState(contract, today);
  if (!state.due) return { feature: contract.id, ...state };
  const dates = { released_at: contract.released_at, review_date: reviewDate(contract) };
  const run = (item) => query(fillQuery(item.query, dates), `factory ${contract.id}: ${item.name}`);
  const metric = await run(contract.outcome.metric);
  const guardrails = [];
  for (const g of contract.outcome.guardrails ?? []) guardrails.push({ name: g.name, max: g.max, min: g.min, value: (await run(g)).value });
  return { feature: contract.id, ...state, metric, guardrails, recommendation: recommend(contract, { metric, guardrails }) };
}

export function reviewTask(contract, review) {
  const m = contract.outcome.metric;
  const r = review.recommendation;
  const show = (v) => (v === null ? "no data" : round(v));
  const lines = [
    `**Recommendation: ${r.result}.** ${r.reason}`, "",
    `Goal: ${contract.outcome.goal}`, "",
    "| Measure | Result | Wanted |", "| --- | --- | --- |",
    `| ${m.name} | ${show(review.metric.value)} (${review.metric.sample ?? 0} samples) | ${m.target} (was ${m.baseline}) |`,
    ...review.guardrails.map((g) => `| ${g.name} | ${show(g.value)} | ${g.max !== undefined ? `at most ${g.max}` : `at least ${g.min}`} |`), "",
    `Measured from ${contract.released_at} up to ${reviewDate(contract)}. This compares before with after, so other causes are possible. Run an experiment if the decision is expensive.`, "",
    "**To close this:** a person decides, then records it in the factory repository. Until then this review comes back each day.", "",
    "```yaml", `# features/${contract.id}.yaml`, "decision:", `  result: ${r.result === "inconclusive" ? "keep  # or change, or remove" : r.result}`, "  on: YYYY-MM-DD", "  by: your name", "  note: why", "```", "",
    "Factory-Feature: none",
  ];
  return { title: `Decide: keep, change or remove "${contract.title}"`, description: lines.join("\n") };
}
