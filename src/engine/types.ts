/** Shapes shared by the whole engine. A product is always a map of components, even with one. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Body = { [key: string]: Json };

export type ComponentKind = "service" | "web" | "mobile" | "desktop" | "worker" | "library" | "cli" | "data" | "infra" | "other";
/** A setting has a value. A secret has a name and, if tests need one, a harmless test value. */
export interface EnvVar { secret: boolean; value: string | null; test: string | null; production: string | null; }
export interface Component {
  kind: ComponentKind; repository: string; path: string; provides: string[]; uses: string[];
  /** Sandbox image for this component. Empty means the one that comes with the harness. */
  image: string;
  /** "github" waits for the checks of the CI system. "none" says that there is no CI system. */
  ci: "github" | "none";
  /** How often a failed check runs again before the change is blamed. Some tests fail by chance. */
  reruns: number;
  /** Named commands, such as setup and test. Gates run them by name. */
  commands: Record<string, string>;
  env: Record<string, EnvVar>;
  /** How the factory adds a new package after the plan was approved. Without it, this component cannot get one. */
  packages?: PackageRule;
  /** How to start the product in a sandbox, for hidden tests. */
  start?: StartRule;
  /** Shows the running change to a person who decides about it. Without it there is no preview. */
  preview?: PreviewRule;
  /** How closely the independent review reads files, where the usual rules by name do not fit. Patterns such as "src/billing/**", from the folder of the component. */
  review?: { deep: string[]; light: string[] };
  /** Only in a trial: the work starts from this commit and not from the newest one, and may bring in only these packages and open only these
   * addresses. They are what a person approved for the old run, because nobody approves the plan of a trial. */
  at?: { commit: string; packages: string[]; hosts: string[] };
  /** Where people use it, and how the factory sees which version is there. Without it the factory puts nothing live. */
  live?: LiveRule;
}
/** The product's own pipeline deploys. The factory asks it to, looks at the result, and goes back if the result is wrong. */
export interface LiveRule {
  /** The name of the environment on GitHub. */ environment: string;
  /** Scheme, host and port. Only the factory asks it, and nothing else is ever asked. It can be an address that no person can open. */ url: string;
  /** What people open. Without it the page says that there is no public address, and links nothing. */ public_url?: string;
  /** This path answers with 200 when the product works. */ ready: string;
  /** Where it says which commit runs. "json" is a path with dots into the answer. Null: the whole answer is the text. */ version: { path: string; json: string | null };
  /** How long one deployment may take until the product answers rightly. The same time counts for going back. */ minutes: number;
  /** "hidden" runs the approved hidden tests on the live product. */ tests: "hidden" | "none";
  /** The name in the tests, and the name of the secret that holds its value here. */ values: Record<string, string>;
  /** Files, from the folder of the component, that change stored data, such as migrations. Going back brings back the code and not the data, so then a person decides. */ data: string[];
}
/** What a preview needs besides "start". {address} in a value stands for its address, such as https://NAME.example.com. */
export interface PreviewRule { env: Record<string, string>; /** For the person: which test users there are. */ about: string; }
/** The command prepares empty test data and then keeps running. Values are test logins and the like, never real ones. */
export interface StartRule { command: string; port: number; /** This path answers with 200 when the product is ready. */ ready: string; seconds: number; /** Tests use them as {{name}}. */ values: Record<string, string>; /** For whoever writes the tests: which users and data exist, and how to sign in. */ about: string; }
/** Files are paths from the folder of the component. Commands run there, in a sandbox that reaches only these hosts and has only these files. */
export interface PackageRule { hosts: string[]; files: string[]; lock: string; /** {names} stands for the approved packages. */ add: string; /** Must fail if the lock file does not fit the other files. */ install: string; /** Where the packages are. */ folder: string; }
/** Who merges after the approval in the factory, and how. */
export interface MergeRule { by: "factory" | "person"; method: "squash" | "merge" | "rebase"; }
export interface Product { id: string; title: string; origin: "new" | "existing"; components: Record<string, Component>; merge: MergeRule; /** What research may read outside of the product. */ research?: Reach; /** Where people write what they want. See src/requests/. */ requests?: Asks; /** Nobody has mapped it yet. Its components only stand for its repositories. */ survey?: Survey; /** Where the factory sees that the live product breaks. See src/faults/. */ watch?: Watch; }
/** The repositories whose issues are read, and the role that sorts them. It has no tools. */
export interface Asks { github: string[]; sorter: string; }
/** An existing product before its map. Hosts are the package registries that may be asked, and the image is where its commands are tried. */
export interface Survey { repositories: string[]; hosts: string[]; image: string; /** What a person tells the surveyor, in their own words. Only there if it was written. */ about?: string; }
/** The factory only reads there. "secret" is the name of a token, never its value. */
export interface SentryRule { url: string; organization: string; project: string; environment: string; secret: string; }
/** "at_least" is what a fault needs before the factory starts a repair by itself, and only with "starts: factory". */
export interface Watch { sentry: SentryRule; at_least: { events: number; users: number }; starts: "person" | "factory"; }
/** The issues of these repositories, and pages of the web when it is on. */
export interface Reach { repositories: string[]; web?: boolean; }

