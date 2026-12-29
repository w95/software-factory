import { hashOf } from "./hash.ts";
import type { ContextPack, Definition, KnowledgeNote, Product, SourceCheck } from "./types.ts";

const ORDER = ["decision", "convention", "lesson", "runbook", "fact"];

/**
 * Chooses what an agent gets to read. The same inputs give the same pack, and the pack says
 * what it left out and why. A note whose source no longer supports it is withheld, not
 * passed on with a warning.
 */
export async function buildContext(d: Definition, product: Product, at: { stage: string; component: string | null; components: string[] }, today: string, check: SourceCheck): Promise<ContextPack> {
  const wanted = at.component ? [at.component] : at.components;
  const relevant = d.knowledge.filter((n) => n.product === product.id && (n.stages.length === 0 || n.stages.includes(at.stage)) && (n.components.length === 0 || n.components.some((c) => wanted.includes(c))));
  const specific = (n: KnowledgeNote) => (n.components.length ? 0 : 1);
  relevant.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || specific(a) - specific(b) || (a.id < b.id ? -1 : 1));
  const notes: ContextPack["notes"] = [], left_out: ContextPack["left_out"] = [];
  let room = d.limits.context_chars;
  for (const n of relevant) {
    if (n.review_by && n.review_by < today) { left_out.push({ id: n.id, reason: "past its review date" }); continue; }
    let supported = true;
    for (const s of n.sources) if (!(await check(product, s))) supported = false;
    if (!supported) { left_out.push({ id: n.id, reason: "its source changed" }); continue; }
    if (n.text.length > room) { left_out.push({ id: n.id, reason: "no room" }); continue; }
    room -= n.text.length;
    notes.push({ id: n.id, text: n.text });
  }
  return { notes, left_out, hash: hashOf(notes) };
}
