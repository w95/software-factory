/** Output without the signs for colours. */
export const colourless = (output: string) => output.replace(/\u001b\[[\d;]*[A-Za-z]/g, "");

/** What one package of a workspace said. "end" is how its command ended, as its runner says it. "unknown": this runner does not say it, or nobody announced the command. */
export interface Part { name: string; task: string; lines: string[]; end: "done" | "failed" | "cut" | "started" | "unknown"; }

/** Turborepo: "@shop/db:test: text", and "@shop/db#test: text" for what it says itself about this task. */
const TURBO = /^((?:@[\w.~-]+\/)?[\w.~-]+|\/\/)([:#])([A-Za-z][\w:.-]*): ?(.*)$/;
/** pnpm -r: "packages/db test: text". It announces each command as "packages/db test$ command", and ends it with "Done" or "Failed". */
const PNPM = /^([^\s:]+) ([A-Za-z][\w:.-]*): ?(.*)$/, ANNOUNCED = /^([^\s:]+) ([A-Za-z][\w:.-]*)\$ /;

/**
 * Takes apart what several packages said at the same time, when a runner of workspaces put the package before each line. All other lines stay as they are, in "rest".
 * A line such as "test result: ok" looks like one of pnpm's too, so there only a path with a slash or an announced command counts.
 */
export function apart(lines: string[]): { rest: string[]; parts: Part[] } {
  const rest: string[] = [], parts = new Map<string, Part>(), announced = new Set(lines.flatMap((l) => { const m = l.match(ANNOUNCED); return m ? [`${m[1]} ${m[2]}`] : []; }));
  const part = (name: string, task: string) => { const key = `${name} ${task}`, p = parts.get(key) ?? { name, task, lines: [], end: "unknown" as const }; parts.set(key, p); return p; };
  for (const l of lines) {
    const t = l.match(TURBO);
    if (t) {
      const p = part(t[1]!, t[3]!), text = t[4]!;
      if (t[2] === "#" || /^\s*ELIFECYCLE\s/.test(text)) { if (/^\s*ELIFECYCLE\s|\bexited \(\d+\)|finished with error/.test(text)) p.end = "failed"; }
      else { if (p.end === "unknown" && /^cache (?:miss|hit|bypass)\b/.test(text)) p.end = "started"; p.lines.push(text); }
      continue;
    }
    const a = l.match(ANNOUNCED); if (a) { part(a[1]!, a[2]!).end = "cut"; continue; }
    const n = l.match(PNPM);
    if (!n || !(n[1]!.includes("/") || announced.has(`${n[1]} ${n[2]}`))) { rest.push(l); continue; }
    const p = part(n[1]!, n[2]!); if (n[3] === "Done") p.end = "done"; else if (n[3] === "Failed") p.end = "failed";
    // Words like these can also come from the command itself. Only the last line of a part is pnpm's.
    else { p.lines.push(n[3]!); if (p.end !== "cut") p.end = announced.has(`${p.name} ${p.task}`) ? "cut" : "unknown"; }
  }
  return { rest, parts: [...parts.values()] };
}