/** How strict a gate is. New gates should start at "record". */
export type GateLevel = "record" | "warn" | "overridable" | "block";
export interface GateRef { id: string; check: string; /** For the "command" check: which command of the component to run. */ run: string | null; level: GateLevel; /** For a check that waits for something outside, such as a CI system. */ wait_minutes: number; /** Look again while a person decides. A failure then takes the question back. */ watch: boolean; /** For a check that needs an agent of its own, such as an independent review. */ role?: string | null; /** A review that used up its money or time may have one second round, for the files that are left. It can cost the reviewer's budget twice. */ rest?: true; }
export interface Stage {
  id: string;
  /** The agent role. Without one, the stage works on the set of component versions built so far. */
  role: string | null;
  output: string;
  /** once per run, once per phase of the plan, or once per component inside a phase */
  per: "run" | "phase" | "component";
  gates: GateRef[];
  approval: "never" | "always" | "risky";
  effects: string[];
  /** On failure, go back to this earlier stage instead of repeating this one. */
  repairs: string | null;
  /** Puts what was merged live, then runs its gates on the live product, and goes back if one of them fails. */
  deploys?: true;
}
/** Which coding agent does the work, with which model, tools and limits. One attempt may not spend more than budget_usd. */
export interface Role { harness: string; model: string; tools: string[]; budget_usd: number; minutes: number; text: string; }
/** An MCP server. Agents may only use the tools listed here, and only the ones their role names. */
export interface ToolServer { url: string; secret: string | null; /** It also works without the secret. */ optional?: boolean; read: string[]; /** Only the repositories that the product lists under "research". The gateway refuses every other one. "web" is a search of the web: off unless a product turns it on, and only for research. */ limit?: "repositories" | "web"; }
export interface KnowledgeNote {
  id: string; product: string; kind: "decision" | "convention" | "runbook" | "fact" | "lesson";
  components: string[]; stages: string[]; sources: { path: string; contains?: string }[];
  review_by: string | null; text: string;
}
/** For all runs together. "factory up" puts them in force; a run does not keep the ones it started with. Without a number there is no limit. */
export interface Limits {
  /** Sandboxes that work at once. Everything else waits its turn. */
  max_sandboxes: number;
  /** The same for one product, so that it cannot take every place. */
  max_product_sandboxes?: number;
  /** Dollars from the first of the month (UTC). The gateway enforces this one too. */
  max_month_usd?: number;
  /** Dollars in a month for one product. */
  max_product_month_usd?: number;
}
export interface Definition {
  name: string;
  limits: { repair_rounds: number; max_cost_usd: number; context_chars: number } & Partial<Limits>;
  pipelines: Record<string, string[]>;
  stages: Record<string, Stage>;
  roles: Record<string, Role>;
  tools: Record<string, ToolServer>;
  /** Hosts a sandbox may reach besides the gateway, such as a package registry. */
  allow_hosts: string[];
  /** The address of GitHub, or of your GitHub Enterprise server. */
  github: string;
  products: Record<string, Product>;
  /**
   * What a run is for: { id, product, title }. Two more fields come only from the factory's own code, never from a file:
   * "outside" is a list of plain texts that strangers wrote, such as the issues behind a request, or what a live system reported. Only
   * the first agent of the path gets it (see outsideStage), and no check. "requests" and the like hold ids and no words, so checks may read them.
   * "fault" is { id, type }: the live fault that this run repairs, and the type of its exception, which fits a strict pattern.
   */
  features: Record<string, Body>;
  knowledge: KnowledgeNote[];
  /** Only for a run that measures a role. It repeats an old task and changes nothing outside of its own log. */
  trial?: TrialRun;
}
/** The pipeline of a trial run. No factory folder can have one of this name. */
export const TRIAL = "trial";
/** One side of a comparison: the role as it is now, or as it would be. */
export type Arm = "now" | "new";
/** How a trial is judged. It is stored before the first run, so nobody can choose it after seeing the results. */
export interface Rule {
  /** Runs for each task and side. */ times: number;
  /** As many completed runs count as a gain only if they cost at least this part less. */ cheaper: number;
  /** The highest chance, at most, that luck alone gives such a gain. */ chance: number;
  /** Up to this many ways to swap the sides, every one is looked at. Above it, "draws" of them are drawn with "seed". */ exact: number; draws: number; seed: number;
}
/** "task" is the old run that is repeated. "seeds" are the approved results of its earlier stages, by their keys in its log: the hidden tests stay there. */
export interface TrialRun { id: string; role: string; arm: Arm; task: string; /** Which repeat, from 1. */ nr: number; max_usd: number; rule: Rule; seeds: Seed[]; }
export interface Seed { /** The name under which later stages find it. */ output: string; key: string; hash: string; /** The problem that a person chose out of it. */ choice?: string; }

