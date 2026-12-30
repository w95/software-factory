import { STAGE_NAME, type Flow, type Run, type Stage, type Step } from "./types.ts";

type Rest = Omit<Step, "id" | "name">;
/** What each stage looks like before anybody changes it. Costs and times are averages of made-up runs. */
export const STEP: Record<Stage, Rest> = {
  research: { role: "Researcher", model: "Sonnet 5.6", makes: "Ranked problems, a source for each claim", budget: 1.5, cost: 0.4, minutes: 20, ask: "always", gates: [{ name: "Every source opens", level: "block" }] },
  define: { role: "Analyst", model: "Sonnet 5.6", makes: "Goal, success measure and hidden tests", budget: 1, cost: 0.24, minutes: 12, ask: "always", gates: [{ name: "Hidden tests notice the change", level: "overridable" }] },
  design: { role: "Designer", model: "Opus 5.6", makes: "Every screen in every state, a prototype", budget: 2, cost: 0.55, minutes: 25, ask: "always", gates: [{ name: "All states are drawn", level: "warn" }, { name: "Readable for everyone", level: "overridable" }] },
  plan: { role: "Planner", model: "Opus 5.6", makes: "Phases and tasks in a safe order", budget: 1, cost: 0.2, minutes: 8, ask: "always", gates: [{ name: "Safe order", level: "block" }, { name: "New packages exist", level: "block" }] },
  build: { role: "Builder", model: "Sonnet 5.6", makes: "A change with its tests", budget: 3, cost: 1.1, minutes: 35, ask: "never", each: true, effect: "Opens a pull request", gates: [{ name: "Tests", level: "block" }, { name: "Security scan", level: "overridable" }, { name: "Second agent", level: "warn" }] },
  verify: { role: "No agent", model: "", makes: "Results of the hidden tests, screenshots", budget: 0, cost: 0, minutes: 10, ask: "always", effect: "Merges this exact version", gates: [{ name: "Hidden tests", level: "overridable" }, { name: "Same as the design", level: "warn" }, { name: "CI on the pull request", level: "block" }] },
  release: { role: "No agent", model: "", makes: "One in ten people first, then everyone", budget: 0, cost: 0, minutes: 30, ask: "risky", effect: "Opens it, or goes back", gates: [{ name: "The right version is live", level: "block" }, { name: "No more errors than before", level: "block" }] },
  operate: { role: "Watcher", model: "Sonnet 5.6", makes: "The cause, and a test that shows the fault", budget: 1, cost: 0.3, minutes: 15, ask: "never", gates: [{ name: "The fault can be repeated", level: "overridable" }] },
  learn: { role: "Measurer", model: "Haiku 5.5", makes: "Real use next to the goal", budget: 0.5, cost: 0.07, minutes: 3, ask: "always", gates: [{ name: "Enough visitors to tell", level: "warn" }] },
};
export const step = (s: Stage, more: Partial<Step> = {}): Step => ({ id: s, name: STAGE_NAME[s], ...structuredClone(STEP[s]), ...more });
const steps = (...s: Stage[]) => s.map((x) => step(x));

export const FLOWS: Flow[] = [
  { id: "full", title: "From idea to result", about: "For a new product or a large feature. Starts with the problem.", icon: "orbit", starts: ["You ask in the chat", "A new project"], steps: steps("research", "define", "design", "plan", "build", "verify", "release", "operate", "learn") },
  { id: "feature", title: "Feature", about: "You know what you want, and people will see it.", icon: "products", starts: ["You ask in the chat", "GitHub issue with the label “feature”"], steps: steps("define", "design", "plan", "build", "verify", "release", "learn") },
  { id: "change", title: "Small change", about: "The shortest way for something clear and small.", icon: "bolt", starts: ["You ask in the chat", "GitHub issue with the label “small”"], steps: steps("define", "plan", "build", "verify", "release") },
  { id: "fault", title: "Fix a fault", about: "Something broke in the live product.", icon: "alert", starts: ["Error tracker", "You ask in the chat"], steps: [step("operate"), step("plan", { ask: "risky" }), step("build"), step("verify"), step("release")] },
  { id: "upkeep", title: "Upkeep", about: "New versions of packages, each Monday morning.", icon: "hand", starts: ["Every Monday at 6:00"], steps: [step("plan", { model: "Haiku 5.5", cost: 0.05, budget: 0.5 }), step("build", { cost: 0.4, budget: 1 }), step("verify"), step("release")] },
];
export const flowOf = (id = "change") => FLOWS.find((f) => f.id === id)!;
export const stagesOf = (id?: string) => (flowOf(id) ?? flowOf()).steps.map((s) => s.id);
/** The way of one run. It keeps the stages it started with. */
export const pathOf = (r: Run) => r.path ?? stagesOf(r.flow);

export const priceOf = (f: Step[]) => f.reduce((n, s) => n + s.cost, 0);
export const timeOf = (f: Step[]) => f.reduce((n, s) => n + s.minutes, 0);

export interface Problem { text: string; stops: boolean }
/** Rules a flow cannot break, and things worth a second look. */
export function check(list: Step[]): Problem[] {
  const at = (s: Stage) => list.findIndex((x) => x.id === s), out: Problem[] = [], bad = (text: string) => out.push({ text, stops: true }), look = (text: string) => out.push({ text, stops: false });
  const before = (a: Stage, b: Stage, text: string) => { if (at(a) >= 0 && at(b) >= 0 && at(a) > at(b)) bad(text); };
  if (at("build") >= 0 && at("verify") < 0) bad("Build needs Verify. Nothing may be merged without a check.");
  if (at("build") < 0 && at("verify") >= 0) bad("Verify has nothing to check without Build.");
  if (at("release") >= 0 && at("verify") < 0) bad("Release needs Verify before it.");
  before("build", "verify", "Verify must come after Build.");
  before("verify", "release", "Release must come after Verify.");
  before("plan", "build", "Plan must come before Build.");
  before("define", "plan", "Define must come before Plan.");
  before("release", "learn", "Learn must come after Release, because it measures real use.");
  if (at("build") >= 0 && at("define") < 0 && at("operate") < 0) look("Without Define there are no hidden tests for this work.");
  const v = list[at("verify")];
  if (v?.ask === "never") look("Nobody looks at a change before it is merged.");
  if (v && !v.gates.some((g) => g.name === "Hidden tests" && g.level !== "record")) look("A failed hidden test would not stop a change.");
  return out;
}

const ASK = { always: "always", risky: "risky-only", never: "never" } as const;
/** The same flow as the file that a pull request would change. */
export const fileOf = (f: Flow) => [`id: ${f.id}`, `title: ${f.title}`, "starts:", ...f.starts.map((s) => `  - ${s}`), "stages:", ...f.steps.flatMap((s) => [`  - id: ${s.id}`, ...(s.model ? [`    role: ${s.role.toLowerCase()}`, `    model: ${s.model.toLowerCase().replaceAll(" ", "-").replace(".", "-")}`, `    budget_usd: ${s.budget}`] : []), ...(s.each ? ["    per: component"] : []), `    approval: ${ASK[s.ask]}`, "    gates:", ...s.gates.map((g) => `      - { check: ${g.name.toLowerCase().replace(/\W+/g, "-")}, level: ${g.level} }`)])].join("\n");
