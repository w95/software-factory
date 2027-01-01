import { randomUUID } from "node:crypto";
import { issueTool } from "../engine/definition.ts";
import type { Store } from "../engine/store.ts";
import type { Definition, Product } from "../engine/types.ts";
import type { For, ModelGateway } from "../runner/gateway.ts";
import { labelOf } from "../runner/label.ts";
import { issues, sourceOf } from "./github.ts";
import { again, askFor, knownOf, readAnswer } from "./sorter.ts";
import { Requests, type Sort } from "./store.ts";
import { WORK } from "./tables.ts";

type Gateway = Pick<ModelGateway, "open" | "tool" | "message" | "revoke" | "spent" | "finalSpend">;
export interface Options { store: Store; gateway: Gateway; say?: (line: string) => void; now?: () => Date; /** Between two looks for something to do. */ pollMs?: number; /** Between two readings of one repository. */ readMs?: number; /** The first pause after a failure. It doubles up to an hour. */ retryMs?: number; /** Test hook, as in the engine. */ crash?: (point: string) => void; }
const MINUTE = 60_000;
/** Each reading looks back a little further than the last one began, because the clocks here and at GitHub are not the same. */
const OVERLAP = 30 * MINUTE;
const by = (product: string, role: string): For => ({ run: WORK, product, stage: WORK, role });

/** The products in force that name where requests come from. The newest folder wins if two have the same product. */
export async function asking(store: Store): Promise<{ d: Definition; p: Product }[]> {
  const found = new Map<string, { d: Definition; p: Product }>(), seen = new Set<string>();
  for (const v of await store.current()) { const d = await store.definition(v); for (const p of Object.values(d.products)) { if (!seen.has(p.id) && p.requests) found.set(p.id, { d, p }); seen.add(p.id); } }
  return [...found.values()];
}

/**
 * Reads what people asked for, and lets a small model sort it. It is not part of any workflow, so nothing here can hold up a run, and it
 * starts nothing: a person does that. Only the one engine process may run this: the engine's lock keeps a second one away.
 */
