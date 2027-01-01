import { randomBytes, randomUUID } from "node:crypto";
import type { Preview, Store } from "../engine/store.ts";
import type { Definition } from "../engine/types.ts";
import { sandboxEnv } from "../runner/checks.ts";
import { HARNESS } from "../runner/harness.ts";
import { prototypeFiles, servePrototype } from "../runner/design.ts";
import { startProduct } from "../runner/hidden.ts";
import { installed } from "../runner/packages.ts";
import { folder, place, quote, type Parts } from "../runner/runner.ts";
import type { Box } from "../runner/sandbox.ts";
import { viewOf } from "../web/view.ts";
import type { Open, Seen } from "./proxy.ts";
import { closesAt, IDLE, LIFE, previewAddress, previewed, PROTOTYPE_PORT, readyOf, type Shown } from "./rule.ts";

/** Two people rarely look at more at once, and each can take as much memory as an agent's sandbox. */
const PLACES = 2;
export interface Options {
  store: Store; parts: Parts; /** Such as https://*.example.com. */ url: string; tell: (open: Open[]) => Promise<Record<string, Seen>>;
  places?: number; pollMs?: number; /** How long the proxy may need to reach a started product, and how long a ready one may be silent. */ reachMs?: number; silentMs?: number; now?: () => number; say?: (line: string) => void;
}
type Wanted = Extract<Shown, { kind: "prototype" }> | (Extract<Shown, { kind: "change" }> & { base: string });
interface Job { off: boolean; box: Box | null; done: Promise<void>; }

/**
 * Keeps one running copy of each change and each prototype that waits for approval. It compares what the log says should be open with what is open, so a
 * restart needs nothing special. It is not part of any workflow: a preview that does not start never holds up a run.
 * Only the one engine process may run this: the engine's lock keeps a second one away.
 */
