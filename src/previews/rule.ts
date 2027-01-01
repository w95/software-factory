import type { Preview, Run } from "../engine/store.ts";
import type { Body, Component, Definition, PreviewRule, StartRule } from "../engine/types.ts";
import type { Question, Version } from "../web/view.ts";

const HOUR = 3_600_000;
/** From its start, and from the last visit. The start counts as the first visit. */
export const LIFE = 24 * HOUR, IDLE = HOUR;
export const closesAt = (p: Pick<Preview, "started_at" | "visited_at">) => Math.min(+p.started_at + LIFE, Math.max(+p.started_at, +(p.visited_at ?? 0)) + IDLE);

/** Where a prototype answers in its sandbox. The cluster opens this port as soon as a factory has a stage for designs, see src/cluster.ts. */
export const PROTOTYPE_PORT = 4173;
export type Shown = { kind: "change"; id: string; c: Component & { start: StartRule; preview: PreviewRule }; change: Version } | { kind: "prototype"; design: Body };
/** What a person should know before opening it, and the path that answers as soon as it is there. */
export const aboutOf = (s: Shown) => (s.kind === "change" ? s.c.preview.about : "This is a prototype. Every state and every way through it opens, but nothing behind it is real and nothing is saved.");
export const readyOf = (s: Shown) => (s.kind === "change" ? s.c.start.ready : "/index.html");

/** What a preview of this question shows, or null if there is none: only an approval of exactly the prototype or the change on the page. A change also needs a product that can be previewed. */
export function previewed(d: Definition, run: Run, q: Question): Shown | null {
  if (q.why === "approval" && q.design) return (q.design.prototype?.files ?? []).some((f: { name: string }) => f.name === "index.html") ? { kind: "prototype", design: q.design } : null;
  const parts = Object.entries(d.products[run.product]?.components ?? {}), [id, c] = parts[0] ?? [];
  if (q.why !== "approval" || !q.exact || q.changes.length !== 1 || parts.length !== 1 || d.stages[q.topic.split(/[@#/]/)[0]!]?.output !== "change_set") return null;
  return id && c?.start && c.preview ? { kind: "change", id, c: { ...c, start: c.start, preview: c.preview }, change: q.changes[0]! } : null;
}

/** "https://*.example.com" in parts. "http" and a port are for trying it on one machine. */
export function previewAddress(pattern: string): { of: (name: string) => string; domain: string; https: boolean } {
  const m = pattern.match(/^(https?):\/\/\*\.([a-z0-9.-]+)(:\d+)?$/); if (!m) throw new Error(`"${pattern}" is not an address like https://*.example.com`);
  return { of: (name) => pattern.replace("*", name), domain: m[2]!, https: m[1] === "https" };
}
