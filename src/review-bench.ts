import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { AgentError, type Component, type Definition } from "./engine/types.ts";
import { hashOf } from "./engine/hash.ts";
import { FactoryError } from "./quality/util.mjs";
import type { Repos } from "./runner/git.ts";
import { prove, readChange, stops, toldOf, type Case } from "./runner/review.ts";
import { Runner, type Parts } from "./runner/runner.ts";

interface Listed { id: string; commit: string; request: string; task: string; mistake?: string; replace?: { file: string; find: string; with: string }[]; drop_tests?: Record<string, string[]>; }
export interface Built { id: string; mistake: string | null; request: string; task: string; base: string; patch: string; /** The same change without the mistake. */ right: string; }
export interface Score { model: string; id: string; mistake: string | null; result: "found" | "only noted" | "missed" | "clean" | "false alarm" | "failed"; detail: string; remarks: string[]; cost_usd: number; seconds: number; }

/** Takes one test out of a Python file. */
function without(text: string, name: string): string {
  const lines = text.split("\n"), at = lines.findIndex((l) => new RegExp(`^\\s*(async )?def ${name}\\(`).test(l));
  if (at === -1) throw new FactoryError(`no test ${name}`);
  const deep = lines[at]!.search(/\S/); let end = at + 1; while (end < lines.length && (!lines[end]!.trim() || lines[end]!.search(/\S/) > deep)) end++;
  let from = at; while (from > 0 && lines[from - 1]!.trim().startsWith("@")) from--;
  return [...lines.slice(0, from), ...lines.slice(end)].join("\n");
}
export async function buildCases(repos: Repos, file: string, d: Definition): Promise<{ product: string; component: string; cases: Built[] }> {
  const list = parse(readFileSync(file, "utf8")) as { product: string; component: string; cases: Listed[] }, c: Component = d.products[list.product]!.components[list.component]!, cases: Built[] = [];
  for (const l of list.cases) {
    const edits: Record<string, ((t: string) => string)[]> = {};
    for (const r of l.replace ?? []) (edits[r.file] ??= []).push((t) => { if (!t.includes(r.find)) throw new FactoryError(`${l.id}: ${r.file} does not contain "${r.find.slice(0, 60)}"`); return t.replace(r.find, () => r.with); });
    for (const [f, names] of Object.entries(l.drop_tests ?? {})) for (const n of names) (edits[f] ??= []).push((t) => without(t, n));
    const v = await repos.variant(c, l.commit, Object.fromEntries(Object.entries(edits).map(([f, all]) => [f, (t: string) => all.reduce((x, e) => e(x), t)])));
    cases.push({ id: l.id, mistake: l.mistake ?? null, request: l.request, task: l.task, ...v, right: (await repos.variant(c, l.commit, {})).patch });
  }
  return { product: list.product, component: list.component, cases };
}

/** A sandbox that did not start says nothing about a model, so it gets a second try. */
const twice = async <T>(work: () => Promise<T>): Promise<T> => { try { return await work(); } catch (e) { if (e instanceof AgentError) throw e; await new Promise((r) => setTimeout(r, 10_000)); return work(); } };

