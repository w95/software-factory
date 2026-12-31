import type { Preview, Run } from "../engine/store.ts";
import type { Component, Definition, PreviewRule, StartRule } from "../engine/types.ts";
import type { Question, Version } from "../web/view.ts";

const HOUR = 3_600_000;
/** From its start, and from the last visit. The start counts as the first visit. */
export const LIFE = 24 * HOUR, IDLE = HOUR;
export const closesAt = (p: Pick<Preview, "started_at" | "visited_at">) => Math.min(+p.started_at + LIFE, Math.max(+p.started_at, +(p.visited_at ?? 0)) + IDLE);

/** What a preview of this question shows, or null if there is none: only an approval of exactly the change on the page, of a product that can be previewed. */
export function previewed(d: Definition, run: Run, q: Question): { id: string; c: Component & { start: StartRule; preview: PreviewRule }; change: Version } | null {
  const parts = Object.entries(d.products[run.product]?.components ?? {}), [id, c] = parts[0] ?? [];
  if (q.why !== "approval" || !q.exact || q.changes.length !== 1 || parts.length !== 1 || d.stages[q.topic.split(/[@#/]/)[0]!]?.output !== "change_set") return null;
  return id && c?.start && c.preview ? { id, c: { ...c, start: c.start, preview: c.preview }, change: q.changes[0]! } : null;
}

/** "https://*.preview.example.com" or "https://*-preview.example.com" in parts. "end" is all after the star. "http" and a port are for trying it on one machine. */
export function previewAddress(pattern: string): { of: (name: string) => string; end: string; https: boolean } {
  const m = pattern.match(/^(https?):\/\/\*([.-][a-z0-9][a-z0-9.-]*)(:\d+)?$/); if (!m) throw new Error(`"${pattern}" is not an address like https://*.preview.example.com`);
  return { of: (name) => pattern.replace("*", name), end: m[2]!, https: m[1] === "https" };
}