export function previews(o: Options): { stop: () => Promise<void> } {
  const { store, parts } = o, { sandboxes, home, repos } = parts, now = o.now ?? Date.now, places = o.places ?? PLACES, poll = o.pollMs ?? 2000, address = previewAddress(o.url);
  const jobs = new Map<string, Job>(), known = new Map<string, Wanted | null>(), definitions = new Map<string, Definition>(), reached = new Set<string>(), silent = new Map<string, number>();
  let on = true, wake = () => {}, told = "", swept = -Infinity;
  const complain = (e: unknown) => { const text = (e as Error).message; if (text !== told) (o.say ?? console.error)(`previews: ${text}`); told = text; };
  const id = (w: { run: string; topic: string; artifact: string }) => `${w.run} ${w.topic} ${w.artifact}`, active = (p: Preview) => p.state === "starting" || p.state === "ready";

  /** The version behind a question, or null if it has no preview. */
  async function versionOf(w: { run: string; topic: string }): Promise<Wanted | null> {
    const run = (await store.run(w.run))!, events = await store.events(w.run);
    let d = definitions.get(run.definition); if (!d) definitions.set(run.definition, (d = await store.definition(run.definition)));
    // An agent's answer can have any shape. One that cannot be shown has no preview.
    let found; try { const q = viewOf(run, d, events).questions.find((x) => x.topic === w.topic); found = q && previewed(d, run, q); } catch { return null; }
    if (found?.kind === "prototype") return found;
    const body = found && (events.findLast((e) => e.type === "agent.finished" && (e.data.artifact as any)?.body.version === found.change.version && e.data.component === found.id)?.data.artifact as any)?.body;
    return found && typeof body?.base === "string" ? { ...found, base: body.base } : null;
  }

  async function start(p: Preview, w: Wanted, job: Job) {
    const still = () => { if (job.off) throw new Error("it was closed"); };
    if (w.kind === "prototype") {
      // Exactly the files that the approval is about. The harness's image is enough, because nothing is built.
      const files = prototypeFiles(home, w.design), box = job.box = await sandboxes.create(p.sandbox!, { image: HARNESS["claude-code"]!.image, seconds: LIFE / 1000, gateway: null, hosts: [], preview: true }); still();
      await servePrototype(box, files, PROTOTYPE_PORT); still();
      return shown(p, box, PROTOTYPE_PORT, still);
    }
    const { id: name, c } = w, at = folder(name, c);
    const packages = await installed(parts, name, c, w.base, w.change.patch); still();
    // No host at all, as for hidden tests. OpenSandbox ends it after a day too, if nobody here does.
    const box = job.box = await sandboxes.create(p.sandbox!, { image: c.image || HARNESS["claude-code"]!.image, seconds: LIFE / 1000, gateway: null, hosts: [], preview: true }); still();
    await place(box, repos, name, c, w.base, w.change.patch, packages); still();
    const env = { ...sandboxEnv(c), ...Object.fromEntries(Object.entries(c.preview.env).map(([k, v]) => [k, v.replaceAll("{address}", p.url)])) };
    if (c.commands.setup) { const s = await box.run(`cd ${quote(at)} && ${c.commands.setup}`, { env, seconds: 600 }); if (s.code !== 0) throw new Error(`Its setup failed: ${s.output.slice(-1500)}`); still(); }
    const trouble = await startProduct(box, at, c.start, env); if (trouble) throw new Error(`The product does not start: ${trouble}`); still();
    return shown(p, box, c.start.port, still);
  }
  /** Tells the proxy where it is, and waits until the proxy gets an answer. */
  async function shown(p: Preview, box: Box, port: number, still: () => void) {
    await store.previewAddress(p.name, await box.address(port));
    for (const end = Date.now() + (o.reachMs ?? 180_000); !reached.has(p.name); await new Promise((r) => setTimeout(r, Math.min(poll, 500)))) { still(); if (Date.now() > end) throw new Error(`The product runs, but port ${port} does not answer from outside of its sandbox. It may listen only on 127.0.0.1.`); }
    if (!(await store.previewReady(p.name))) throw new Error("it was closed");
  }
  function begin(p: Preview, w: Wanted) {
    const job: Job = { off: false, box: null, done: Promise.resolve() }; jobs.set(p.name, job);
    job.done = start(p, w, job).catch(async (e) => {
      await job.box?.close().catch(() => {});
      if (!job.off) await store.endPreview(p.name, "failed", home.blank((e as Error).message).slice(0, 2500)).catch(complain);
    }).finally(() => { jobs.delete(p.name); });
  }
  async function open(w: { run: string; topic: string; artifact: string }, v: Wanted, room: boolean) {
    const name = randomUUID(), base = { run: w.run, topic: w.topic, artifact: w.artifact, name, url: address.of(name), started_at: new Date(now()) };
    if (!room) return store.savePreview({ ...base, sandbox: null, state: "closed", reason: `All ${places} places for previews are taken. Open this one when another has closed.` });
    // The "p" keeps it apart from attempts, whose labels begin with "a".
    const p = { ...base, sandbox: `p-${randomBytes(16).toString("hex")}`, state: "starting" as const, reason: "" };
    // Written down before anything is opened, so that nothing can be left without a trace.
    await store.savePreview(p); begin({ ...p, address: null, asked: false, visited_at: null }, v);
  }
  const close = async (p: Preview, state: "failed" | "closed", reason: string) => {
    await store.endPreview(p.name, state, reason); p.state = state;
    const job = jobs.get(p.name); if (job) { job.off = true; void job.box?.close().catch(() => {}); }
  };

  async function look() {
    const waiting = await store.openApprovals(), keys = new Set(waiting.map(id));
    for (const k of known.keys()) if (!keys.has(k)) known.delete(k);
    for (const w of waiting) if (!known.has(id(w))) known.set(id(w), await versionOf(w));
    // Noted before the rows are read: one that gets ready in the meantime must not look like one that nobody works on.
    const busy = new Set(jobs.keys()), all = await store.previews(waiting), idle = (p: Preview) => p.state === "starting" && !busy.has(p.name);
    for (const p of all) if (active(p)) {
      if (!known.get(id(p))) await close(p, "closed", "This version does not wait for an answer any more.");
      else if (closesAt(p) <= now()) await close(p, "closed", +p.started_at + LIFE <= now() ? "It was open for a day." : `Nobody used it for ${IDLE / 60_000} minutes.`);
      else if (p.state === "ready" && now() - (silent.get(p.name) ?? now()) > (o.silentMs ?? 120_000)) await close(p, "failed", "The product stopped answering.");
    }
    const live = new Set(all.filter(active).map((p) => p.name)); for (const x of [reached, silent]) for (const n of [...x.keys()]) if (!live.has(n)) x.delete(n);

    // First the address stops working, then the sandbox goes. A proxy that is away must not keep the rest from being done.
    let bad: unknown;
    try {
      const seen = await o.tell(all.filter((p) => active(p) && p.address).map((p) => ({ name: p.name, address: p.address!, ready: readyOf(known.get(id(p))!), until: closesAt(p) })));
      for (const [name, s] of Object.entries(seen)) {
        if (!live.has(name)) continue;
        if (s.visited !== null && s.visited > +(all.find((p) => p.name === name)!.visited_at ?? 0)) await store.previewVisited(name, new Date(s.visited));
        if (s.answers) { reached.add(name); silent.delete(name); } else if (s.answers === false && !silent.has(name)) silent.set(name, now());
      }
    } catch (e) { bad = e; }

    const ended = all.filter((p) => !active(p) && p.sandbox && !busy.has(p.name));
    if (ended.length || now() - swept > 60_000) {
      const keep = new Set(all.filter((p) => p.sandbox && !ended.includes(p) && !idle(p)).map((p) => p.sandbox!));
      await sandboxes.sweep(keep); swept = now();
      for (const p of ended) { await store.previewGone(p.name); p.sandbox = null; }
    }
    // One that was starting when the engine stopped begins again. Its old sandbox was swept above.
    let used = all.filter((p) => p.sandbox && !idle(p)).length;
    for (const w of waiting) {
      const v = known.get(id(w)), p = all.find((x) => id(x) === id(w)); if (!v || !on) continue;
      if (!p || (p.asked && !p.sandbox) || idle(p)) await open(w, v, used++ < places);
    }
    if (bad) throw bad;
  }
  const loop = (async () => {
    while (on) {
      try { await look(); told = ""; } catch (e) { if (on) complain(e); }
      if (on) await new Promise<void>((r) => { const t = setTimeout(r, poll); wake = () => { clearTimeout(t); r(); }; });
    }
  })();
  // What is ready stays open while the engine restarts.
  return { stop: async () => { on = false; wake(); await loop; const left = [...jobs.values()]; for (const j of left) { j.off = true; await j.box?.close().catch(() => {}); } await Promise.race([Promise.all(left.map((j) => j.done)), new Promise((r) => setTimeout(r, 10_000).unref())]); } };
}
