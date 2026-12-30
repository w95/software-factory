export const STAGES = ["define", "plan", "build", "ship", "after-merge"] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_NAME: Record<Stage, string> = { define: "Define", plan: "Plan", build: "Build", ship: "Ship", "after-merge": "After merge" };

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

export type QuestionKind = "requirements" | "plan" | "change" | "help";
export interface Question { kind: QuestionKind; version: string; since: string; title?: string; reason?: string }

export interface Run {
  id: string; title: string; request: string; product: string; state: State; stage: Stage; started: string; ended?: string;
  costs: Partial<Record<Stage, number>>; question?: Question; requirements?: Requirements; hidden?: HiddenTest[]; plan?: Phase[];
  changes?: Change[]; checks?: Check[]; remarks?: Remark[]; workers?: Worker[]; evidence?: Evidence[]; log: Entry[];
  pull?: number; merged?: boolean; repairs?: number; waited?: number; outside?: string; end?: string;
}

export interface Component { id: string; repository: string; provides: string[]; uses: string[]; settings: string[]; secrets: string[] }
export interface Product { id: string; title: string; about: string; path: Stage[]; components: Component[]; askAt: number }
export interface Lesson { id: string; product: string; text: string; from: string; seen: number; run?: string }
export interface Note { id: string; product: string; title: string; text: string; source: string; held?: string }
export type Decision = "approve" | "changes" | "override" | "retry" | "stop";
