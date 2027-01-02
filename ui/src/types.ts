/** The whole life of a product. A flow uses some of these stages, in its own order. */
export const STAGES = ["research", "define", "design", "plan", "build", "verify", "release", "operate", "learn"] as readonly string[];
/** The factory's own files may name their stages differently, so any name is possible. */
export type Stage = string;
export const STAGE_NAME: Record<string, string> = { research: "Research", define: "Define", design: "Design", plan: "Plan", build: "Build", verify: "Verify", release: "Release", operate: "Operate", learn: "Learn" };

export type State = "waiting" | "working" | "queued" | "finished" | "stopped" | "failed";
export type Outcome = "pass" | "warn" | "fail" | "error";

export interface Check { /** Only for the real factory. */ id?: string; name: string; outcome: Outcome; detail: string; stage: Stage }
export interface Remark { /** The state of the design it is about. */ state?: string; title: string; text: string; proven?: boolean }
export interface HiddenTest { id: string; title: string; covers: string[]; steps: string[]; outcome?: Outcome; saw?: string }
export interface Requirements { title?: string; goal: string; metric: string; acceptance: { id: string; text: string }[]; excluded: string[] }
export interface Phase { name: string; why?: string; changes: { component: string; task: string; contract?: string }[]; packages?: { name: string; why: string }[]; /** Internet addresses that the approval opens, for this run only. */ hosts?: { component: string; name: string; why: string; key?: KeyAsked }[] }
/** A test key that the factory adds outside of the sandbox. Without a state, nobody could say whether it is saved. */
export interface KeyAsked { name: string; variable: string; header: string; requests: string[]; most: number; command: string; state?: "saved" | "missing" | "elsewhere" | "unusable" }
/** Every line starts with "+", "-" or a space. "@" starts a new part, with the number of its first line, or with two numbers if the old one differs. */
export interface FileChange { path: string; lines: string[]; note?: string; /** Lines of a comparison. They have no numbers of their own. */ bare?: boolean }
export interface Change { component: string; version: string; title: string; summary: string; files: FileChange[]; /** What is different from the version before. Empty: the code is the same. Missing: there was none before. */ since?: FileChange[] }
export interface Entry { at: string; stage: Stage; tone: "work" | "pass" | "warn" | "fail" | "person" | "effect" | "hold"; text: string; detail?: string; cost?: number; link?: string }
export interface Call { name: string; summary: string; status: "running" | "success" | "error"; args?: unknown; result?: unknown; ms?: number }
export interface Worker { role: string; component: string; model: string; budget: number; spent: number; calls: Call[] }
export interface Evidence { name: string; stage: Stage; size?: string; print: string; /** Names the real file, with the moment and the step it comes from. */ id?: string; at?: string; from?: string; /** It is a PNG, not a text. */ picture?: boolean }
/** One part of a saved conversation: what the agent was told, said, did, and got back. */
export interface Said { kind: "told" | "agent" | "did" | "got"; title?: string; text: string }
/** A saved file, opened. "intact" is false when it is not the file that the log describes. */
export interface Proof { name: string; intact: boolean; files?: FileChange[]; talk?: Said[]; text?: string }

