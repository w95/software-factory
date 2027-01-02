// A review without an engine: a pretend reviewer, a pretend sandbox, and everything between them real.
import { hashOf } from "../src/engine/hash.ts";
import type { AgentInput, Body, Component, GateInput } from "../src/engine/types.ts";
import { reviewCheck } from "../src/runner/review.ts";

export const part = (file: string, ...lines: string[]) => `diff --git a/${file} b/${file}\nindex ${hashOf(lines).slice(0, 7)}..1 100644\n--- a/${file}\n+++ b/${file}\n@@ -1,9 +1,9 @@\n${lines.map((l) => `+${l}`).join("\n")}\n`;
export const app = (more: Partial<Component> = {}) => ({ path: ".", commands: { proof: "check {file}" }, env: {}, ...more }) as unknown as Component;

/** A check with a pretend reviewer and a pretend sandbox. "fails" decides how a test ends there. */
export function bench(c = app()) {
  const kept = new Map<string, string>(), asked: AgentInput[] = [], ran: string[] = [], x = { answer: (i: AgentInput): Body => ({ findings: [], finished: true, read: [...i.review!.reading.deep, ...i.review!.reading.normal, ...i.review!.reading.light], cut: "" }), code: (_: string): { code: number; output: string } => ({ code: 0, output: "1 passed" }) };
  const done = new Map<string, Body>(), files: Record<string, string> = {};
  const box = { write: async (f: Record<string, string | Buffer>) => { for (const [k, v] of Object.entries(f)) files[k] = String(v); }, read: async () => null, close: async () => {}, run: async (command: string) => {
    if (/test -e /.test(command)) return { code: 1, output: "" }; const m = command.match(/check .*?(tests\/\w+\.py)/); if (!m) return { code: 0, output: "" };
    const text = Object.entries(files).find(([k]) => k.endsWith(m[1]!))![1]; ran.push(text); return x.code(text); } };
  const parts = { home: { recall: (k: string) => (kept.has(k) ? JSON.parse(kept.get(k)!) : null), remember: (k: string, v: unknown) => { kept.set(k, JSON.stringify(v)); }, save: (_: string, name: string) => ({ name, path: name, sha256: "" }) }, sandboxes: { find: async () => null, create: async () => box }, repos: { archive: async () => Buffer.from(""), copy: async () => Buffer.from(""), head: async () => "b", files: async () => [], read: async () => ({}), touched: async () => [] } } as any;
  const check = reviewCheck(parts, { work: async (i) => { if (!done.has(i.key)) { asked.push(i); done.set(i.key, x.answer(i)); } return { body: done.get(i.key)!, cost_usd: 0.2 }; } });
  const at = (n: number, patch: string, more: Record<string, unknown> = {}, settings: Record<string, unknown> = {}) => check({ failed: [], key: `run/build@1#1/app/${n}/review`, component: "app", artifact: { type: "change", hash: "h", body: { base: "b", patch } }, product: { title: "P", components: { app: c } }, feature: { title: "Share" }, earlier: {}, task: "Do it", allow_hosts: [], reviewer: { id: "reviewer", settings: { model: "m", harness: "claude-code", tools: [], budget_usd: 1, minutes: 1, text: "", ...settings } }, ...more } as unknown as GateInput);
  return { x, at, asked, ran, list: () => asked.at(-1)!.review!.reading };
}
export const found = (title = "Anyone can share") => ({ title, file: "src/a.py", line: 1, why: "No check", kind: "security", impact: "normal", test: { path: "tests/test_x.py", proof: `proof of ${title}`, control: "control" } });
