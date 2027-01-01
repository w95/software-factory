// A pretend gateway with GitHub's list of issues and a pretend sorter behind it. The answers have the form of github/github-mcp-server (pkg/github/issues.go).
import { createServer } from "node:http";
import type { Ask, For, Pass } from "../src/runner/gateway.ts";
import { ToolRefused } from "../src/runner/gateway.ts";
import type { Reach, Role } from "../src/engine/types.ts";

export interface FakeIssue { number: number; title: string; body?: string; state?: "OPEN" | "CLOSED"; comments?: number; created: string; updated?: string; }
/** The words before ":" in a title are what it is about. Requests about the same thing are the same. */
export const about = (t: string) => t.split(":")[0]!.trim().toLowerCase();
export const good = (id: string, title: string, same: string | null = null) => ({ id, kind: "wish", wording: about(title), same_as: same, suggestion: "run", why: "It is clear what is wanted." });
/** The new requests of an ask, with their titles, and what is known already. */
export function readAsk(ask: Ask) {
  const text = ask.messages[0]!.content, [head, fresh] = text.split("New requests:\n\n") as [string, string];
  return { known: [...head.matchAll(/^(github:\S+) > (.*)$/gm)].map((m) => ({ id: m[1]!, wording: m[2]! })), fresh: [...fresh.matchAll(/^(github:\S+)\n> (.*)$/gm)].map((m) => ({ id: m[1]!, title: m[2]! })) };
}
export function sortWell(ask: Ask): string {
  const { known, fresh } = readAsk(ask), seen = new Map(known.map((k) => [k.wording, k.id]));
  return `Here it is:\n\`\`\`json\n${JSON.stringify({ requests: fresh.map((f) => { const same = seen.get(about(f.title)) ?? null; if (!same) seen.set(about(f.title), f.id); return good(f.id, f.title, same); }) })}\n\`\`\``;
}
/** A look at the finished wordings: both lists, and what was built. */
export function readLook(ask: Ask) {
  const [, built, first, second] = ask.messages[0]!.content.match(/\nBuilt already:\n([\s\S]*)\n\nFirst list:\n([\s\S]*)\n\nSecond list, [^\n]*:\n([\s\S]*)$/)!, rows = (t: string) => [...t.matchAll(/^(\S+) > (.*)$/gm)].map((m) => ({ id: m[1]!, wording: m[2]! }));
  return { built: rows(built!), fresh: rows(first!), rest: rows(second!) };
}
export const nothing = () => JSON.stringify({ same: [], built: [] });
export class PretendGateway {
  repos: Record<string, FakeIssue[]> = {};
  keys: { label: string; by: For; tools: string[]; usd: number; reach?: Reach }[] = []; revoked: string[] = [];
  lists: Record<string, any>[] = []; asks: { label: string; ask: Ask }[] = [];
  /** The looks at the finished wordings, and what the pretend model finds there. */
  looks: { label: string; ask: Ask }[] = []; compare: (ask: Ask, n: number) => string = nothing;
  answer: (ask: Ask, n: number) => string = sortWell; price = 0.01; most = 100;
  /** What fails: makes open(), a page of the list, or the model throw. */
  trouble: { open?: string; list?: (page: number) => string | null; model?: string } = {};
  open = async (label: string, by: For, role: Role, reach?: Reach): Promise<Pass> => { if (this.trouble.open) throw new Error(this.trouble.open); this.keys.push({ label, by, tools: role.tools, usd: role.budget_usd, ...(reach ? { reach } : {}) }); return { key: label, tools: role.tools.length ? label : null }; };
  revoke = async (label: string) => { this.revoked.push(label); };
  tool = async (pass: Pass, name: string, a: Record<string, any>): Promise<string> => {
    const key = this.keys.findLast((k) => k.label === pass.key)!; if (!key.tools.includes(name) || !key.reach?.repositories.includes(`${a.owner}/${a.repo}`)) throw new ToolRefused("Refused by the factory");
    this.lists.push(a); const from = a.after ? Number(Buffer.from(a.after, "base64").toString().split(":")[1]) : 0, no = this.trouble.list?.(from / this.most + 1); if (no) throw new Error(no);
    if (a.orderBy !== "UPDATED_AT" || a.direction !== "ASC" || a.perPage !== 100) throw new Error("the test knows no other order");
    const at = (i: FakeIssue) => i.updated ?? i.created, all = (this.repos[`${a.owner}/${a.repo}`] ?? []).filter((i) => (!a.state || (i.state ?? "OPEN") === a.state) && (!a.since || at(i) >= a.since)).sort((x, y) => at(x).localeCompare(at(y))), page = all.slice(from, from + this.most), next = from + page.length;
    const whole = page.map((i) => ({ number: i.number, title: i.title, ...(i.body ? { body: i.body } : {}), state: i.state ?? "OPEN", user: { login: "a-stranger" }, assignees: [], ...(i.comments ? { comments: i.comments } : {}), created_at: i.created.replace(".000Z", "Z"), updated_at: at(i).replace(".000Z", "Z") }) as Record<string, unknown>);
    return JSON.stringify({ issues: whole.map((i) => Object.fromEntries(Object.entries(i).filter(([k]) => a.fields.includes(k)))), pageInfo: { hasNextPage: next < all.length, hasPreviousPage: from > 0, ...(page.length ? { startCursor: "x", endCursor: Buffer.from(`cursor:${next}`).toString("base64") } : {}) }, totalCount: all.length });
  };
  message = async (pass: Pass, ask: Ask) => { if (this.trouble.model) throw new Error(this.trouble.model); const look = /\nFirst list:\n/.test(ask.messages[0]!.content); (look ? this.looks : this.asks).push({ label: pass.key, ask }); return { id: `msg_${this.asks.length + this.looks.length}`, text: (look ? this.compare : this.answer)(ask, this.paid(pass.key)), whole: true }; };
  private paid = (label: string) => [...this.asks, ...this.looks].filter((x) => x.label === label).length;
  spent = async (label: string) => ({ usd: this.paid(label) * this.price, calls: this.paid(label) });
  finalSpend = async (label: string) => this.paid(label) * this.price;
  /** The same gateway for another process, so that it lives on when that one is killed. */
  async serve(): Promise<{ url: string; close: () => void }> {
    const server = createServer(async (q, r) => { let text = ""; for await (const c of q) text += c; try { r.end(JSON.stringify({ ok: (await (this as any)[q.url!.slice(1)](...JSON.parse(text))) ?? null })); } catch (e) { r.end(JSON.stringify({ no: (e as Error).message })); } });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, close: () => { server.closeAllConnections(); server.close(); } };
  }
}
/** The other end of serve(). */
export const farGateway = (url: string) => new Proxy({}, { get: (_, method: string) => async (...args: unknown[]) => { const r = await (await fetch(`${url}/${method}`, { method: "POST", body: JSON.stringify(args.filter((a) => !(a instanceof AbortSignal))) })).json() as { ok?: unknown; no?: string }; if (r.no) throw new Error(r.no); return r.ok; } }) as any;