export interface Artifact { type: string; hash: string; body: Body; }
export type ContractChange = "additive" | "breaking";
export interface PlannedChange { component: string; task: string; contracts: Record<string, ContractChange>; adopts: string[]; packages?: { name: string; why: string }[]; /** Internet addresses that open for this component's work, in this run only, once the plan is approved. */ hosts?: PlannedHost[]; /** Only in a trial: addresses that the plan asks for and that stay closed, because nobody approved them for the old run. */ closed?: string[]; }
export interface PlannedHost { name: string; why: string; /** A test key that the way out adds there. Agents and tests never hold it. */ key?: KeyRule; }
/** Names only, never a value. "header" has {key} in it, "requests" are such as "GET /v1/orders/*", "most" counts for each attempt and each check. */
export interface KeyRule { name: string; variable: string; header: string; requests: string[]; most: number; }
/** A key at the address where the approved plan uses it. */
export interface KeyUse extends KeyRule { host: string; }
export interface Phase { name: string; changes: PlannedChange[]; }

export interface ContextPack { notes: { id: string; text: string }[]; left_out: { id: string; reason: string }[]; hash: string; }
export interface AgentInput {
  run: string; key: string; stage: string; output: string; role: string; settings: Role; allow_hosts: string[]; product: Product; component: string | null; phase: Phase | null;
  feature: Body; earlier: Record<string, Artifact>; /** The version that needs repair, if any. */ previous: Artifact | null; feedback: string | null; context: ContextPack;
  /** Test keys of the approved plan for this component. Never set for a reviewer. */ keys?: KeyUse[];
  /** Set for a reviewer: exactly this version is in the sandbox, and the result is a document about it. */ review?: { base: string; patch: string; reading: Reading; /** Only in a second round: titles and places of what the first one found. */ found?: string[] };
  /** Asks whether a person stopped the run. Then the agent is ended, and everything that is open is closed and counted. */ stopped?: () => Promise<boolean>;
}
/** Changed files for a reviewer, by how closely they have to be read. "none": nobody has to. "known": read before in this run, and the same as then. */
export interface Reading { deep: string[]; normal: string[]; light: string[]; none: string[]; known: string[]; }
/** A saved file, with its fingerprint in the log so that a later change is noticed. */
export type Evidence = { name: string; path: string; sha256: string };
export interface AgentResult { body: Body; cost_usd: number; evidence?: Evidence[]; }
/** Why an attempt that was paid for brought nothing, when the factory is to blame: "lost" is its sandbox, and with "person" another try cannot help, for example after a refused key. "stopped": nobody is to blame, a person stopped the run. */
export type Blame = "" | "again" | "lost" | "person" | "stopped";
/** What the log says about work that was ended for this reason. */
export const STOPPED = "a person stopped the run";
/** Questions that stopping a run does not answer: the live product may not work, and only a person can say what happens to it. */
export const STAYS_OPEN = ["release failed", "release unclear", "rollback failed"];
/** An attempt that failed may still have cost money. */
export class AgentError extends Error { cost_usd: number; evidence: Evidence[]; fault: Blame; /** The agent's own doing, such as too much time or no result. False: something around it broke, or nobody knows. */ own: boolean; /** The gateway could not say what it cost, so "cost_usd" is 0 and means nothing. */ unknown = false; constructor(message: string, cost_usd = 0, evidence: Evidence[] = [], fault: Blame = "", own = false) { super(message); this.cost_usd = cost_usd; this.evidence = evidence; this.fault = fault; this.own = own; } }
/**
 * Something of the factory does not work, such as the sandboxes or the gateway, and the work is not to blame. The engine waits and tries
 * the same again. It treats every error like this that has no class of its own, so an error that the work causes must be an AgentError.
 */
