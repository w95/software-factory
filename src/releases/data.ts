import type { LiveRule } from "../engine/types.ts";

/** Does a file change stored data? "**" stands for any folders, "*" for a part of one name. */
export function touchesData(rule: LiveRule, folder: string, files: string[]): string[] {
  const at = folder === "." || !folder ? "" : `${folder.replace(/\/+$/, "")}/`;
  const all = rule.data.map((g) => new RegExp(`^${(at + g).replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*\/|\*\*|\*/g, (m) => (m === "**/" ? "(?:.*/)?" : m === "**" ? ".*" : "[^/]*"))}$`));
  return files.filter((f) => all.some((r) => r.test(f)));
}
