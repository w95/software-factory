import { html, type Raw } from "./html.ts";

export interface File { name: string; note: string; lines: { kind: "add" | "del" | "same" | "hunk"; old: number | null; now: number | null; text: string }[]; added: number; removed: number; }
/** Reads a patch in Git's format. */
export function readPatch(patch: string): File[] {
  const files: File[] = []; let f: File | null = null, old = 0, now = 0, inside = false;
  for (const l of patch.split("\n")) {
    const m = l.match(/^diff --git (?:"?a\/(.*?)"?) (?:"?b\/(.*?)"?)$/);
    if (m) { files.push((f = { name: m[2]!, note: m[1] !== m[2] ? `was ${m[1]}` : "", lines: [], added: 0, removed: 0 })); inside = false; continue; }
    if (!f) continue;
    const h = l.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/);
    if (h) { old = Number(h[1]); now = Number(h[2]); inside = true; f.lines.push({ kind: "hunk", old: null, now: null, text: h[3]!.trim() }); continue; }
    if (!inside) { if (l.startsWith("new file")) f.note = "new file"; if (l.startsWith("deleted file")) f.note = "deleted"; if (l.startsWith("GIT binary patch")) f.note = "not text, so it cannot be shown here"; continue; }
    if (l.startsWith("+")) { f.lines.push({ kind: "add", old: null, now: now++, text: l.slice(1) }); f.added++; }
    else if (l.startsWith("-")) { f.lines.push({ kind: "del", old: old++, now: null, text: l.slice(1) }); f.removed++; }
    else if (l.startsWith(" ")) f.lines.push({ kind: "same", old: old++, now: now++, text: l.slice(1) });
  }
  return files;
}
/** What changed between two versions of the same work: the lines of one patch that are not in the other. */
export function between(before: string, after: string): { file: string; lines: { kind: "add" | "del"; text: string }[] }[] {
  const a = new Map(readPatch(before).map((f) => [f.name, f])), b = new Map(readPatch(after).map((f) => [f.name, f])), out: ReturnType<typeof between> = [];
  const said = (f?: File) => (f?.lines ?? []).filter((l) => l.kind === "add" || l.kind === "del").map((l) => (l.kind === "add" ? "+" : "-") + l.text);
  for (const name of new Set([...a.keys(), ...b.keys()])) {
    const x = said(a.get(name)), y = said(b.get(name)), lines: { kind: "add" | "del"; text: string }[] = [];
    let s = 0, ex = x.length, ey = y.length; while (s < ex && s < ey && x[s] === y[s]) s++; while (ex > s && ey > s && x[ex - 1] === y[ey - 1]) { ex--; ey--; }
    const p = x.slice(s, ex), q = y.slice(s, ey);
    if (p.length * q.length > 4_000_000) { out.push({ file: name, lines: [{ kind: "add", text: "(too much changed to show here)" }] }); continue; }
    const t = Array.from({ length: p.length + 1 }, () => new Uint32Array(q.length + 1));
    for (let i = p.length - 1; i >= 0; i--) for (let j = q.length - 1; j >= 0; j--) t[i]![j] = p[i] === q[j] ? t[i + 1]![j + 1]! + 1 : Math.max(t[i + 1]![j]!, t[i]![j + 1]!);
    // A line that is new in a patch adds or removes code. Leaving a patch undoes that.
    const say = (l: string, joined: boolean) => lines.push({ kind: (l[0] === "+") === joined ? "add" : "del", text: l.slice(1) });
    for (let i = 0, j = 0; i < p.length || j < q.length; ) if (i < p.length && j < q.length && p[i] === q[j]) { i++; j++; } else if (j >= q.length || (i < p.length && t[i + 1]![j]! >= t[i]![j + 1]!)) say(p[i++]!, false); else say(q[j++]!, true);
    if (lines.length) out.push({ file: name, lines });
  }
  return out;
}
const SIGN = { add: "+", del: "−", same: "", hunk: "" };
export const showPatch = (patch: string): Raw => html`${readPatch(patch).map((f) => html`<details class="file"${f.lines.length <= 600 ? html` open` : ""}><summary><span class="name">${f.name}</span>${f.note ? html`<span class="quiet">${f.note}</span>` : ""}<span class="count"><b class="plus">+${f.added}</b> <b class="minus">−${f.removed}</b></span></summary><div class="scroll"><table class="code">${f.lines.filter((l, i) => i > 0 || l.text).map((l) => html`<tr class="${l.kind}"><td class="n">${l.old}</td><td class="n">${l.now}</td><td class="s">${SIGN[l.kind]}</td><td class="t">${l.text}</td></tr>`)}</table></div></details>`)}`;
export const showBetween = (before: string, after: string): Raw => {
  const all = between(before, after);
  return all.length ? html`${all.map((f) => html`<div class="file"><div class="summary"><span class="name">${f.file}</span></div><div class="scroll"><table class="code">${f.lines.map((l) => html`<tr class="${l.kind}"><td class="s">${SIGN[l.kind]}</td><td class="t">${l.text}</td></tr>`)}</table></div></div>`)}` : html`<p>The code is the same. Only its starting point moved to a newer main branch.</p>`;
};
