import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { hashOf } from "../engine/hash.ts";
import type { Definition, Role } from "../engine/types.ts";
import { measurable } from "./tasks.ts";

/** Changes with everything that can change the work of a role: its text, model, tools and limits. */
export const printOf = (r: Role): string => hashOf({ harness: r.harness, model: r.model, tools: r.tools, budget_usd: r.budget_usd, minutes: r.minutes, text: r.text }).slice(0, 16);

interface Accepted { print: string; trial: string; by: string; at: string; }
const file = (root: string) => path.join(root, "trials.json");
function read(root: string): Record<string, Accepted> { return existsSync(file(root)) ? JSON.parse(readFileSync(file(root), "utf8")) : {}; }

/** Writes down which version of a role a person accepted, and because of which trial. */
export function accept(root: string, role: string, a: Accepted) { const all = { ...read(root), [role]: a }; writeFileSync(file(root), `${JSON.stringify(Object.fromEntries(Object.entries(all).sort(([x], [y]) => (x < y ? -1 : 1))), null, 2)}\n`); }

/** Hints that stop nothing: the roles that a trial could measure and that are not as the last accepted trial left them. */
export function unmeasured(root: string, d: Definition): string[] {
  let all: Record<string, Accepted>; try { all = read(root); } catch (e) { return [`trials.json cannot be read: ${(e as Error).message}`]; }
  return [...measurable(d).keys()].flatMap((role) => { const a = all[role]; return !a ? [`The role ${role} has no accepted trial. "trial start" compares two versions of it`] : a.print !== printOf(d.roles[role]!) ? [`The role ${role} changed after ${a.trial}, which ${a.by} accepted on ${a.at.slice(0, 10)}. Nobody measured it as it is now`] : []; });
}
