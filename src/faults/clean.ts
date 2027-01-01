/**
 * What may stay of a report. An error message holds whatever a visitor typed, and a report holds the visitor too. Everything that is
 * not named here is dropped before anything is saved: the user, IP addresses, headers, cookies, the body, local variables and the trail before the error.
 */
export interface Frame { file: string; function: string; line: number; /** Code of the product, not of a library. */ own: boolean; code: [number, string][]; }
export interface Report { /** Null if it fits no strict pattern. Then no test can look for it. */ type: string | null; message: string; /** Where in the product it happened, such as "app/views.py, search". */ place: string | null; frames: Frame[]; method: string | null; path: string | null; release: string | null; }

/** Names of classes in any language. Only such a name leaves the factory or reaches a second agent. */
const TYPE = /^(?=.{2,100}$)[A-Za-z_$][\w$]*(?:(?:\.|::|\\)[A-Za-z_$][\w$]*)*$/;
const FILE = /^(?=.{1,160}$)[\w@+-][\w@+.-]*(?:\/[\w@+.-]+)*$/, FUNCTION = /^(?=.{1,80}$)[\w$]+(?:[.:][\w$]+)*$/, RELEASE = /^[\w@+./:-]{1,200}$/, COMMIT = /[0-9a-f]{7,40}/;
export const typeOf = (v: unknown): string | null => (typeof v === "string" && TYPE.test(v) ? v : null);

