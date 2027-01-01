import type { Store } from "../engine/store.ts";
import type { Product, Watch } from "../engine/types.ts";
import type { Channel, Message } from "../messages/messages.ts";
import { titleOf, type Report } from "./clean.ts";
import { hasRepair, healthOf, liveOf, liveSince } from "./live.ts";
import { Away, Sentry } from "./sentry.ts";
import { CannotStart, startFault, watched } from "./start.ts";
import { Faults, type Fault } from "./store.ts";

export interface Options {
  store: Store; /** Read anew each time, never kept and never written anywhere. */ secrets: () => Record<string, string>; channel: Channel | null; /** The address of the factory's page, without a slash at the end. */ page: string | null;
  say?: (line: string) => void; /** Between two looks at the factory's own log. */ pollMs?: number; /** Sentry asks not to be read often. */ sentryMs?: number; healthMs?: number; retryMs?: number; /** Test hook, as in the engine. */ crash?: (point: string) => void;
}
/** A new issue costs one more request. The rest of a long list comes with the next readings. */
const EVENTS = 30;
/** So often in a row an address must be silent before it counts. */
const SILENT = 3;

/** Only names that fit strict patterns. What the live system said stays in the factory. */
export function newsOf(f: Fault, product: string, page: string | null): Message {
  const base = { title: f.source === "health" ? (f.body as { component: string }).component : titleOf(f.body as Report), link: page && `${page}/faults`, open: "Open the faults", pull: null };
  return f.news === "down" ? { ...base, head: "Does not answer", text: `${product}. Its live address stopped answering. This closes by itself when it answers again.` }
    : f.news === "back" ? { ...base, head: "Came back", text: `${product}. This fault was seen again on a version that has its repair.` } : { ...base, head: "New fault", text: `${product}. The live product reported it for the first time.` };
}

/**
 * Sees that a live product breaks, and follows what becomes of it. It runs beside the engine and is part of no workflow, so a source that
 * is away never holds up a run. Only the one engine process may run this: the engine's lock keeps a second one away.
 */
