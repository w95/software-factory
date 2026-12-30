import { flowOf, priceOf, timeOf } from "./flows.ts";
import type { Choice, World } from "./store.ts";
import type { Message } from "./types.ts";

const has = (text: string, words: RegExp) => words.test(text.toLowerCase());
/** Which flow fits a request. Short and clear work gets the short one. */
export const guess = (text: string) => (has(text, /\bwhy\b|research|find out|new product/) ? "full" : has(text, /\bfix\b|bug|error|broken|crash|wrong|fails?\b/) ? "fault" : has(text, /packages?|upgrade|new versions/) ? "upkeep" : has(text, /\b(rename|colou?r|text|label|sort|button|typo|small)\b/) ? "change" : "feature");

/** Stands in for the model. The preview is not connected to one. */
export function reply(text: string, { product, flow }: Choice, world: World): Omit<Message, "from"> {
  if (!flow && has(text, /cost|spend|spent|budget|money|expensive/)) return { text: "You are inside the limit for December. Building takes the largest part, and changes to the shop cost more because they touch several services.", parts: [{ kind: "money" }, { kind: "link", to: "metrics/money", title: "Money", text: "Every model call with its price and result" }] };
  if (!flow && has(text, /wait|status|how is|going on|what.*(today|now)|anything new/)) { const n = world.runs.filter((r) => r.question).length; return { text: n ? `${n === 1 ? "One thing waits" : `${n} things wait`} for you. The oldest ones come first.` : "Nothing waits for you. The rest runs by itself.", parts: [{ kind: "waiting" }] }; }
  if (!flow && has(text, /\bflow|stages?\b|\bskip\b|approval/)) return { text: "You can change that in the flow designer. Every change becomes a pull request for the factory’s files, and runs that already work keep their flow.", parts: [{ kind: "link", to: "flows/change", title: "Small change", text: "Open this flow in the designer" }, { kind: "link", to: "flows", title: "All flows", text: "Five ways through the factory" }] };
  if (!flow && has(text, /new (product|project|app)|from scratch/)) return { text: "Then let us give it a project first. It holds the goal, the budget and the repositories. The first run builds the thinnest version that works from end to end.", parts: [{ kind: "link", to: "projects/new", title: "Add a project", text: "Four short questions" }] };
  const id = flow ?? guess(text), f = flowOf(id), where = world.projects.find((p) => p.id === product)!, asks = f.steps.filter((s) => s.ask === "always").length;
  return {
    text: `I would take the flow “${f.title}” for this. It costs about $${priceOf(f.steps).toFixed(2)}, takes around ${Math.round(timeOf(f.steps) / 30) / 2} hours of work, and asks you ${asks} times. Nothing starts before you say so.`,
    parts: [{ kind: "read", calls: [{ name: "project.read", summary: `The goal and the roadmap of ${where.title}`, ms: 300 }, { name: "code.search", summary: `The parts of ${where.components.length === 1 ? "the app" : `${where.components.length} services`} it touches`, ms: 1100 }] }, { kind: "offer", request: text, product, flow: id }],
  };
}