/** A problem that research found, with what people really said. */
export interface Problem { id: string; title: string; text: string; people: string; sources: Source[]; /** What the product does now, from its own files. */ today?: Source; /** A person chose this one. */ chosen?: boolean }
/** What an agent found out about an existing product. Every row can name the file that shows it, and its exact words. */
export interface MapRow { name: string; text: string; from?: string; says?: string }
export interface ProductMap { /** What a person told the surveyor, in their own words. */ told?: string; parts: { id: string; kind: string; about: string; code: string; from: string; says: string; groups: { title: string; rows: MapRow[] }[] }[]; unknown: MapRow[]; left: MapRow[] }
/** "claim" is what the researcher says, "says" are the exact words of the source. */
export interface Source { from: string; says: string; claim?: string; href?: string }
/** A drawn screen. "blocks" says what is on it, from top to bottom. */
export interface Sketch { name: string; blocks: ("bar" | "map" | "list" | "text" | "button" | "field" | "empty" | "photo")[]; note: string }
/** One state of one screen. The pictures are saved files of the run: what was approved, and the same place in the changed product. */
export interface DesignState { id: string; title: string; screen: string; when: string; covers: string[]; shows: string[]; phone?: boolean; approved?: string; built?: string; /** What a program found in the product. */ problem?: string; /** No program gets there, so a person does. */ manual?: string }
export interface Design { title: string; summary: string; states: DesignState[]; flows: { id: string; title: string; covers: string[]; from: string; steps: string[] }[]; none: { id: string; why: string }[]; /** The changed product was looked at too. */ compared?: boolean }
export interface Result { metric: string; unit: string; before: number; goal: number; now: number; days: number[]; advice: "keep" | "rework" | "remove"; why: string }

export type QuestionKind = "problem" | "map" | "design" | "result" | "requirements" | "plan" | "change" | "help" | "document";
export interface Question { kind: QuestionKind; version: string; since: string; title?: string; reason?: string; /** Who merges after the approval. Null: nothing is merged. */ merges?: "factory" | "person" | null; /** The merge also puts it live here. "first": there is no version to go back to. */ live?: { component: string; environment: string; /** What people open. Missing: there is no public address. */ address?: string; data: string[]; first: boolean }[]; /** Other questions of the same run. */ more?: number;
  /** Only for the real factory: what an answer is tied to, why it asks, and which answers it takes. */ topic?: string; artifact?: string; why?: string; answers?: (Decision | "continue")[] }
/** A way to start work: a product and a path, in the version of the factory files that is in force. */
export interface Start { target: string; product: string; flow: string; /** A run asks before it costs more than this. */ askAt: number; /** Who merges after your approval. Null: this path merges nothing. */ merges: "factory" | "person" | null; /** What its first stage makes of a request that came from outside. Without it, this path cannot begin with one. */ takes?: "requirements" | "problems" }

/** Why a live fault happens, and the test that repeats it. An agent wrote it. */
export interface Diagnosis { cause: string; who: string; file: string; quote: string; path: string; proof: string; /** A test of its own repeated the fault. */ sure: boolean }
/** One thing that broke in the live product. What belongs to a visitor was taken out before it was saved. */
export interface FaultRow { id: string; product: string; source: "sentry" | "health"; state: "open" | "started" | "merged" | "fixed" | "back" | "down" | "closed"; title: string; message?: string; request?: string; release?: string; code?: { at: string; line: number; lines: [number, string][] }; href?: string; events: number; users: number; first: string; last: string; tries: number; run?: string; /** Why nobody can look for its cause. */ no?: string }
export interface Faulted { products: { product: string; starts: "person" | "factory"; askAt: number; read: string | null; trouble: string | null; /** A live address is watched too. */ health: boolean }[]; faults: FaultRow[] }

export interface Run {
  id: string; title: string; request: string; product: string; flow?: string; state: State; stage: Stage; started: string; ended?: string;
  costs: Record<Stage, number>; /** What the whole run cost, as its limit sees it. That can be more than its stages say. */ paid?: number; /** The stages with work whose cost is not known yet. */ open?: Stage[]; question?: Question; requirements?: Requirements; hidden?: HiddenTest[]; plan?: Phase[];
  changes?: Change[]; checks?: Check[]; remarks?: Remark[]; workers?: Worker[]; evidence?: Evidence[]; log: Entry[];
  problems?: Problem[]; diagnosis?: Diagnosis; map?: ProductMap; sketches?: Sketch[]; design?: Design; result?: Result;
  pull?: number; merged?: boolean; repairs?: number; waited?: number; outside?: string; end?: string;
  /** The newest try to put it live. */
  release?: { state: string; at: string; reason?: string; parts: { component: string; environment: string; address?: string; commit: string; previous: string | null }[] };
  /** Only for runs of the real factory. */
  /** A person stopped it, and the engine still ends what was going on. */ stopping?: boolean;
  path?: Stage[]; pullUrl?: string; document?: string; /** Minutes of work and of waiting for a person, for each stage. */ times?: Record<Stage, [number, number]>;
  /** A running copy of exactly the change that waits. Only while it is asked about, and only if the product can be shown. */
  preview?: { state: "starting" | "ready" | "failed" | "closed"; url?: string; closes?: string; reason?: string; /** Who can sign in there. */ about: string };
  /** The list holds no code and only the end of the log. The run's own page asks for the rest. */ short?: boolean;
}

