import type { Pass } from "../runner/gateway.ts";
import type { Issue } from "./store.ts";

export const sourceOf = (repository: string) => `github:${repository.toLowerCase()}`;
/** GitHub's server knows more about an issue, such as who wrote it. That stays there. */
const FIELDS = ["number", "title", "body", "state", "comments", "created_at", "updated_at"];
/** With 100 on each. More than that is no list that a person could decide about. */
const PAGES = 100;
interface Gateway { tool(pass: Pass, name: string, args: Record<string, unknown>): Promise<string>; }

/** One issue as GitHub's MCP server writes it (pkg/github/minimal_types.go). It leaves out "body" when it is empty and "comments" when there are none. */
function issueOf(x: any, repository: string): Issue {
  const n = x?.number, state = String(x?.state ?? "").toLowerCase(), created_at = new Date(x?.created_at), updated_at = new Date(x?.updated_at);
  if (!Number.isInteger(n) || n < 1 || typeof x.title !== "string" || !["open", "closed"].includes(state) || isNaN(+created_at) || isNaN(+updated_at)) throw new Error(`an issue of ${repository} has another form than expected`);
  return { id: `${sourceOf(repository)}#${n}`, source: sourceOf(repository), url: `https://github.com/${repository}/issues/${n}`, title: x.title, text: typeof x.body === "string" ? x.body : "", state: state as Issue["state"], comments: Number.isInteger(x.comments) ? x.comments : 0, created_at, updated_at };
}

/**
 * The issues of one repository, page by page: all that are open, or everything that changed since a moment, also what was closed.
 * Those that changed longest ago come first. One that changes in the meantime moves to the end, so none is missed.
 */
export async function* issues(gateway: Gateway, pass: Pass, tool: string, repository: string, since: Date | null): AsyncGenerator<Issue[]> {
  const [owner, repo] = repository.split("/");
  for (let page = 1, after: string | undefined; ; page++) {
    if (page > PAGES) throw new Error(`${repository} has more than ${PAGES * 100} issues to read`);
    const text = await gateway.tool(pass, tool, { owner, repo, perPage: 100, orderBy: "UPDATED_AT", direction: "ASC", fields: FIELDS, ...(since ? { since: since.toISOString() } : { state: "OPEN" }), ...(after ? { after } : {}) });
    let r: any; try { r = JSON.parse(text); } catch { throw new Error(`${tool} answered something that is not JSON: ${text.slice(0, 100)}`); }
    if (!Array.isArray(r?.issues) || typeof r.pageInfo?.hasNextPage !== "boolean") throw new Error(`${tool} answered in another form than expected`);
    yield r.issues.map((x: any) => issueOf(x, repository));
    if (!r.pageInfo.hasNextPage) return;
    // Without a new place to go on from, this would read the same page for ever and call it whole.
    if (typeof r.pageInfo.endCursor !== "string" || !r.pageInfo.endCursor || r.pageInfo.endCursor === after) throw new Error(`${tool} says that there are more pages, but not where`);
    after = r.pageInfo.endCursor;
  }
}
