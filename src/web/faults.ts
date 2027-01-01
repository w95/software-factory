import type { FaultRow, Faulted } from "../../ui/src/types.ts";
import type { Store } from "../engine/store.ts";
import { titleOf, type Report } from "../faults/clean.ts";
import { healthOf } from "../faults/live.ts";
import { pageOf } from "../faults/sentry.ts";
import { hindrance, watched } from "../faults/start.ts";
import { Faults, type Silence } from "../faults/store.ts";

/** What the page Faults shows. Only what was cleaned before it was saved is there. */
export async function faulted(store: Store): Promise<Faulted> {
  const faults = new Faults(store), [found, all, readings] = [await watched(store), await faults.list(), await faults.readings()], iso = (d: Date) => d.toISOString();
  return {
    products: found.map(({ d, p }) => { const r = readings.find((x) => x.product === p.id && x.source === "sentry"); return { product: p.id, starts: p.watch.starts, askAt: d.limits.max_cost_usd, read: r?.read_at ? iso(r.read_at) : null, trouble: r?.trouble ?? null, health: healthOf(p).length > 0 }; }),
    faults: all.map((f): FaultRow => {
      const p = found.find((x) => x.p.id === f.product), base = { id: f.id, product: f.product, source: f.source, state: f.state, events: f.events, users: f.users, first: iso(f.first_seen), last: iso(f.last_seen), tries: f.tries, ...(f.run ? { run: f.run } : {}) };
      if (f.source === "health") return { ...base, title: `${(f.body as Silence).component} does not answer` };
      const r = f.body as Report, no = p ? hindrance(f) : "The factory files in force do not watch this product any more.", step = r.frames.findLast((x) => x.own && x.code.length);
      return { ...base, title: titleOf(r), message: r.message, ...(r.path ? { request: `${r.method ?? ""} ${r.path}`.trim() } : {}), ...(r.release ? { release: r.release } : {}), ...(step ? { code: { at: `${step.file}:${step.line}`, line: step.line, lines: step.code } } : {}), ...(p ? { href: pageOf(p.p.watch.sentry, f.number) } : {}), ...(no ? { no } : {}) };
    }),
  };
}
