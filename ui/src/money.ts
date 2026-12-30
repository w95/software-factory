import { NOW } from "./data.ts";
import type { Run, Stage } from "./types.ts";

export type CallResult = "passed" | "repaired" | "failed" | "cut off" | "open";
export interface Line { id: string; at: string; run: string; title: string; product: string; stage: Stage; role: string; model: string; input: number; cached: number; output: number; seconds: number; counted: number; charged: number; result: CallResult }

const WHO: Partial<Record<Stage, [string, string, number][]>> = {
  research: [["Researcher", "Sonnet 5.6", 1]], define: [["Analyst", "Sonnet 5.6", 1]], design: [["Designer", "Opus 5.6", 1]], plan: [["Planner", "Opus 5.6", 1]],
  build: [["Builder", "Sonnet 5.6", 0.62], ["Reviewer", "GLM 5.4", 0.38]], operate: [["Watcher", "Sonnet 5.6", 1]], learn: [["Measurer", "Haiku 5.5", 1]],
};
/** Splits what each stage cost into single model calls, always in the same way, so that every sum on the page agrees. */
export function ledger(runs: Run[]): Line[] {
  const out: Line[] = [];
  for (const r of runs) {
    let seed = Number(r.id.slice(4)) * 7919, n = 0; const dice = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (const [stage, cost] of Object.entries(r.costs) as [Stage, number][]) for (const [role, model, share] of WHO[stage] ?? []) {
      const calls = Math.max(1, Math.round((cost * share) / 0.09)), weights = Array.from({ length: calls }, () => 0.5 + dice()), all = weights.reduce((a, b) => a + b, 0);
      weights.forEach((w, i) => {
        const usd = (cost * share * w) / all, last = i === calls - 1, off = dice() > 0.94;
        out.push({ id: `${r.id}-${n}`, at: new Date(Math.min(+new Date(NOW), +new Date(r.started) + (4 + n * 2.6) * 60_000)).toISOString(), run: r.id, title: r.title, product: r.product, stage, role, model, input: Math.round(usd * 260_000), cached: Math.round(usd * 260_000 * (0.8 + dice() * 0.14)), output: Math.round(usd * 14_000), seconds: Math.round(6 + dice() * 50), counted: usd, charged: off ? usd * 1.08 : usd, result: r.state === "failed" && last ? "cut off" : r.state === "stopped" ? "failed" : !r.ended && !r.merged && stage === r.stage ? "open" : (r.repairs ?? 0) > 0 && stage === "build" && role === "Builder" && i < calls / 3 ? "repaired" : "passed" });
        n++;
      });
    }
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

export const ADVICE = [
  { task: "Small change, one service", now: "Sonnet 5.6", next: "Haiku 5.5", proof: "Passed on the first try 18 of 20 times", saves: 0.31, ready: true },
  { task: "Review of a small change", now: "GLM 5.4", next: "Haiku 5.5", proof: "Found the same faults in 21 of 22 old changes", saves: 0.22, ready: true },
  { task: "Several services at once", now: "Sonnet 5.6", next: "Opus 5.6", proof: "Only 7 finished tasks. It needs 20 to tell", saves: 0, ready: false },
];
/** Counts that would come from the factory's log. */
export const GATES = [
  { name: "Tests", ran: 46, stopped: 9, unsure: 0, override: 0, right: 9 }, { name: "Hidden tests", ran: 31, stopped: 6, unsure: 0, override: 0, right: 6 }, { name: "Second agent", ran: 31, stopped: 5, unsure: 1, override: 1, right: 4 },
  { name: "CI on the pull request", ran: 24, stopped: 3, unsure: 0, override: 0, right: 3 }, { name: "Security scan", ran: 31, stopped: 1, unsure: 2, override: 1, right: 1 }, { name: "Same as the design", ran: 8, stopped: 1, unsure: 0, override: 0, right: 1 },
];
export const ESCAPED = [
  { title: "A payment is sometimes taken twice", product: "shop", found: "Error tracker, 30 December", run: "run-1043", state: "The watcher works on it" },
  { title: "A gift message lost its line breaks", product: "shop", found: "Support, 9 December", state: "Fixed after 3 h. The hidden tests now cover it" },
];
export const VERDICTS = [
  { title: "Pin a note to the top", product: "notes", run: "run-1038", metric: "People who pin a note", before: "0%", goal: "20%", now: "33%", verdict: "Keep", cost: 0.74 },
  { title: "Discount codes with an end date", product: "shop", run: "run-1034", metric: "Mails about old codes in a week", before: "12", goal: "4", now: "3", verdict: "Keep", cost: 2.78 },
  { title: "Reminders for a note", product: "notes", run: "run-1045", metric: "People who set a reminder", before: "0%", goal: "15%", now: "8%", verdict: "Waits for you", cost: 1.54 },
  { title: "Warn before leaving the basket", product: "shop", run: "run-1030", metric: "Baskets that become an order", before: "28%", goal: "31%", now: "28%", verdict: "Remove", cost: 1.7 },
];
