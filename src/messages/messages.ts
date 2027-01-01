import { statusOf } from "../engine/status.ts";
import type { Event, Run, Store } from "../engine/store.ts";
import type { Definition } from "../engine/types.ts";

/** What a message says. Everything in "title" and "product" was typed by somebody, so a channel must not read it as markup. */
export interface Message { head: string; title: string; text: string; link: string | null; pull: string | null; }
/** Where messages go. A place in which a message cannot be found again by its key does not fit: after a crash nobody would know if it was sent. */
export interface Channel {
  /** Finds a message that was sent at or after this moment. */
  lookup(key: string, since: Date): Promise<string | null>;
  /** Returns the name that the other side gave it. */
  send(key: string, m: Message): Promise<string>;
}

const READY: Record<string, string> = { problems: "Problems are ready, and you choose the one to solve", component_map: "The map of an existing product is ready for your approval", plan: "A plan is ready for your approval", change_set: "A change is ready for your approval" };
const ASKS: Record<string, string> = {
  blocked: "It cannot go on without your answer", budget: "It has used up its budget", month: "The monthly limit is used up",
  "effect failed": "The last step could not be done, for example the pull request or the merge",
};
/**
 * The words of one message. Only the title of the request is taken over: what an agent, a test or GitHub wrote stays on the page,
 * because it can hold code, and because this leaves the factory.
 */
export function messageOf(e: Event, run: Run, d: Definition, events: Event[], page: string | null): Message {
  const x = e.data as Record<string, any>, product = d.products[run.product]?.title ?? run.product, title = String((d.features[run.feature] as any)?.title ?? run.pipeline).replace(/\s+/g, " ").trim();
  const base = { title: title.length > 200 ? `${title.slice(0, 199)}…` : title, link: page && `${page}/runs/${run.id}`, pull: null };
  if (e.type === "waiting") {
    const output = d.stages[String(x.topic).split(/[@#/]/)[0]!]?.output ?? "";
    return { ...base, head: "Waits for you", text: `${product}. ${x.why === "approval" ? READY[output] ?? "Something is ready for your approval" : ASKS[x.why] ?? ASKS.blocked}.` };
  }
  const cost = `It cost $${statusOf(events).cost_usd.toFixed(2)}.`;
  if (x.result !== "finished") return { ...base, head: "Failed", text: `${product}. The run ended with an error. ${cost}` };
  const url = events.findLast((o) => o.type === "effect.applied" && /^https?:\/\//.test(String((o.data as any).result?.url ?? "")))?.data as any;
  return { ...base, head: "Finished", text: `${product}. ${cost}`, pull: url?.result.url ?? null };
}

export interface Options { store: Store; channel: Channel; /** The address of the factory's page, without a slash at the end. */ page: string | null; say?: (line: string) => void; pollMs?: number; /** The first pause after a failure. It doubles up to 5 minutes. */ retryMs?: number; /** Test hook, as in the engine. */ crash?: (point: string) => void; }
/**
 * Sends what the log says a person should know. It is not part of any workflow, so a messaging service that is away never holds up a run.
 * Each message is written down before it is sent. If that note is there and the result is not, the channel is asked first.
 * Only the one engine process may run this: the engine's lock keeps a second one away.
 */
export function messenger(o: Options): { stop: () => Promise<void> } {
  const { store, channel } = o, crash = (p: string) => o.crash?.(p), poll = o.pollMs ?? 2000, retry = o.retryMs ?? 15_000;
  let on = true, wake = () => {}, bad = 0, told = "";
  const complain = (text: string) => { if (text !== told) (o.say ?? console.error)(`messages: ${text}`); told = text; };
  const one = async (e: Event) => {
    const key = `${e.run}/${e.key}`;
    try {
      const run = (await store.run(e.run))!, m = messageOf(e, run, await store.definition(run.definition), await store.events(e.run), o.page);
      const { since, first } = await store.beginMessage(e.run, e.key);
      crash(`message begun ${key}`);
      const ref = (first ? null : await channel.lookup(key, since)) ?? (await channel.send(key, m));
      crash(`message sent ${key}`);
      await store.messageSent(e.run, e.key, ref);
      crash(`message recorded ${key}`);
      return true;
    } catch (x) {
      const text = (x as Error).message; complain(text);
      await store.messageFailed(e.run, e.key, text).catch(() => {});
      return false;
    }
  };
  const loop = (async () => {
    while (on) {
      let ok = true;
      try { for (const e of await store.dueMessages()) { if (!on) break; ok = (await one(e)) && ok; } } catch (x) { ok = false; complain((x as Error).message); }
      if (ok) { bad = 0; told = ""; } else bad++;
      if (on) await new Promise<void>((r) => { const t = setTimeout(r, bad ? Math.min(retry * 2 ** (bad - 1), 300_000) : poll); wake = () => { clearTimeout(t); r(); }; });
    }
  })();
  return { stop: async () => { on = false; wake(); await loop; } };
}
