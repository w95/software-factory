import { randomUUID } from "node:crypto";
import { issueTool } from "../engine/definition.ts";
import type { Store } from "../engine/store.ts";
import type { Definition, Product, Role } from "../engine/types.ts";
import type { Ask, For, ModelGateway } from "../runner/gateway.ts";
import { labelOf } from "../runner/label.ts";
import { issues, sourceOf } from "./github.ts";
import { again, askFor, askToCompare, FRESH, knownOf, lookAt, readAnswer, readCompared, toLook } from "./sorter.ts";
import { Requests, type Compared, type Listed, type Sort, type Sorted } from "./store.ts";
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
  /** One question to the model, with one more try when its answer is wrong. It is written down already. "at" names the kill points and the pause. True when the answer was good. */
  async function paid(o: { at: string; pause: string; p: Product; role: Role; work: Pick<Sort, "id" | "product" | "ids">; ask: () => Promise<Ask>; read: (text: string) => string[]; save: () => Promise<void> }): Promise<boolean> {
    const { at, p, role, work } = o, answers: string[] = []; let wrong: string[] = [], good = false, late = false;
    crash(`${at} begun`);
    try {
      const signal = AbortSignal.any([cancel.signal, AbortSignal.timeout(role.minutes * MINUTE)]); let ask = await o.ask();
      const pass = await gateway.open(work.id, by(p.id, p.requests!.sorter), { ...role, tools: [] });
      crash(`${at} key made`);
      for (let n = 0; n < 2 && !good; n++) {
        const a = await gateway.message(pass, ask, signal); if (a.id.startsWith("msg_")) answers.push(a.id);
        crash(`${at} answered`);
        wrong = a.whole ? o.read(a.text) : ["it was cut off, because it was too long"];
        if (!wrong.length) { await o.save(); good = true; crash(`${at} saved`); } else ask = again(ask, a.text, wrong);
      }
      if (!good) throw new Error(`the answer could not be used, also not at the second try: ${wrong.slice(0, 5).join(". ")}`);
      pause.delete(o.pause); told.delete(o.pause);
    } catch (e) {
      // At a stop the next engine looks up the cost. That can take longer than a stop may.
      if (cancel.signal.aborted) return false;
      late = (e as Error).name === "TimeoutError"; const text = late ? `the model did not answer in ${role.minutes} minutes` : (e as Error).message;
      if (!good) await r.sortFailed(work.id, text); complain(o.pause, text); failed(o.pause, 60 * MINUTE);
    }
    await settle(work, answers, !good, late); crash(`${at} settled`);
    return good;
  }
  /** Sorts one batch. When none is left, the finished wordings are compared. True when there may be more to do right now. */
  async function sort({ d, p }: { d: Definition; p: Product }): Promise<boolean> {
    const batch = await r.due(p.id, p.requests!.github.map(sourceOf)); if (!batch.length) return compare({ d, p });
    if (!ready(p.id)) return false;
    const role = d.roles[p.requests!.sorter]!, work = { id: labelOf(`${WORK}/${p.id}/sort/${randomUUID()}`), product: p.id, ids: batch.map((x) => x.id) };
    // Written down before anything is paid. The page says by itself when there is no room.
    if (await r.begin(work.id, p.id, role.budget_usd, work.ids)) return false;
    let all: Listed[] = [], known: Listed[] = [], answers: Sorted[] = [];
    return paid({ at: "sort", pause: p.id, p, role, work,
      ask: async () => { all = await r.list(p.id); known = knownOf(all, batch); return askFor(role, p.title, batch, known); },
      read: (text) => { const said = readAnswer(text, batch, known, all); answers = said.answers; return said.wrong; },
      save: () => r.sorted(work.id, p.id, answers, new Map(batch.map((x) => [x.id, x.hash]))) });
  }
  /** Holds new wordings against all others, and everything against what was built. Nobody pays when nothing changed, and not again and again for what does not work. */
  async function compare({ d, p }: { d: Definition; p: Product }): Promise<boolean> {
    const name = `${p.id}: comparing`; if (!ready(name)) return false;
    const all = await r.list(p.id), { merged, known } = await r.merged(p.id), news = toLook(all, merged, known), tries = news ? await r.failures(p.id, news.key) : 0; if (!news || tries >= FRESH.length) return false;
    const look = lookAt(all, news, tries), role = d.roles[p.requests!.sorter]!, work = { id: labelOf(`${WORK}/${p.id}/compare/${randomUUID()}`), product: p.id, ids: look.fresh.map((x) => x.id) };
    if (await r.begin(work.id, p.id, role.budget_usd, work.ids, { key: look.key, runs: [...look.freshRuns] })) return false;
    let found: Compared = { same: [], built: [] };
    return paid({ at: "compare", pause: name, p, role, work, ask: async () => askToCompare(role, p.title, look),
      read: (text) => { const said = readCompared(text, look); found = said.found; return said.wrong; },
      save: () => r.compared(work.id, p.id, found, new Map(look.fresh.map((x) => [x.id, x.wording!]))) });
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