export function watcher(o: Options): { stop: () => Promise<void> } {
  const { store } = o, faults = new Faults(store), crash = (p: string) => o.crash?.(p), sentryMs = o.sentryMs ?? 300_000, healthMs = o.healthMs ?? 60_000, retry = o.retryMs ?? 15_000;
  let on = true, wake = () => {}, bad = 0, mayTell = 0;
  const told = new Map<string, string>(), next = new Map<string, number>(), silent = new Map<string, number>(), missing = new Map<string, Set<string>>();
  const complain = (who: string, text: string) => { if (text !== told.get(who)) (o.say ?? console.error)(`faults: ${text}`); told.set(who, text); };
  const well = (who: string) => { told.delete(who); };

  async function sentry(p: Product & { watch: Watch }) {
    const rule = p.watch.sentry, { since } = await faults.begin(p.id, "sentry"), token = o.secrets()[rule.secret], live = await liveOf(store, p);
    // In the middle of a release, or while it goes back, everything can break for a moment. Sentry keeps its issues until later.
    if (live?.busy) return;
    if (!token) throw new Away(`${rule.secret} has no value, so nothing is read from Sentry. Set it with: factory keys set ${rule.secret}`);
    const source = new Sentry(rule, token), there = new Set<string>(); let fetched = 0, left = false;
    for (const pages = source.issues(); ; ) {
      const page = await pages.next(); if (!on) return;
      if (page.done) { left ||= !page.value; break; }
      for (const i of page.value) {
        there.add(i.number); const f = await faults.find(p.id, "sentry", i.number);
        if (!f) {
          if (fetched === EVENTS) { left = true; continue; }
          fetched++; const { report } = await source.latest(i.number), id = await faults.record(p.id, i, report, i.first_seen >= since); crash(`fault recorded ${id}`);
        } else if (f.state === "fixed" && f.fixes && live?.sure && i.last_seen > f.last_seen && i.last_seen > f.fixed_at!) {
          const { report, at } = await source.latest(i.number);
          if (hasRepair(live, f.run, f.fixes, report.release, at)) { await faults.back(f.id, i, report); crash(`fault back ${f.id}`); } else await faults.seen(f.id, i);
        } else if (i.events !== f.events || i.users !== f.users || i.last_seen > f.last_seen || f.state === "closed") await faults.seen(f.id, i);
      }
    }
    if (left) { next.set(`sentry ${p.id}`, 0); return; }
    // An issue can slip between two pages while they are read. So it must be missing twice.
    const gone = (await faults.list(p.id)).filter((f) => f.source === "sentry" && ["open", "back"].includes(f.state) && !there.has(f.number)).map((f) => f.id), before = missing.get(p.id) ?? new Set();
    await faults.close(gone.filter((id) => before.has(id))); missing.set(p.id, new Set(gone.filter((id) => !before.has(id))));
    await faults.readWhole(p.id, "sentry");
  }
  async function health(p: Product) {
    for (const { component, url } of healthOf(p)) {
      const key = `${p.id} ${component}`, ok = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(10_000) }).then(async (r) => { await r.body?.cancel(); return r.status === 200; }, () => false);
      if (ok) { silent.set(key, 0); await faults.up(p.id, component); continue; }
      const n = (silent.get(key) ?? 0) + 1; silent.set(key, n);
      if (n >= SILENT && !(await liveOf(store, p))?.busy) { const id = await faults.down(p.id, component); crash(`fault recorded ${id}`); }
    }
  }
  /** A repair counts when its commit is live, and no longer when that version was taken back. */
  async function follow(p: Product) {
    const mine = await faults.repaired(p.id); if (!mine.length) return;
    const live = await liveOf(store, p); if (!live || live.busy || !live.sure) return;
    for (const f of mine) { const since = f.fixes && liveSince(live, f.run, f.fixes); if (since && f.state === "merged") await faults.live(f.id, since); else if (!since && f.state === "fixed") await faults.gone(f.id); }
  }
  /** Only the first try is the factory's own. If that ended without a repair, or the fault came back, a person looks at it. */
  async function begin(p: Product & { watch: Watch }) {
    const least = p.watch.at_least, ready = (await faults.list(p.id)).filter((f) => f.source === "sentry" && f.state === "open" && !f.tries && (f.body as Report).type && f.events >= least.events && f.users >= least.users).sort((a, b) => b.users - a.users || b.events - a.events);
    if (ready[0]) try { const run = await startFault(store, ready[0].id, "factory"); if (run) crash(`fault started ${ready[0].id}`); } catch (e) { if (!(e instanceof CannotStart)) throw e; }
  }
  async function tell(titles: Map<string, string>) {
    if (!o.channel || Date.now() < mayTell) return;
    for (const f of await faults.due()) {
      const key = `${f.id}/${f.news}/${f.news_n}`;
      try {
        const { since, first } = await faults.beginNews(f); crash(`fault message begun ${key}`);
        const ref = (first ? null : await o.channel.lookup(key, since)) ?? (await o.channel.send(key, newsOf(f, titles.get(f.product) ?? f.product, o.page))); crash(`fault message sent ${key}`);
        await faults.newsSent(f, ref); crash(`fault message recorded ${key}`); bad = 0; well("messages");
      } catch (e) { const text = (e as Error).message; complain("messages", text); await faults.newsFailed(f, text).catch(() => {}); mayTell = Date.now() + Math.min(retry * 2 ** bad++, 300_000); return; }
    }
  }
  const attempt = async (who: string, fn: () => Promise<void>) => { if (on) try { await fn(); well(who); } catch (e) { complain(who, (e as Error).message); } };
  const loop = (async () => {
    while (on) {
      await attempt("database", async () => {
        const all = await watched(store);
        await attempt("runs", () => faults.settle());
        for (const { p } of all) {
          await attempt(`live ${p.id}`, () => follow(p));
          const s = `sentry ${p.id}`, h = `health ${p.id}`, due = (k: string) => on && Date.now() >= (next.get(k) ?? 0);
          if (due(s)) { next.set(s, Date.now() + sentryMs); await attempt(s, () => sentry(p).catch(async (e) => { if (e instanceof Away) { next.set(s, Math.max(e.until, next.get(s)!)); await faults.trouble(p.id, "sentry", e.message); } throw e; })); }
          if (due(h)) { next.set(h, Date.now() + healthMs); await attempt(h, () => health(p)); }
          if (p.watch.starts === "factory") await attempt(`starts ${p.id}`, () => begin(p));
        }
        await attempt("messages", () => tell(new Map(all.map(({ p }) => [p.id, p.title]))));
      });
      if (on) await new Promise<void>((r) => { const t = setTimeout(r, o.pollMs ?? 15_000); wake = () => { clearTimeout(t); r(); }; });
    }
  })();
  return { stop: async () => { on = false; wake(); await loop; } };
}
