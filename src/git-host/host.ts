/** What the factory needs from a Git service. GitHub is the first. GitLab and Bitbucket would each be one more file like github.ts. */
export interface Pull { number: number; url: string; state: "open" | "closed" | "merged"; head: string; merge_commit: string | null; merged_by: string | null; /** null: the service is still working it out */ conflict: boolean | null; behind: boolean; }
export interface CheckRun { name: string; state: "waiting" | "pass" | "fail" | "person"; finished: Date | null; /** The end of the log, only for a failure. */ log: () => Promise<string>; /** The run it belongs to, if it can run again, and which try this is. */ run: string | null; attempt: number; }
export interface Comment { id: string; by: string; at: Date; where: string; text: string; url: string; }

export interface GitHost {
  /** A login for Git that lasts an hour and works for one repository only. */
  login(repository: string, access: "read" | "write"): Promise<string>;
  branchHead(repository: string, branch: string): Promise<{ commit: string; tree: string } | null>;
  /** The branch that changes are merged into. Null if there is no commit yet, for example because an import has not finished. */
  mainBranch(repository: string): Promise<string | null>;
  pull(repository: string, branch: string): Promise<Pull | null>;
  openPull(repository: string, p: { branch: string; title: string; body: string }): Promise<Pull>;
  /** Results of every CI system for exactly one commit. */
  checks(repository: string, commit: string): Promise<CheckRun[]>;
  /** Runs what failed once more. False if the factory may not do that. */
  rerun(repository: string, run: string): Promise<boolean>;
  /** Requests for a change, only from people who may write to the repository. */
  requests(repository: string, pull: number): Promise<Comment[]>;
  /** Merges only if the branch still ends at this commit. */
  merge(repository: string, pull: number, commit: string, method: string): Promise<{ merged: true } | { merged: false; reason: "changed" | "not allowed yet"; detail: string }>;
}
