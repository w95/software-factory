import { randomBytes } from "node:crypto";
import { hashOf } from "../engine/hash.ts";
import type { Run, Store } from "../engine/store.ts";
import { refusal } from "../engine/survey.ts";
import type { Definition } from "../engine/types.ts";
import { featureFor, titleErrors } from "../requests/asks.ts";
import { markOf, Requests } from "../requests/store.ts";

// What a person can start and stop, for the page and for MCP. Both come through here, so both have the same guards.

/** In plain words for whoever asked. "status" is the one for a browser. */
export class Refused extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } }
export const CHANGED = "This request changed since you opened the page, for example because one more issue asks for the same. Look at it again. Nothing was done.";

export interface Wish { /** Of the factory files. Without it, the newest in force that has this product and path. */ version?: string; product: string; pipeline: string; request: string; /** A request group, with the mark that says which picture of it was seen. */ from?: string | null; mark?: string | null; /** Chosen by the caller: the same key never makes a second run. */ key?: string; /** Written into the run when it did not come from the page. */ by?: string; }
export async function begin(store: Store, asks: Requests, w: Wish): Promise<{ id: string; /** False: this key had made it before. */ fresh: boolean }> {
  const request = w.request.trim(), { product, pipeline } = w; if (!request) throw new Refused(400, "Say what should be built.");
  const id = w.key === undefined ? `run-${randomBytes(4).toString("hex")}` : `run-${hashOf(["by key", w.key]).slice(0, 8)}`, feature = `request-${id}`;
  // Looked up before anything else: by now the request or the factory files can be different, and the answer is still the same run.
  const before = async (run: Run | null) => {
    if (!run) return null;
    const f = (await store.definition(run.definition)).features[run.feature] as { title?: string; requests?: string[] } | undefined;
    if (run.feature !== feature || run.product !== product || run.pipeline !== pipeline || f?.title !== request || (w.from ? !f.requests?.includes(w.from) : !!f.requests)) throw new Refused(409, `This key belongs to ${run.id}, which was started with other words. Nothing was started. Use a new key for new work.`);
    return { id, fresh: false };
  };
  if (w.key !== undefined) { const was = await before(await store.run(id)); if (was) return was; }

  let d: Definition | undefined; for (const v of await store.current()) { if (w.version !== undefined && v !== w.version) continue; const x = await store.definition(v); if (Object.hasOwn(x.products, product) && Object.hasOwn(x.pipelines, pipeline)) { d = structuredClone(x); break; } }
  if (!d) throw new Refused(400, "Choose a product and a path. The factory folder may have changed since this page was opened.");
  const no = refusal(d, product, pipeline); if (no) throw new Refused(400, `${no}.`);
  const none = await store.noImage(d, product); if (none) throw new Refused(409, none);
  // From the page Requests: the whole group stands behind the run, as the person saw it.
  const group = w.from ? await asks.group(product, w.from) : undefined;
  if (group && (!group.length || markOf(group) !== w.mark)) throw new Refused(409, CHANGED);
  if (group) { const bad = titleErrors(request); if (bad.length) throw new Refused(400, `Leave ${bad.join(" and ")} out of the words. They go into commits, pull requests and messages, where others can read them.`); }
  const body = await featureFor(asks, d, { id: feature, product, pipeline, title: request, from: group });
  if (!body) throw new Refused(400, "This path cannot begin with a request, because its first stage writes no requirements and looks for no problems.");
  d.features[feature] = { ...body, ...(w.by ? { asked_by: w.by } : {}) };
  const create = async () => { await store.saveDefinition(hashOf(d), d); await store.createRun({ id, definition: hashOf(d), pipeline, product, feature }); };
  let there: string | null;
  try { there = group ? await asks.once(product, group.map((x) => x.id), create) : (await create(), null); }
  // The same key twice at the same moment: the database lets only one of them in.
  catch (e) { const was = w.key !== undefined && (e as { code?: string }).code === "23505" ? await before(await store.run(id)) : null; if (was) return was; throw e; }
  if (there && there === id) return (await before(await store.run(id)))!;
  if (there) throw new Refused(409, `A run for this is open already: ${there}. Nothing new was started.`);
  return { id, fresh: true };
}

/** Only writes down what the person wants. The engine ends the work, and that takes a moment. */
export async function halt(store: Store, id: string, by: string): Promise<void> {
  if (!(await store.run(id))) throw new Refused(404, "There is no such run.");
  if (!(await store.askStop(id, by))) throw new Refused(409, "This run has ended already. Nothing was changed.");
}
