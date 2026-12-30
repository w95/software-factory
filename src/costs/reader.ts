import type { Store } from "../engine/store.ts";
import type { Call, Cost, For } from "../runner/gateway.ts";

interface Gateway { costs(since: string, known: Map<string, For>): Promise<Cost[]>; calls(since: Date, known: Map<string, For>): AsyncIterable<Call[]>; }
export interface Options { store: Store; gateway: Gateway; say?: (line: string) => void; pollMs?: number; now?: () => Date; }
const HOUR = 3_600_000, DAY = 24 * HOUR;
/** A call has its line only after it ended, under the time when it began. So each reading also looks back a little, and once an hour a whole day. */
const LATE = HOUR / 2;
/**
 * Copies what the gateway counted into the factory's database, because the page holds no key of the gateway.
 * Nothing is calculated here. It is not part of any workflow, so a gateway that is away never holds up a run.
 */
export function costReader(o: Options): { stop: () => Promise<void> } {
  const { store } = o, now = o.now ?? (() => new Date());
  let on = true, wake = () => {}, told = "", first = true, deep = 0;
  const loop = (async () => {
    while (on) {
      try {
        const names = (all: Cost[]) => all.filter((c) => c.run).map((c) => [c.key, { run: c.run, product: c.product, stage: c.stage, role: c.role }] as const);
        const known = new Map<string, For>(names(await store.costs() as unknown as Cost[]));
        // Everything once, then only what can still change. LiteLLM may write a cost down some time after the call.
        const d = now(), year = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 12, 1)), since = (first ? year : new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1))).toISOString().slice(0, 10);
        const costs = await o.gateway.costs(since, known);
        await store.saveCosts(costs); first = false;
        for (const [key, by] of names(costs)) known.set(key, by);
        // Each part is saved at once. If the rest fails, the next reading begins at the same place again.
        const read = await store.callsRead(), far = +d - deep >= HOUR;
        for await (const some of o.gateway.calls(read ? new Date(+read - (far ? DAY : LATE)) : year, known)) { await store.saveCalls(some); if (!on) return; }
        await store.setCallsRead(d); if (far) deep = +d;
        told = "";
      } catch (e) { const text = (e as Error).message; if (text !== told) (o.say ?? console.error)(`costs: ${text}`); told = text; }
      if (on) await new Promise<void>((r) => { const t = setTimeout(r, o.pollMs ?? 60_000); wake = () => { clearTimeout(t); r(); }; });
    }
  })();
  return { stop: async () => { on = false; wake(); await loop; } };
}
