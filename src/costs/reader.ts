import type { Store } from "../engine/store.ts";
import type { Cost, For } from "../runner/gateway.ts";

export interface Options { store: Store; gateway: { costs(since: string, known: Map<string, For>): Promise<Cost[]> }; say?: (line: string) => void; pollMs?: number; now?: () => Date; }
/**
 * Copies what the gateway counted into the factory's database, because the page holds no key of the gateway.
 * Nothing is calculated here. It is not part of any workflow, so a gateway that is away never holds up a run.
 */
export function costReader(o: Options): { stop: () => Promise<void> } {
  const { store } = o, now = o.now ?? (() => new Date());
  let on = true, wake = () => {}, told = "", first = true;
  const loop = (async () => {
    while (on) {
      try {
        const known = new Map((await store.costs() as unknown as Cost[]).filter((c) => c.run).map((c) => [c.key, { run: c.run, product: c.product, stage: c.stage, role: c.role }]));
        // Everything once, then only what can still change. LiteLLM may write a cost down some time after the call.
        const d = now(), since = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - (first ? 12 : 1), 1)).toISOString().slice(0, 10);
        await store.saveCosts(await o.gateway.costs(since, known));
        first = false; told = "";
      } catch (e) { const text = (e as Error).message; if (text !== told) (o.say ?? console.error)(`costs: ${text}`); told = text; }
      if (on) await new Promise<void>((r) => { const t = setTimeout(r, o.pollMs ?? 60_000); wake = () => { clearTimeout(t); r(); }; });
    }
  })();
  return { stop: async () => { on = false; wake(); await loop; } };
}
