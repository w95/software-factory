/** The whole life of a product. A flow uses some of these stages, in its own order. */
export const STAGES = ["research", "define", "design", "plan", "build", "verify", "release", "operate", "learn"] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_NAME: Record<Stage, string> = { research: "Research", define: "Define", design: "Design", plan: "Plan", build: "Build", verify: "Verify", release: "Release", operate: "Operate", learn: "Learn" };

export type State = "waiting" | "working" | "queued" | "finished" | "stopped" | "failed";
export type Outcome = "pass" | "warn" | "fail" | "error";

export interface Check { name: string; outcome: Outcome; detail: string; stage: Stage }
export interface Remark { title: string; text: string; proven?: boolean }
export interface HiddenTest { id: string; title: string; covers: string[]; steps: string[]; outcome?: Outcome; saw?: string }
export interface Requirements { goal: string; metric: string; acceptance: { id: string; text: string }[]; excluded: string[] }
export interface Phase { name: string; why?: string; changes: { component: string; task: string; contract?: string }[]; packages?: { name: string; why: string }[] }
/** Every line starts with "+", "-" or a space. "@" starts a new part, with the number of its first line. */
export interface FileChange { path: string; lines: string[] }
export interface Change { component: string; version: string; title: string; summary: string; files: FileChange[] }
export interface Entry { at: string; stage: Stage; tone: "work" | "pass" | "warn" | "fail" | "person" | "effect" | "hold"; text: string; detail?: string; cost?: number }
export interface Call { name: string; summary: string; status: "running" | "success" | "error"; args?: unknown; result?: unknown; ms?: number }
export interface Worker { role: string; component: string; model: string; budget: number; spent: number; calls: Call[] }
export interface Evidence { name: string; stage: Stage; size: string; print: string }

/** A problem that research found, with what people really said. */
export interface Problem { id: string; title: string; text: string; people: string; sources: { from: string; says: string }[] }
/** A drawn screen. "blocks" says what is on it, from top to bottom. */
export interface Sketch { name: string; blocks: ("bar" | "map" | "list" | "text" | "button" | "field" | "empty" | "photo")[]; note: string }
export interface Result { metric: string; unit: string; before: number; goal: number; now: number; days: number[]; advice: "keep" | "rework" | "remove"; why: string }

export type QuestionKind = "problem" | "design" | "result" | "requirements" | "plan" | "change" | "help";
export interface Question { kind: QuestionKind; version: string; since: string; title?: string; reason?: string }

export interface Run {
  id: string; title: string; request: string; product: string; flow?: string; state: State; stage: Stage; started: string; ended?: string;
  costs: Partial<Record<Stage, number>>; question?: Question; requirements?: Requirements; hidden?: HiddenTest[]; plan?: Phase[];
  changes?: Change[]; checks?: Check[]; remarks?: Remark[]; workers?: Worker[]; evidence?: Evidence[]; log: Entry[];
  problems?: Problem[]; sketches?: Sketch[]; result?: Result;
  pull?: number; merged?: boolean; repairs?: number; waited?: number; outside?: string; end?: string;
}

export interface Component { id: string; repository: string; provides: string[]; uses: string[]; settings: string[]; secrets: string[] }
export type When = "now" | "next" | "later" | "live";
export interface Feature { id: string; title: string; why: string; when: When; run?: string }
export interface Goal { text: string; metric: string; unit: string; goal: number; weeks: number[] }
export interface Product { id: string; title: string; about: string; color: string; budget: number; goal: Goal; features: Feature[]; components: Component[]; askAt: number; instructions: string; files: { name: string; size: string }[]; flows: string[] }
export interface Lesson { id: string; product: string; text: string; from: string; seen: number; run?: string }
export interface Note { id: string; product: string; title: string; text: string; source: string; held?: string }
export type Decision = "pick" | "keep" | "rework" | "remove" | "approve" | "changes" | "override" | "retry" | "stop";

export type Level = "record" | "warn" | "overridable" | "block";
export interface Step { id: string; name: string; role: string; model: string; makes: string; budget: number; cost: number; minutes: number; ask: "always" | "risky" | "never"; gates: { name: string; level: Level }[]; effect?: string; each?: boolean }
export interface Flow { id: string; title: string; about: string; icon: string; starts: string[]; steps: Step[]; proposed?: boolean }

/** What the factory can put into an answer besides words. */
export type Part =
  | { kind: "read"; calls: { name: string; summary: string; ms: number }[] }
  | { kind: "offer"; request: string; product: string; flow: string; run?: string; /** The chat belongs to no project yet, so the offer asks for one. */ open?: boolean }
  | { kind: "run"; run: string }
  | { kind: "money" } | { kind: "waiting" }
  | { kind: "link"; to: string; title: string; text: string };
export interface Message { from: "me" | "factory"; text: string; parts?: Part[]; fresh?: boolean }
export interface Chat { id: string; title: string; product?: string; at: string; messages: Message[]; busy?: boolean }