export function requests(o: Options): { stop: () => Promise<void> } {
  const { store, gateway } = o, r = new Requests(store), now = o.now ?? (() => new Date()), crash = (p: string) => o.crash?.(p), retry = o.retryMs ?? MINUTE, every = o.readMs ?? 10 * MINUTE;
  const cancel = new AbortController(), told = new Map<string, string>(), pause = new Map<string, { until: number; bad: number }>();
  let on = true, wake = () => {};
  const complain = (about: string, text: string) => { if (on && told.get(about) !== text) (o.say ?? console.error)(`requests: ${about}: ${text}`); told.set(about, text); };
  const failed = (key: string, most: number) => { const bad = (pause.get(key)?.bad ?? 0) + 1; pause.set(key, { bad, until: Date.now() + Math.min(retry * 2 ** (bad - 1), most) }); };
  const ready = (key: string) => (pause.get(key)?.until ?? 0) <= Date.now();

  async function read({ d, p }: { d: Definition; p: Product }) {
    const before = new Map((await r.reads(p.id)).map((x) => [x.source, x])), due = p.requests!.github.filter((x) => { const last = before.get(sourceOf(x))?.read_at; return ready(`${p.id} ${x}`) && (!last || +now() - +last >= every); });
    if (!due.length || !on) return;
    const label = labelOf(`${WORK}/${p.id}/read/${randomUUID()}`), tool = issueTool(d.tools)!, sorter = d.roles[p.requests!.sorter]!;
    let pass;
    try {
      for (const repository of due) {
        const source = sourceOf(repository), last = before.get(source)?.read_at, at = now();
        try {
          // A key that can list the issues of these repositories, for some minutes and next to no money, and nothing else.
          pass ??= await gateway.open(label, by(p.id, "reader"), { ...sorter, tools: [tool], budget_usd: 0.01, minutes: 10 }, { repositories: p.requests!.github });
          for await (const some of issues(gateway, pass, tool, repository, last ? new Date(+last - OVERLAP) : null)) { await r.save(p.id, some); crash(`page saved ${source}`); if (!on) return; }
          await r.readWhole(p.id, source, at); pause.delete(`${p.id} ${repository}`); told.delete(repository);
        } catch (e) { const text = (e as Error).message; complain(repository, text); await r.readFailed(p.id, source, text); failed(`${p.id} ${repository}`, every); }
      }
    } finally { await gateway.revoke(label).catch(() => {}); }
  }

  /** Looks up what a batch cost, and closes its key. It is not over before that, so the most that it can cost stays set aside. */
  async function settle(s: Pick<Sort, "id" | "product" | "ids">, answers: string[], cut: boolean, asked = false) {
    const usd = await gateway.finalSpend(s.id, answers, cut), { calls } = await gateway.spent(s.id);
    await gateway.revoke(s.id);
    // A call without a price is not free. Then the most that it can cost stays in the books.
    await r.settle(s, calls && !usd ? null : usd, asked || calls > 0);
  }
  /** Sorts one batch. True when there may be more to do right now. */
  async function sort({ d, p }: { d: Definition; p: Product }): Promise<boolean> {
    if (!ready(p.id)) return false;
    const batch = await r.due(p.id, p.requests!.github.map(sourceOf)); if (!batch.length) return false;
    const role = d.roles[p.requests!.sorter]!, s = { id: labelOf(`${WORK}/${p.id}/sort/${randomUUID()}`), product: p.id, ids: batch.map((x) => x.id) };
    // Written down before anything is paid. The page says by itself when there is no room.
    if (await r.begin(s.id, p.id, role.budget_usd, s.ids)) return false;
    crash("sort begun");
    const answers: string[] = []; let wrong: string[] = [], good = false, late = false;
    try {
      const all = await r.list(p.id), known = knownOf(all, batch), signal = AbortSignal.any([cancel.signal, AbortSignal.timeout(role.minutes * MINUTE)]), pass = await gateway.open(s.id, by(p.id, p.requests!.sorter), { ...role, tools: [] });
      crash("sort key made");
      for (let ask = askFor(role, p.title, batch, known), n = 0; n < 2 && !good; n++) {
        const a = await gateway.message(pass, ask, signal); if (a.id.startsWith("msg_")) answers.push(a.id);
        crash("sort answered");
        const said = readAnswer(a.text, batch, known, all); wrong = a.whole ? said.wrong : ["it was cut off, because it was too long"];
        if (!wrong.length) { await r.sorted(s.id, p.id, said.answers, new Map(batch.map((x) => [x.id, x.hash]))); good = true; crash("sort saved"); } else ask = again(ask, a.text, wrong);
      }
      if (!good) throw new Error(`the answer could not be used, also not at the second try: ${wrong.slice(0, 5).join(". ")}`);
      pause.delete(p.id); told.delete(p.id);
    } catch (e) {
      // At a stop the next engine looks up the cost. That can take longer than a stop may.
      if (cancel.signal.aborted) return false;
      late = (e as Error).name === "TimeoutError"; const text = late ? `the model did not answer in ${role.minutes} minutes` : (e as Error).message;
      if (!good) await r.sortFailed(s.id, text); complain(p.id, text); failed(p.id, 60 * MINUTE);
    }
    await settle(s, answers, !good, late); crash("sort settled");
    return good;
  }

  const loop = (async () => {
    while (on) {
      let more = false;
      try {
        // What an engine that was stopped left behind.
        try { for (const s of await r.unsettled()) { if (!on) break; await settle(s, [], true); } told.delete("cost"); } catch (e) { complain("cost", `what a batch cost is not known yet: ${(e as Error).message}`); }
        for (const x of await asking(store)) { if (on) await read(x); if (on) more = (await sort(x)) || more; }
        told.delete("loop");
      } catch (e) { complain("loop", (e as Error).message); }
      if (on && !more) await new Promise<void>((ok) => { const t = setTimeout(ok, o.pollMs ?? 15_000); wake = () => { clearTimeout(t); ok(); }; });
    }
  })();
  return { stop: async () => {
    on = false; wake(); const wait = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms).unref(); });
    await Promise.race([loop, wait(4000)]); cancel.abort(); await Promise.race([loop, wait(2000)]);
  } };
}
