import type { Merge, Store } from "../engine/store.ts";
import type { Component } from "../engine/types.ts";
import { undoneBy, type Place } from "./undone.ts";

interface History { after(c: Component, commits: string[]): Promise<Map<string, Place>>; }
export interface Options { store: Store; repos: History; say?: (line: string) => void; pollMs?: number; }

/**
 * Looks in the main branch what became of each merge: is it still there, or did somebody undo it? It only reads, and it is not part of
 * any workflow. What it could not look at keeps what is known from before, and without that the answer is "not known", never "kept".
 */
export function undoneReader(o: Options): { stop: () => Promise<void> } {
  const { store } = o, told = new Map<string, string>();
  let on = true, wake = () => {};
  const tell = (about: string, text: string) => { if (text && told.get(about) !== text) (o.say ?? console.error)(`merges: ${text}`); told.set(about, text); };
  const loop = (async () => {
    while (on) {
      try {
        const by = new Map<string, Merge[]>();
        for (const m of await store.merges()) by.set(m.component.repository, [...(by.get(m.component.repository) ?? []), m]);
        for (const [repository, all] of by) {
          if (!on) break;
          try {
            const places = await o.repos.after(all[0]!.component, [...new Set(all.map((m) => m.commit))]);
            await store.saveUndone(repository, all.map((m) => {
              const p = places.get(m.commit), pull = m.url.match(/([\w.-]+\/[\w.-]+)\/pull\/(\d+)$/), e = p ? undoneBy(p, pull ? Number(pull[2]) : null, pull?.[1] ?? repository) : null;
              return { run: m.run, key: m.key, known: p !== undefined, commit: e?.id ?? null, at: e?.at ?? null };
            }));
            tell(repository, "");
          } catch (e) { tell(repository, `${repository}: ${(e as Error).message}`); }
        }
        tell("", "");
      } catch (e) { tell("", (e as Error).message); }
      if (on) await new Promise<void>((r) => { const t = setTimeout(r, o.pollMs ?? 300_000); wake = () => { clearTimeout(t); r(); }; });
    }
  })();
  return { stop: async () => { on = false; wake(); await loop; } };
}
