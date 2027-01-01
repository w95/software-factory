import type { SourceCheck } from "../engine/types.ts";
import type { Repos } from "./git.ts";

/**
 * Is the file that backs up a knowledge note still there, on the main branch of one of the product's repositories, and does it
 * still say what the note relies on? "Could not check" is a no: the note is then left out, and the log says so.
 */
export function sourceCheck(repos: Repos, keepMs = 30_000): SourceCheck {
  // Many notes are checked at once, so the answer to "what is the newest version" is kept for a moment.
  const heads = new Map<string, { at: number; head: Promise<string> }>();
  return async (product, source) => {
    const seen = new Set<string>(), wanted = source.path.replace(/^\.\//, "");
    for (const c of Object.values(product.components)) {
      if (seen.has(c.repository)) continue; seen.add(c.repository);
      // A trial reads the files as they were when its task was new.
      const name = `${c.repository} ${c.at?.commit ?? ""}`;
      try {
        let h = heads.get(name);
        if (!h || Date.now() - h.at > keepMs) heads.set(name, (h = { at: Date.now(), head: repos.head(c) }));
        const text = (await repos.read(c, await h.head, null, [wanted]))[wanted];
        if (typeof text === "string" && (!source.contains || text.includes(source.contains))) return true;
      } catch { heads.delete(name); }
    }
    return false;
  };
}