const EMAIL = /[\p{L}\p{N}._%+'-]+(?:@|%40)[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/giu;
/** Blanks what looks like it belongs to somebody. A name in a sentence looks like any other word, so it cannot be found. */
export function blank(text: string): string {
  return text
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, "$1[removed]@")
    .replace(/(https?:\/\/[^\s?#"'<>]*)[?#][^\s"'<>]*/gi, "$1?[removed]")
    .replace(EMAIL, "[email]")
    .replace(/\b(bearer|basic|token)\s+[\w.~+/=-]{8,}/gi, "$1 [removed]")
    .replace(/\b((?:[\w-]*(?:passw(?:or)?d|passwd|pwd|secret|token|api[_-]?key|apikey|session(?:id)?|cookie|authorization|credential)[\w-]*)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;&)}\]]+)/gi, "$1[removed]")
    .replace(/\beyJ[\w-]+\.[\w-]+(?:\.[\w-]*)?/g, "[token]")
    .replace(/(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?![\w.]*\d)/g, "[address]")
    .replace(/(?<![\w:])(?:[0-9a-f]{1,4}:){2,7}(?::?[0-9a-f]{1,4}){1,7}(?![\w:])|(?<![\w:])(?:[0-9a-f]{1,4}:){1,7}:(?![\w:])/gi, "[address]")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "[token]")
    // Long and mixed: a key and not a word. A long name in code has parts that are words or short numbers.
    .replace(/(?<![\w/.-])(?=[A-Za-z0-9+/_=-]*\d)(?=[A-Za-z0-9+/_=-]*[A-Za-z])[A-Za-z0-9+/_=-]{20,}/g, (x) => (x.split(/[_/-]/).every((part) => /^(?:[A-Za-z]*|\d{1,4})$/.test(part)) ? x : "[token]"))
    .replace(/(?<![\w.])\+?\d(?:[\s().-]?\d){6,}(?!\w)/g, "[number]");
}
const line = (v: unknown, max: number) => blank((typeof v === "string" ? v : "").replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ")).slice(0, max);
/** The path alone. What follows "?" or "#" is what somebody typed or a key. */
function pathOf(url: unknown): string | null {
  if (typeof url !== "string" || !url) return null;
  let p = url.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, "").split(/[?#;]/)[0] || "/";
  try { p = decodeURIComponent(p); } catch { /* the rules below still count */ }
  return `/${p.split("/").filter(Boolean).map((x) => { const y = line(x, 80); return y !== x || /^[A-Za-z0-9_-]{20,}$/.test(x) || /\s/.test(x) ? "[removed]" : y; }).join("/")}`.slice(0, 300);
}
const fileOf = (f: any): string => { for (const x of [f?.filename, f?.module]) { const p = typeof x === "string" ? x.replace(/^(?:[a-z][a-z0-9+.-]*:\/\/\/?)?(?:\.{0,2}\/)*/i, "") : ""; if (FILE.test(p) && !p.split("/").includes("..")) return p; } return ""; };

/** Reads one event of Sentry. Whatever has another form than expected is left out, never passed on. */
export function reportOf(event: any): Report {
  const entries: any[] = Array.isArray(event?.entries) ? event.entries : [], of = (type: string) => entries.find((e) => e?.type === type)?.data;
  // Of a chain of exceptions the last one is what came out at the end.
  const values: any[] = Array.isArray(of("exception")?.values) ? of("exception").values.filter((x: any) => x && typeof x === "object") : [], last = values.at(-1);
  const raw: any[] = (Array.isArray(last?.stacktrace?.frames) ? last.stacktrace.frames : []).filter((f: any) => f && typeof f === "object");
  const own = raw.filter((f) => f.inApp === true).slice(-12), some = raw.filter((f) => own.includes(f) || raw.indexOf(f) >= raw.length - 6).slice(-18);
  const frames = some.map((f): Frame => ({ file: fileOf(f), function: FUNCTION.test(String(f.function ?? "")) ? f.function : "", line: Number.isInteger(f.lineNo) ? f.lineNo : 0, own: f.inApp === true,
    code: f.inApp === true && Array.isArray(f.context) ? f.context.filter((c: any) => Array.isArray(c) && Number.isInteger(c[0]) && typeof c[1] === "string").slice(0, 15).map((c: any): [number, string] => [c[0], `${/^[ \t]*/.exec(c[1])![0].slice(0, 40)}${line(c[1].trim(), 240)}`]) : [] }));
  const at = frames.findLast((f) => f.own && f.file) ?? null, q = of("request"), method = typeof q?.method === "string" && /^[A-Z]{3,10}$/.test(q.method) ? q.method : null;
  const release = typeof event?.release === "string" ? event.release : event?.release?.version, named = typeof release === "string" && RELEASE.test(release) && !(release.match(EMAIL) && !COMMIT.test(release) && !/@\d/.test(release)) ? release : null;
  return { type: typeOf(last?.type ?? event?.metadata?.type), message: line(last?.value ?? event?.metadata?.value ?? event?.message, 1000), place: at && `${at.file}${at.function ? `, ${at.function}` : ""}`, frames, method, path: q ? pathOf(q.url) : null, release: named };
}

const wordsOf = (t: string) => t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/**
 * Eight words in a row of the error message, if they are in this text too. Otherwise an agent could hand on what a visitor typed, to one
 * that should not read it. Null: nothing was copied.
 */
export function copied(outside: unknown, text: string): string | null {
  const said = (Array.isArray(outside) ? outside : []).flatMap((t) => String(t).split("\n")).filter((l) => l.startsWith("Message: ")).map((l) => wordsOf(l.slice(9))), there = ` ${wordsOf(text).join(" ")} `;
  for (const w of said) for (let n = 0; n + 8 <= w.length; n++) { const part = w.slice(n, n + 8).join(" "); if (there.includes(` ${part} `)) return part; }
  return null;
}

/** Names the run, its commits and its messages, so it is made from the two checked names alone. */
export const titleOf = (r: Pick<Report, "type" | "place">) => `${r.type ?? "An error"}${r.place ? ` in ${r.place}` : ""}`;
/** For the agent that looks for the cause, and for nobody else. */
export function outsideOf(r: Report, o: { events: number; users: number; first_seen: Date; last_seen: Date }): string[] {
  const day = (d: Date) => d.toISOString().slice(0, 16).replace("T", " ");
  return [
    [`Exception: ${r.type ?? "not known"}`, `Message: ${r.message || "(none)"}`, ...(r.path ? [`Request: ${r.method ?? "?"} ${r.path}`] : []), `Version that reported it: ${r.release ?? "not known"}`, `Seen ${o.events} times, by ${o.users} people, first ${day(o.first_seen)} and last ${day(o.last_seen)} (UTC)`].join("\n"),
    r.frames.length ? `The way to the error, the last step at the end:\n${r.frames.map((f) => `\n${f.file || "(unknown file)"}${f.line ? `:${f.line}` : ""}${f.function ? `, in ${f.function}` : ""}${f.own ? "" : " (a library)"}${f.code.map(([n, t]) => `\n${n === f.line ? "=>" : "  "} ${n} ${t}`).join("")}`).join("\n")}` : "The report holds no stack.",
  ];
}