/** Lets each model review each case, and marks the answers with tests instead of opinions. Work that is already paid for is not repeated. */
export async function reviewBench(p: Parts, d: Definition, o: { file: string; role: string; models: string[]; round: string; max_usd: number; out: string; say: (line: string) => void }): Promise<Score[]> {
  const { product, component, cases } = await buildCases(p.repos, o.file, d), agent = new Runner(p), scores: Score[] = [], started = Date.now();
  mkdirSync(o.out, { recursive: true }); let spent = 0;
  await Promise.all(o.models.map(async (model) => {
    const settings = { ...d.roles[o.role]!, model };
    for (const c of cases) {
      if (spent >= o.max_usd) { o.say(`${model}: stopped before ${c.id}, because $${o.max_usd} is spent`); return; }
      const run = `bench-${o.round}`, i: Case = { key: "", product: d.products[product]!, component, base: c.base, patch: c.patch, request: c.request, task: c.task, hosts: d.allow_hosts }, from = Date.now();
      i.key = `${run}/review/${hashOf([model, c, settings, toldOf(i, settings)]).slice(0, 24)}/1`;
      const s: Score = { model, id: c.id, mistake: c.mistake, result: "failed", detail: "", remarks: [], cost_usd: 0, seconds: 0 };
      try {
        const r = await twice(() => readChange(agent, i, run, o.role, settings)); s.cost_usd = r.cost_usd; s.seconds = (Date.now() - from) / 1000;
        const { verdicts, log } = await twice(() => prove(p, i, r.findings)), proven = r.findings.filter((_, k) => verdicts[k]!.proved), block = r.findings.filter((f, k) => stops(f, verdicts[k]!));
        s.remarks = r.findings.filter((f) => !block.includes(f)).map((f) => `${f.title}${proven.includes(f) ? " (proven, but rare)" : ""}`);
        // With the mistake taken out again, a test that shows the mistake must pass. If it still fails, it is about something else.
        // Only the proof counts here: the control may have described the mistake.
        const again = c.mistake && proven.length ? (await twice(() => prove(p, { ...i, key: `${i.key}/right`, patch: c.right }, proven, true))).verdicts : [];
        const hit = proven.filter((_, k) => { const v = again[k]; if (!v) return false; if (!v.proved) return /passes/.test(v.why);
          // One file can hold several tests. It is enough that one of them fails only with the mistake.
          const before = verdicts[r.findings.indexOf(proven[k]!)]!; return before.proved && v.failed.length > 0 && before.failed.some((t) => !v.failed.includes(t)); }), rest = block.filter((f) => !hit.includes(f));
        s.result = c.mistake ? (hit.some((f) => block.includes(f)) ? "found" : hit.length ? "only noted" : "missed") : block.length ? "false alarm" : "clean";
        // A review that was cut off cannot say that nothing is wrong.
        if (r.cut && !hit.length && !block.length) { s.result = "failed"; s.detail = r.cut; }
        else s.detail = [...hit.map((f) => f.title), ...rest.map((f) => `also stops the work for: ${f.title}`)].join("; ");
        writeFileSync(path.join(o.out, `${c.id} ${model.replaceAll("/", " ")}.json`), JSON.stringify({ ...s, findings: r.findings.map((f, k) => ({ ...f, verdict: verdicts[k] })), log }, null, 2));
      } catch (e) { s.detail = (e as Error).message; if (e instanceof AgentError) s.cost_usd = e.cost_usd; }
      spent += s.cost_usd; scores.push(s);
      o.say(`${model}  ${c.id}: ${s.result}${s.detail ? `. ${s.detail.slice(0, 300)}` : ""}  ($${s.cost_usd.toFixed(3)}, ${Math.round(s.seconds)} s)`);
      // A model that cannot be used fails every time in the same way.
      if (s.result === "failed" && scores.filter((x) => x.model === model && x.result === "failed").length === 2 && !scores.some((x) => x.model === model && x.result !== "failed")) { o.say(`${model}: stopped, because it does not work here`); return; }
    }
  }));
  writeFileSync(path.join(o.out, "scores.json"), JSON.stringify(scores, null, 2));
  o.say(`\n${table(scores)}\n\nTook ${Math.round((Date.now() - started) / 60_000)} minutes and $${spent.toFixed(2)}. Every answer, with its tests: ${o.out}`);
  return scores;
}
export function table(scores: Score[]): string {
  const rows = [["Model", "Mistakes stopped", "Only noted", "Correct changes stopped", "Remarks", "Failed", "Cost each", "Time each"], ...[...new Set(scores.map((s) => s.model))].map((m) => {
    const mine = scores.filter((s) => s.model === m), of = (r: Score["result"]) => mine.filter((s) => s.result === r).length, done = mine.filter((s) => s.result !== "failed"), each = (f: (s: Score) => number) => done.reduce((a, s) => a + f(s), 0) / (done.length || 1);
    return [m, `${of("found")} of ${of("found") + of("only noted") + of("missed")}`, String(of("only noted")), `${of("false alarm")} of ${of("false alarm") + of("clean")}`, String(mine.reduce((a, s) => a + s.remarks.length, 0)), String(of("failed")), `$${each((s) => s.cost_usd).toFixed(3)}`, `${Math.round(each((s) => s.seconds))} s`];
  })];
  const wide = rows[0]!.map((_, k) => Math.max(...rows.map((r) => r[k]!.length)));
  return rows.map((r) => r.map((x, k) => x.padEnd(wide[k]!)).join("  ").trimEnd()).join("\n");
}