export interface Component { id: string; repository: string; provides: string[]; uses: string[]; settings: string[]; secrets: string[]; /** What people use now. "open": a run is changing it. "unsure": after this run nobody knows what is there. */ live?: { environment: string; address?: string; commit?: string; run?: string; since?: string; open?: { run: string; state: string }; unsure?: string } }
export type When = "now" | "next" | "later" | "live";
export interface Feature { id: string; title: string; why: string; when: When; run?: string }
export interface Goal { text: string; metric: string; unit: string; goal: number; weeks: number[] }
export interface Product { id: string; title: string; about: string; color: string; /** Dollars in a month. Null: no limit is set. */ budget: number | null; goal: Goal; features: Feature[]; components: Component[]; askAt: number; instructions: string; files: { name: string; size: string }[]; flows: string[] }
export interface Lesson { id: string; product: string; text: string; from: string; seen: number; run?: string }
export interface Note { id: string; product: string; title: string; text: string; source: string; held?: string }
export type Decision = "pick" | "keep" | "rework" | "remove" | "approve" | "changes" | "override" | "retry" | "rollback" | "stop";

export type Level = "record" | "warn" | "overridable" | "block";
export interface Step { id: string; name: string; role: string; model: string; makes: string; budget: number; cost: number; minutes: number; ask: "always" | "risky" | "never"; gates: { name: string; level: Level }[]; effect?: string; each?: boolean; /** The stage that gets the work back when a check fails. */ back?: string }
export interface Flow { id: string; /** How many ended runs the prices and times come from. */ ended?: number; title: string; about: string; icon: string; starts: string[]; steps: Step[]; proposed?: boolean }

/** What the factory can put into an answer besides words. */
export type Part =
  | { kind: "read"; calls: { name: string; summary: string; ms: number }[] }
  | { kind: "offer"; request: string; product: string; flow: string; run?: string; /** The chat belongs to no project yet, so the offer asks for one. */ open?: boolean }
  | { kind: "run"; run: string }
  | { kind: "money" } | { kind: "waiting" }
  | { kind: "link"; to: string; title: string; text: string };
export interface Message { from: "me" | "factory"; text: string; parts?: Part[]; fresh?: boolean }
export interface Chat { id: string; title: string; /** An example inside the real factory. */ made?: boolean; product?: string; at: string; messages: Message[]; busy?: boolean }

