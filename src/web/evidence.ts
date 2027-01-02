import type { FileChange, Proof, Said } from "../../ui/src/types.ts";
import { readPatch, type File } from "./diff.ts";

const LABEL: Record<string, string> = { "conversation.jsonl": "Conversation", "change.patch": "Patch", "test.txt": "Test output", "errors.txt": "Errors", "setup.txt": "Setup output", "security.json": "Scan result", "review.json": "Findings", "proofs.txt": "Proofs", "hidden-tests.json": "Hidden tests", "key-requests.json": "Requests with the test key", "product.log": "The product's own log", "prototype.json": "Files of the prototype", "screens.json": "What was seen on the screens" };
export const labelOfFile = (name: string) => LABEL[name] ?? name.replace(/^(approved|built)-(.+)\.png$/, (_, what, state) => `${what === "approved" ? "Approved" : "Built"}: ${state}`);

/** One changed file, line by line, in the short form that the page draws. */
export function linesOf(f: File): FileChange {
  const lines: string[] = [];
  f.lines.forEach((l, i) => { if (l.kind === "hunk") { const next = f.lines.slice(i + 1), old = next.find((x) => x.old !== null)?.old, now = next.find((x) => x.now !== null)?.now; lines.push(`@${old ?? now ?? 1},${now ?? old ?? 1}`); } else lines.push(`${l.kind === "add" ? "+" : l.kind === "del" ? "-" : " "}${l.text}`); });
  return { path: f.name, lines, ...(f.note ? { note: f.note } : {}) };
}

/** What an agent was told, what it said, what it did and what came back. */
function talkOf(content: string): Said[] {
  return content.split("\n").filter(Boolean).flatMap((l): Said[] => {
    let m: any; try { m = JSON.parse(l); } catch { return []; }
    return (Array.isArray(m?.message?.content) ? (m.message.content as any[]) : []).flatMap((c): Said[] => {
      if (c?.type === "text" && String(c.text ?? "").trim()) return [{ kind: m.type === "assistant" ? "agent" : "told", text: String(c.text) }];
      if (c?.type === "tool_use") return [{ kind: "did", title: String(c.input?.description ?? c.name), text: String(c.input?.command ?? JSON.stringify(c.input, null, 2)) }];
      if (c?.type === "tool_result") return [{ kind: "got", text: (typeof c.content === "string" ? c.content : (Array.isArray(c.content) ? c.content : []).map((t: any) => t?.text ?? "").join("\n")).slice(0, 20_000) }];
      return [];
    });
  });
}

/** A saved file as the page shows it. A file that cannot be read in its own way is shown as it is, never as empty. */
export function proofOf(name: string, content: string, intact: boolean): Proof {
  const base = { name: labelOfFile(name), intact }, files = name === "change.patch" ? readPatch(content).map(linesOf) : [], talk = name === "conversation.jsonl" ? talkOf(content) : [];
  return files.length ? { ...base, files } : talk.length ? { ...base, talk } : { ...base, text: content };
}
