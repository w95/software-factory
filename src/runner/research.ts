import { NotYet } from "../engine/types.ts";
import type { Check, Component, Remark } from "../engine/types.ts";
import { placeOf } from "../quality/problems.mjs";
import { ToolRefused, type ModelGateway } from "./gateway.ts";
import type { Home } from "./home.ts";
import { labelOf } from "./label.ts";

/** Spaces and line breaks do not count, everything else does. */
const plain = (t: unknown) => String(t ?? "").replace(/\s+/g, " ").trim();
const ISSUE = /^\/([^/]+)\/([^/]+)\/issues\/(\d+)$/, COMMENT = /^#issuecomment-(\d+)$/;
/** What the tool says when there is no such issue. Everything else can be a disturbance, and that is no verdict about the source. */
const ABSENT = /\b(?:404|410)\b|not found|could not resolve/i;
/** The most pages of comments to look through, with 100 on each. */
const PAGES = 10;
type Read = { text: string; note?: string } | { gone: string };
interface Parts { home: Home; repos: { read(c: Component, commit: string, patch: null, files: string[]): Promise<Record<string, string | null>> }; gateway: ModelGateway }

/**
 * Opens every source that research named, again and without the agent, and looks for the quoted words in it. This shows
 * that the words are there. It does not show that they support the claim: the person who chooses reads both.
 * It never opens an address itself. Issues come through the gateway, with a key that can do nothing else.
 */
export function sourcesCheck(p: Parts): Check {
  return async (g) => {
    const { problems, code } = g.artifact.body as any, allowed = g.product.research?.repositories ?? [], by = g.author!;
    const wanted = (problems as any[]).flatMap((x) => [...x.claims.map((c: any) => ({ id: x.id, source: c.source, quote: c.quote })), { id: x.id, source: x.today.file, quote: x.today.quote }]) as { id: string; source: string; quote: string }[];
    const name = by.settings.tools.find((t) => t.endsWith(".issue_read"))!, label = labelOf(g.key), run = g.key.split("/")[0]!;
    const seen = new Map<string, Promise<Read>>(), bad: string[] = [], remarks: Remark[] = [], log: string[] = [];
    let pass: ReturnType<ModelGateway["open"]> | null = null;
    const ask = async (args: Record<string, unknown>): Promise<any> => {
      // Only this tool, for a few minutes, and next to no money: it needs no model.
      pass ??= p.gateway.open(label, { run, product: g.product.id, stage: g.stage.id, role: by.id }, { ...by.settings, tools: [name], budget_usd: 0.01, minutes: 10 }, allowed);
      let text: string;
      try { text = await p.gateway.tool(await pass, name, args); }
      catch (e) { if (e instanceof ToolRefused && ABSENT.test(e.message)) return null; throw new NotYet(`a source cannot be opened now: ${(e as Error).message.slice(0, 300)}`); }
      try { return JSON.parse(text); } catch { throw new Error(`${name} answered something that is not JSON: ${text.slice(0, 200)}`); }
    };
    const issue = async (u: URL): Promise<Read> => {
      const m = u.pathname.match(ISSUE), c = u.hash.match(COMMENT);
      if (u.hostname !== "github.com" || !m || u.search || (u.hash && !c)) return { gone: `only issues of ${allowed.join(", ")} can be opened, with an address like https://github.com/${allowed[0]}/issues/1 or https://github.com/${allowed[0]}/issues/1#issuecomment-2` };
      if (!allowed.some((x) => x.toLowerCase() === `${m[1]}/${m[2]}`.toLowerCase())) return { gone: `${m[1]}/${m[2]} may not be read. Allowed: ${allowed.join(", ")}` };
      const at = { owner: m[1]!, repo: m[2]!, issue_number: Number(m[3]) };
      if (!c) {
        const i = await ask({ method: "get", ...at }); if (!i) return { gone: "there is no such issue" };
        return { text: `${i.title ?? ""}\n${i.body ?? ""}`, ...(i.state === "closed" ? { note: `It is closed${i.state_reason ? ` (${plain(i.state_reason).replaceAll("_", " ").slice(0, 40)})` : ""}. It may be solved, or nobody wanted it.` } : {}) };
      }
      for (let page = 1; page <= PAGES; page++) {
        const r = await ask({ method: "get_comments", ...at, page, perPage: 100 }); if (!r) return { gone: "there is no such issue" };
        const list = (Array.isArray(r) ? r : r.comments ?? []) as any[], found = list.find((x) => String(x.id) === c[1] || String(x.html_url ?? "").endsWith(u.hash));
        if (found) return { text: String(found.body ?? "") };
        if (list.length < 100) break;
      }
      return { gone: "there is no such comment" };
    };
    const file = async (component: string, name: string): Promise<Read> => {
      const c = g.product.components[component], commit = code?.[component]; if (!c || typeof commit !== "string") throw new Error(`the commit of ${component} is not known`);
      const text = (await p.repos.read(c, commit, null, [name]))[name];
      return text == null ? { gone: "there is no such file" } : { text };
    };
    const open = (source: string): Promise<Read> => { const at = placeOf(source)!; return at.url ? issue(at.url) : file(at.component!, at.file!); };
    try {
      for (const w of wanted) {
        if (!seen.has(w.source)) seen.set(w.source, open(w.source));
        const r = await seen.get(w.source)!, there = !("gone" in r) && plain(r.text).includes(plain(w.quote));
        if ("gone" in r) bad.push(`${w.id}: ${w.source} does not open: ${r.gone}`);
        else if (!there) bad.push(`${w.id}: ${w.source} does not say "${plain(w.quote)}". Copy the exact words. Words from a comment need the address of that comment`);
        else if (r.note && !remarks.some((x) => x.title.endsWith(w.source))) remarks.push({ title: `${w.id}: ${w.source}`, text: r.note });
        log.push(`${there ? "found    " : "not found"}  ${w.id}  ${w.source}\n           "${plain(w.quote)}"`);
      }
    } finally { if (pass) await p.gateway.revoke(label).catch(() => {}); }
    const evidence = [p.home.save(g.key, "sources.txt", `${log.join("\n")}\n`)];
    return { pass: !bad.length, detail: bad.length ? bad.join("\n") : `${seen.size} sources opened, every quote is there. Whether it supports the claim is yours to judge.`, remarks, evidence };
  };
}
