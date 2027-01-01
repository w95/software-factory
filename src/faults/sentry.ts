import type { SentryRule } from "../engine/types.ts";
import { reportOf, type Report } from "./clean.ts";

/** One open issue, without a word that somebody wrote. Those come with its event, and go through clean.ts. */
export interface Issue { number: string; events: number; users: number; first_seen: Date; last_seen: Date; }
/** Sentry asked to come back later, or does not answer. What was read before stays. */
export class Away extends Error { /** Not before this moment. */ until: number; constructor(message: string, until = 0) { super(message); this.until = until; } }

const PAGES = 10, MAX = 8 * 1024 * 1024;
/** Two headers can say how long to wait. Sentry's documentation names the second one. */
export function waitOf(h: Headers, now: number): number {
  const after = h.get("retry-after"), reset = Number(h.get("x-sentry-rate-limit-reset")), s = Number(after);
  const until = after && Number.isFinite(s) ? now + s * 1000 : after && !Number.isNaN(Date.parse(after)) ? Date.parse(after) : reset > 0 ? reset * 1000 : now + 60_000;
  return Math.min(Math.max(until, now + 1000), now + 3_600_000);
}
/** The name of the next page. Sentry always names one, and "results" says if there is anything on it. */
export function nextOf(link: string | null): string | null {
  for (const part of (link ?? "").split(/,\s*(?=<)/)) if (/;\s*rel="next"/.test(part) && /;\s*results="true"/.test(part)) return part.match(/;\s*cursor="([\w:.-]+)"/)?.[1] ?? null;
  return null;
}
const count = (v: unknown) => { const n = Number(v); return Number.isSafeInteger(n) && n >= 0 ? n : 0; };
const moment = (v: unknown) => { const d = new Date(typeof v === "string" ? v : NaN); return Number.isNaN(+d) ? null : d; };

/** Reads the open issues of one project. It has no function that writes, and the token needs no more than event:read. */
export class Sentry {
  private rule: SentryRule; private token: string; private now: () => number;
  constructor(rule: SentryRule, token: string, now: () => number = Date.now) { this.rule = rule; this.token = token; this.now = now; }
  private async get(at: string, query: Record<string, string>): Promise<{ body: any; next: string | null }> {
    const r = await fetch(`${this.rule.url}/api/0/organizations/${encodeURIComponent(this.rule.organization)}/issues/${at}?${new URLSearchParams(query)}`, { headers: { authorization: `Bearer ${this.token}`, accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(20_000) })
      .catch(() => { throw new Away("Sentry does not answer"); });
    if (r.status === 429) { await r.body?.cancel(); const until = waitOf(r.headers, this.now()); throw new Away("Sentry asks to come back later, because there were too many requests", until); }
    // What Sentry writes in an answer is not repeated. It can hold anything.
    if (!r.ok) { await r.body?.cancel(); throw new Away(r.status === 401 ? `Sentry does not accept ${this.rule.secret}` : r.status === 403 ? `${this.rule.secret} may not read this. It needs the permission event:read` : r.status === 404 ? "Sentry has no such organization, project, environment or issue. An environment is only there after its first error" : `Sentry answered with ${r.status}`); }
    let text = ""; const read = new TextDecoder();
    try { for await (const part of r.body!) { text += read.decode(part, { stream: true }); if (text.length > MAX) break; } } catch { throw new Away("Sentry stopped in the middle of an answer"); }
    if (text.length > MAX) throw new Away("Sentry's answer is too large");
    try { return { body: JSON.parse(text), next: nextOf(r.headers.get("link")) }; } catch { throw new Away("Sentry's answer is not JSON"); }
  }
  /** Page by page, the newest first. Returns true at the end, or false if there are more than it reads. */
  async *issues(): AsyncGenerator<Issue[], boolean> {
    for (let page = 0, cursor: string | null = ""; cursor !== null; page++) {
      if (page === PAGES) return false;
      const r: { body: any; next: string | null } = await this.get("", { project: this.rule.project, environment: this.rule.environment, query: "is:unresolved", sort: "date", limit: "100", ...(cursor ? { cursor } : {}) });
      if (!Array.isArray(r.body)) throw new Away("Sentry's answer is not a list of issues");
      yield r.body.flatMap((x: any): Issue[] => { const first_seen = moment(x?.firstSeen), last_seen = moment(x?.lastSeen), number = String(x?.id ?? ""); return /^\d{1,30}$/.test(number) && first_seen && last_seen ? [{ number, events: count(x.count), users: count(x.userCount), first_seen, last_seen }] : []; });
      cursor = r.next;
    }
    return true;
  }
  /** The newest event of an issue, cleaned. */
  async latest(number: string): Promise<{ report: Report; at: Date | null }> {
    const { body } = await this.get(`${number}/events/latest/`, { environment: this.rule.environment });
    return { report: reportOf(body), at: moment(body?.dateCreated) };
  }
}
/** Made here and not taken from Sentry's answer, so it cannot lead anywhere else. */
export const pageOf = (s: SentryRule, number: string) => `${s.url}/organizations/${encodeURIComponent(s.organization)}/issues/${number}/`;
