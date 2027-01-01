import { hashOf } from "../engine/hash.ts";
import type { Store } from "../engine/store.ts";
import { repairs } from "../engine/system.ts";
import type { Body, Definition, Product, Watch } from "../engine/types.ts";
import { outsideOf, titleOf, type Report } from "./clean.ts";
import { Faults, type Fault } from "./store.ts";

export class CannotStart extends Error {}
/** The products whose files in force say that they are watched. If two factory folders name the same product, the newest one counts. */
export async function watched(store: Store): Promise<{ d: Definition; p: Product & { watch: Watch } }[]> {
  const out = new Map<string, { d: Definition; p: Product & { watch: Watch } }>(), seen = new Set<string>();
  for (const version of await store.current()) { const d = await store.definition(version); for (const p of Object.values(d.products)) { if (!seen.has(p.id) && p.watch) out.set(p.id, { d, p: p as Product & { watch: Watch } }); seen.add(p.id); } }
  return [...out.values()];
}
/** Why nobody can look for the cause of this one. Null: it can begin. */
export function hindrance(f: Pick<Fault, "source" | "state" | "body">): string | null {
  if (f.source === "health") return "An address that does not answer has no exception that a test could repeat.";
  if (!(f.body as Report).type) return "The report names no exception. A test could not show that it repeats this fault.";
  return ["open", "back"].includes(f.state) ? null : f.state === "started" ? "A run works on it already." : f.state === "closed" ? "It is closed in Sentry." : "Its repair is merged already.";
}

/**
 * Makes the run that looks for the cause. What the live system reported goes into "outside", which only the first agent reads. The title
 * holds the type and the place, both checked. "factory": nobody asked for it, so it waits while another repair of this product goes on. Then the answer is null.
 */
export async function startFault(store: Store, id: string, by: "person" | "factory" = "person"): Promise<string | null> {
  const faults = new Faults(store), f = await faults.one(id); if (!f) throw new CannotStart("There is no such fault.");
  const found = (await watched(store)).find((x) => x.p.id === f.product), pipeline = found && Object.keys(found.d.pipelines).find((name) => repairs(found.d, name));
  if (!found || !pipeline) throw new CannotStart("The factory files in force do not watch this product any more.");
  const no = hindrance(f); if (no && f.state !== "started") throw new CannotStart(no);
  const made = await faults.start(id, by === "factory", (now) => {
    const run = `run-${hashOf([now.id, now.tries + 1]).slice(0, 8)}`, feature = `fault-${run}`, r = now.body as Report, d = structuredClone(found.d);
    d.features[feature] = { id: feature, product: now.product, title: `Repair ${titleOf(r)}`, fault: { id: now.id, type: r.type! }, outside: outsideOf(r, now) } as Body;
    return { run, version: hashOf(d), definition: JSON.stringify(d), pipeline, feature };
  });
  if (made && "run" in made) return made.run;
  if (made && "open" in made && by === "factory") return null;
  throw new CannotStart(!made ? "There is no such fault." : "open" in made ? `A run for this is open already: ${made.open}. Nothing new was started.` : hindrance({ ...f, state: made.no }) ?? "It cannot start now.");
}