export class Fault extends Error { /** A sandbox was there and is gone. */ lost: boolean; constructor(message: string, lost = false) { super(message); this.lost = lost; } }
export interface Agent {
  work(input: AgentInput): Promise<AgentResult>;
  /** The engine has tried this attempt often enough. Ends it, closes what is open and counts what it cost, as far as the factory answers. Ends like "work". Null: it never began, so it cost nothing and can still go on. */
  end?(input: AgentInput, why: string): Promise<AgentResult | null>;
}

export interface GateInput { artifact: Artifact; stage: Stage; product: Product; feature: Body; earlier: Record<string, Artifact>; component: string | null; key: string; run: string | null; allow_hosts: string[]; /** Test keys of the approved plan. Only the check "command" gets them. */ keys?: KeyUse[]; /** What each component built in this phase. */ built: Record<string, Artifact>; /** The role that the gate names. */ reviewer: { id: string; settings: Role } | null; /** Blocking gates before this one that did not pass, and that no person accepted for this version. */ failed: string[]; /** The plan's task for this component. */ task: string; /** The agent whose work this is, if one made it. */ author: { id: string; settings: Role } | null; /** The approved requirements with their hidden tests. Only the check that runs them gets this. "earlier" never holds hidden parts. */ requirements: Artifact | null; /** The engine has waited long enough for what does not work, so this is the last try. */ last?: boolean; /** The same question as for an agent. If the answer is yes at the start, the check only closes what an engine that was killed left open. */ stopped?: () => Promise<boolean>; /** Only for a check with an agent: the earlier rounds of checks in this run whose failures a person accepted. */ accepted_at?: string[]; /** Only for a gate with "rest": true when the money for a second round is set aside. Else it says why there is none. */ rest?: true | string; /** What was put live just now. Only for the gates of a stage that deploys. */ release?: ReleasePart[]; }
/** A remark never blocks. It is shown to the person who decides. */
export interface Remark { title: string; text: string; /** A test showed it, so it is a fact and not an opinion. */ proven?: boolean; /** The state of the design that this is about. */ state?: string; }
export interface GateResult { id: string; level: GateLevel; outcome: "pass" | "fail" | "error" | "skipped"; detail: string; components: string[]; evidence: Evidence[]; /** Comments that this result passes on, so that they are not passed on twice. */ handled?: string[]; /** Another try by the agent cannot help. Only a person can. */ ask?: boolean; /** Nothing was found out about the work, because something of the factory does not work. The agent never hears of it. */ fault?: boolean; /** With "fault": how many sandboxes were lost. */ lost?: number; remarks?: Remark[]; /** What the check itself paid for a model. */ cost_usd?: number; /** It paid, and nobody could say how much. */ cost_unknown?: boolean; /** Only for "skipped": the failures it did not want to look past. If a person accepts them, it runs after all. */ skipped_for?: string[]; }
export type Check = (input: GateInput) => Promise<{ pass: boolean; detail?: string; components?: string[]; evidence?: Evidence[]; handled?: string[]; remarks?: Remark[]; cost_usd?: number; cost_unknown?: boolean; /** Only a warning this time, whatever the level of the gate. */ warn?: boolean; /** There was no point in looking. The detail says why. With "pass: false" it is only put off, because of the gates in "failed". */ skipped?: boolean }>;