/** What an agent role is set to in the factory's files, and how it did so far. */
export interface Role { id: string; stage: Stage; does: string; model: string; budget: number; minutes: number; tools: string[]; /** Tasks it finished, and those that needed one attempt. Null for a role that no stage names. */ jobs: number | null; first: number | null }
/** What one attempt cost on one day with one model, as the gateway counted it. */
export interface Paid { run: string; /** Paid for a trial of a role. "run" is empty then. */ trial?: true; day: string; product: string; stage: Stage; role: string; model: string; usd: number; input: number; output: number; cached: number }
export interface MonthOf { month: string; usd: number; /** For each merge. Null: nothing merged, or not known. */ each: number | null; /** Paid outside of runs. */ other: number; /** Paid for trials of a role. */ trials: number; products: { id: string; usd: number; each: number | null; merged: number; /** Merges whose cost nobody knows. */ unknown: number; without: number; waited: number; /** Paid for trials on it, and not in "usd". */ trials: number }[] }
export interface CheckCount { product: string; name: string; ran: number; stopped: number; warned: number; unsure: number }
/** Amounts are words, so that a price that nobody knows never becomes a zero. "counted" is LiteLLM's number, "charged" the provider's. */
export interface Sums { calls: number; counted: string; charged: string; read: string; cached: string; written: string }
export interface CallRow { id: string; at: string; counted: string; parts: string; charged: string; model: string; by: string; result: string; took: string; read: string; cache: string; written: string; thinking: string }
export interface AttemptCost { name: string; role: string; outcome: string; sums: Sums }
/** All model calls of a run, or of a month outside of runs. */
export interface RunCalls { words: string; attempts: (AttemptCost & { words: string; calls: CallRow[] })[] }
/** What one month cost, run by run. Times are in minutes. "read" is null until the single calls were copied. */
export interface MonthCosts {
  month: string; read: string | null; words: string; gap: string | null; other: string | null;
  runs: { id: string; title: string; product: string; result: string; urls: string[]; cost: string; cached: string; lines: number; extra: number; waited: number; took: number | null }[];
  paid: { id: string; title: string; product: string; /** It measured a role, so it has no page of its own. */ trial?: true; result: string; sums: Sums; attempts: AttemptCost[] }[];
  /** What became of each merge of the month. "looked" is when the main branch was last looked at. A later merge of the same run has no cost of its own: "part" says which one it is. */
  looked: string | null; merges: { id: string; title: string; product: string; url: string; at: string; part?: number; cost?: string; waited?: number; extra?: number; end: "kept" | "undone" | "not known"; by?: string; undone?: string }[];
  merged: { id: string; title: string; product: string; counted: string; charged: string; failed: string }[];
}
/** How one version of a role did: averages of one run, as words. */
export interface TrialSide { done: string; cost: string; attempts: string }
/** Two versions of a role on the same old tasks. "now" is the one that was in force when the trial began. */
export interface Trial { id: string; role: string; product: string; at: string; /** Runs for each task and side. */ times: number; result: "going" | "not measured" | "accepted" | "refused"; reason: string; cost: string; limit: string; tasks: { run: string; title: string; now: TrialSide; new: TrialSide }[]; all: { now: TrialSide; new: TrialSide } }
/** Requests that say the same. The factory's sorter put them together, and it can be wrong. */
export interface RequestGroup {
  id: string; product: string; /** Says which issues are in it. An answer about another picture of it is refused. */ mark: string; wording: string; /** False: the wording is only the title of the issue. */ sorted: boolean;
  kind: "fault" | "wish" | "question" | "other" | null; suggestion: "run" | "research" | "nothing" | null; why: string; open: boolean; hidden: boolean;
  issues: { id: string; name: string; url: string; title: string; open: boolean; comments: number }[]; /** The last run that began with it. */ run?: string;
  /** A merged run that did this already. "sure": it began with these requests. Otherwise the sorter thinks so, and it can be wrong. */ built?: { run: string; sure: boolean };
}
/** What people asked for about one product. */
export interface Asked { product: string; sources: { name: string; /** When everything there was read last. */ read: string | null; trouble?: string }[]; groups: RequestGroup[]; /** Still to be sorted. */ unsorted: number; /** Could not be sorted. */ failed: number; /** Why sorting does not go on. */ stuck?: string; /** Why new requests were not held against all others. */ uncompared?: string }
/** Everything the real factory tells this page. It only reads. */
export interface Live {
  at: string; by: string; seq: number; engine: boolean; places: number; working: number; /** Dollars, or null without a limit. */ month: number | null; spent: number; /** This month, for each product, as its limit sees it. */ spentBy: Record<string, number>; /** When the costs were read from the gateway. Null: not yet. */ costsRead: string | null;
  repairs: number | null; hosts: string[]; github: string; runs: Run[]; projects: Product[]; flows: Flow[]; lessons: Lesson[]; notes: Note[]; roles: Role[]; paid: Paid[]; months: MonthOf[]; checks: CheckCount[]; /** The newest first. */ trials: Trial[]; overrides: Record<string, number>; starts: Start[];
}
