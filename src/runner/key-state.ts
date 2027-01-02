import type { SavedKey, Store } from "../engine/store.ts";
import { valueProblem } from "./loans.ts";
import type { TestKey } from "./vault.ts";

export interface Options { store: Store; read: (product: string, name: string) => Promise<TestKey | null>; say?: (line: string) => void; pollMs?: number; }
/**
 * Says on the page whether the test keys of open plans are saved. The page has no key of the vault, so the engine looks and writes down
 * only the answer. Nothing depends on it: when work begins, the engine looks in the vault again.
 */
export function keyState(o: Options): { stop: () => Promise<void> } {
  let on = true, wake = () => {}, told = "";
  const loop = (async () => {
    while (on) {
      try {
        const found: Omit<SavedKey, "at">[] = [];
        for (const w of await o.store.keysWanted()) { const k = await o.read(w.product, w.name); found.push({ ...w, state: !k ? "missing" : k.address !== w.address ? "elsewhere" : valueProblem(k.value) ? "unusable" : "saved" }); }
        await o.store.saveKeyStates(found); told = "";
      } catch (e) { const text = (e as Error).message; if (text !== told) (o.say ?? console.error)(`keys: ${text}`); told = text; }
      if (on) await new Promise<void>((r) => { const t = setTimeout(r, o.pollMs ?? 10_000); wake = () => { clearTimeout(t); r(); }; });
    }
  })();
  return { stop: async () => { on = false; wake(); await loop; } };
}