/** The outside world is not ready yet, for example because CI is still running. The engine waits and looks again. */
export class NotYet extends Error {}
/** A repair by the agent cannot help, so a person is asked at once. */
export class AskPerson extends Error {}
/** The change no longer fits, for example because the main branch moved. It goes back to be repaired. */
export class NeedsRepair extends Error { handled: string[]; constructor(message: string, handled: string[] = []) { super(message); this.handled = handled; } }

export interface Landing { artifact: Artifact; component: string | null; product: Product; run: string; /** What was built for this component. */ change: Artifact | null; /** For "deploy" and "rollback". */ release?: ReleasePart; }
/** Applies approved work to the outside world. Holds the credentials that agents never see. */
export interface Effector {
  /** Finds an effect that already landed, so a crash after applying never repeats it. */
  lookup(key: string): Promise<Body | null>;
  /** For a run that is being stopped: looks outside whether exactly this has landed already, and changes nothing. Needed where "lookup" cannot tell. */
  landed?(key: string, effect: string, input: Landing): Promise<Body | null>;
  apply(key: string, effect: string, input: Landing): Promise<Body>;
}
/** One component in one try to put a change live. */
export interface ReleasePart {
  /** The same on every replay. */ id: string; component: string; environment: string; url: string;
  /** The commit that was merged. */ commit: string;
  /** The last commit that was proven live before. Null: there is nothing to go back to. */ previous: string | null;
  /** The live version already holds this commit. Putting it live would go backwards, so it is only tested. */ included: boolean;
  /** Files between the two versions that change stored data. */ data: string[];
  /** The key of the fact in the log from which its time counts: that the deployment was asked for. */ since?: string;
}
export interface ReleaseWish { key: string; run: string; product: Product; artifact: string; components: { component: string; commit: string }[]; requirements: Artifact | null; }
/** Knows what is live, and lets one run at a time change it. */
export interface Releases {
  /** Takes the place of all these components. "agreed" is the question that a person said yes to. Throws NotYet while another run has one of the places, and AskPerson if something is missing. */
  begin(wish: ReleaseWish, agreed: string | null): Promise<{ parts: ReleasePart[] } | { question: string }>;
  /** Nothing of this went live. The next release brings it along, so it has to be known. Returns the last version of each component that was proven live. */
  drop(wish: ReleaseWish, reason: string): Promise<Record<string, string>>;
  /** Null when the live product runs this version and works. A text says why it never will. Throws NotYet while it may still come, and Fault if nobody can look for too long. */
  settled(product: Product, run: string, part: ReleasePart, which: "commit" | "previous"): Promise<string | null>;
  /** True if the pipeline gave up before it changed anything: the version from before still answers. */
  untouched(product: Product, run: string, part: ReleasePart): Promise<boolean>;
  /** What the live product answers now, in words for a person. */
  now(product: Product, part: ReleasePart): Promise<string>;
  mark(parts: ReleasePart[], state: ReleaseState, reason: string): Promise<void>;
}
/** Open: deploying, held (a person decides), rolling_back. Ended: all others. "live" is the last version that was proven live. */
export type ReleaseState = "deploying" | "held" | "rolling_back" | "live" | "replaced" | "included" | "rolled_back" | "failed" | "dropped";
export interface Decision { id: string; decision: string; artifact: string; by: string; note: string; /** For "pick": which one of the offered things. */ choice?: string; }
export type SourceCheck = (product: Product, source: { path: string; contains?: string }) => Promise<boolean>;
