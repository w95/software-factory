import { authorityCertificate, trusted } from "../authority.ts";
import { keyCommand } from "../engine/keys.ts";
import { NotYet, type KeyUse } from "../engine/types.ts";
import { LOANS_PORT } from "../exit.ts";
import { close, type KeyCall, type LentKey, type Order, type Receipt } from "../exit-keys.ts";
import type { Home } from "./home.ts";
import type { TestKey } from "./vault.ts";

/** What a program in the sandbox finds in the variable. It is no secret: the way out replaces it with the real key. */
export const HOLDER = "the-factory-adds-the-real-key";
/** A short text is found by chance in many answers, and then nothing would get through. */
export const SHORTEST = 12;
/** Null when the way out can use this value. Never says the value. */
export const valueProblem = (value: string): string | null => (value.length < SHORTEST ? `shorter than ${SHORTEST} signs` : value.length > 4096 ? "longer than 4096 signs" : !/^[\x21-\x7e]+$/.test(value) ? "not one word of ordinary signs" : value === HOLDER ? "only the placeholder" : null);

const CA = "/task/exit-ca.pem", BUNDLE = "/task/exit-bundle.pem";
/** Only a sandbox with a key trusts the way out. What programs read here is public. */
export const keyFiles = (exitKey: string): Record<string, string> => ({ [CA]: authorityCertificate(exitKey), [BUNDLE]: trusted(exitKey) });
export const keyEnv = (uses: KeyUse[]): Record<string, string> => (uses.length ? { ...Object.fromEntries(uses.map((u) => [u.variable, HOLDER])), NODE_EXTRA_CA_CERTS: CA, ...Object.fromEntries(["SSL_CERT_FILE", "REQUESTS_CA_BUNDLE", "CURL_CA_BUNDLE", "PIP_CERT"].map((k) => [k, BUNDLE])) } : {});

/** What is known of one loan. It outlives the engine, so that nothing is counted or listed twice. */
interface Known { boot: string; n: number; used: Record<string, number>; calls: KeyCall[]; more: number; gap: boolean; }
interface Ended { log: string; /** The values to look for. */ hide: string[]; /** False: the vault never answered, so nobody can look for them. */ read: boolean; }
export interface Loan { /** Says that the work has a new sandbox. The key works only in one. */ moved(): void; /** Takes the key back. Can be called again. */ end(): Promise<Ended>; }
interface Parts { home: Home; /** From the vault, each time. */ read: (product: string, name: string) => Promise<TestKey | null>; exitKey: string; url?: string; renewMs?: number; rereadMs?: number; patienceMs?: number; say?: (line: string) => void; }

const MINUTES = 2, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/**
 * Lends the test keys of an approved plan to the way out, for as long as one attempt or one check works. The way out forgets a key by
 * itself when nobody renews the loan, so a killed engine leaves nothing open, and after a restart of either side the next renewal is enough.
 */
export class Loans {
  private p: Parts; readonly exitKey: string;
  constructor(p: Parts) { this.p = p; this.exitKey = p.exitKey; if (!p.exitKey) throw new Error("FACTORY_EXIT_KEY is not set"); }

  /** The keys that can be lent now, and what is wrong with the others, in words for the person who can change it. */
  private async look(product: string, uses: KeyUse[]): Promise<{ keys: LentKey[]; wrong: string[] }> {
    const keys: LentKey[] = [], wrong: string[] = [], own = new Set(Object.values(this.p.home.secrets()));
    for (const u of uses) {
      const k = await this.p.read(product, u.name), command = keyCommand(product, u.name, u.host), bad = k && (own.has(k.value) ? "one of the factory's own keys" : valueProblem(k.value));
      if (!k) wrong.push(`the test key ${u.name} for ${u.host} is not saved yet. Save it with: ${command}`);
      else if (k.address !== u.host) wrong.push(`the saved test key ${u.name} is for ${k.address || "no address"}, but the approved plan uses it at ${u.host}. If that is right, save it again with: ${command}`);
      else if (bad) wrong.push(`the saved test key ${u.name} cannot be used, because it is ${bad}. Save another with: ${command}`);
      else keys.push({ host: u.host, key: k.value, header: u.header, requests: u.requests, most: u.most });
    }
    return { keys, wrong };
  }
  private async send(order: Order): Promise<Receipt> {
    const r = await fetch(`${this.p.url ?? `http://${process.env.FACTORY_EXIT_HOST}:${LOANS_PORT}`}/loans`, { method: "POST", body: new Uint8Array(close(this.exitKey, order)), signal: AbortSignal.timeout(5000) }).catch((e) => { throw new Error(`the way out does not answer (${e.cause?.code ?? e.name})`); });
    if (r.status !== 200) { await r.body?.cancel(); throw new Error(r.status === 409 ? "the way out refused the loan: the clocks differ by more than a minute" : `the way out refused the loan (${r.status})`); }
    return await r.json() as Receipt;
  }

  /**
   * `id` is the label of the sandbox. Waits with a plain reason when a key is missing. `going`: the work has begun already, before a
   * restart, so it goes on and the key follows as soon as it can.
   */
  lend(id: string, product: string, uses: KeyUse[], going = false): Promise<Loan> { return this.open(id, product, uses, going, true); }
  /** Only takes back what an engine that was killed may have left open, and lends nothing. Null: nothing was ever lent under this name. */
  async left(id: string, product: string, uses: KeyUse[]): Promise<Loan | null> { return uses.length && this.p.home.recall(`${id}-keys`) ? this.open(id, product, uses, true, false) : null; }

  private async open(id: string, product: string, uses: KeyUse[], going: boolean, lends: boolean): Promise<Loan> {
    const { home, renewMs = 15_000, rereadMs = 60_000, patienceMs = 20_000, say = console.error } = this.p, memory = `${id}-keys`;
    const known: Known = home.recall<Known>(memory) ?? { boot: "", n: 0, used: {}, calls: [], more: 0, gap: false }, hide = new Set<string>();
    let keys: LentKey[] = [], read = 0, at = 0, over = false, moved = false, hurry = false, wake = () => {}, said = "";
    const tell = (e: unknown) => { const m = (e as Error).message; if (m !== said) say(`keys: ${said = m}`); };
    const refresh = async () => { const now = await this.look(product, uses); for (const k of now.keys) hide.add(k.key); keys = now.keys; read = Date.now(); return now.wrong; };
    const order = async (what: "lend" | "end") => {
      at = Math.max(at + 1, Date.now()); const told = moved, same = { id, at, after: { boot: known.boot, n: known.n } };
      const r = await this.send(what === "lend" ? { do: what, ...same, ms: MINUTES * 60_000, keys, used: known.used, ...(told ? { moved: true } : {}) } : { do: what, ...same });
      if (told) moved = false;
      // Requests since the last renewal are lost when the way out restarts. The list says so.
      if (known.boot && known.boot !== r.boot) known.gap = true;
      known.calls.push(...r.calls); known.more = Math.max(known.more, r.more); known.boot = r.boot; known.n = r.n; for (const [h, n] of Object.entries(r.used)) known.used[h] = Math.max(known.used[h] ?? 0, n);
      home.remember(memory, known);
    };

    const wrong = await refresh().catch((e) => [`the test keys cannot be read: ${(e as Error).message}`]);
    if (wrong.length && !going) throw new NotYet(wrong.join(". "));
    if (wrong.length) tell(new Error(wrong.join(". ")));
    // Before the vault was read once, an order would take away what an engine before this one has lent.
    if (read && lends) for (const until = Date.now() + patienceMs; ;) {
      try { await order("lend"); break; } catch (e) { if (Date.now() > until || going) { if (going) { tell(e); break; } throw new NotYet(`The test key cannot be lent now: ${(e as Error).message}`); } await sleep(Math.min(1000, patienceMs / 5)); }
    }
    const loop = (async () => {
      while (!over && lends) {
        if (!hurry) await new Promise<void>((ok) => { const t = setTimeout(ok, renewMs); wake = () => { clearTimeout(t); ok(); }; }); if (over) return; hurry = false;
        // A key that was changed or removed in the vault is changed or taken back here too. A vault that is away for a moment changes nothing.
        if (Date.now() - read >= rereadMs || keys.length < uses.length) try { const w = await refresh(); if (w.length) tell(new Error(w.join(". "))); } catch (e) { tell(e); }
        if (!over && read) try { await order("lend"); said = ""; } catch (e) { tell(e); }
      }
    })();
    let done: Promise<Ended> | null = null;
    return { moved: () => { moved = hurry = true; wake(); }, end: () => done ??= (async () => {
      over = true; wake(); await loop; let back = false;
      for (let n = 0; n < 3 && !back; n++) try { await order("end"); back = true; } catch (e) { tell(e); await sleep(Math.min(1000, renewMs)); }
      const notes = [...(known.gap ? ["The way out restarted meanwhile, so the last requests before that may be missing."] : []), ...(back ? [] : ["The way out did not answer at the end, so the last requests may be missing. It forgets the key by itself after two minutes."]), ...(known.more ? [`${known.more} more refused requests are not listed.`] : [])];
      if (!read) await refresh().catch(tell);
      return { hide: [...hide], read: read > 0, log: `${JSON.stringify({ product, keys: uses.map((u) => ({ name: u.name, address: u.host, allowed: u.requests, most: u.most, sent: known.used[u.host] ?? 0 })), complete: !notes.length, notes, requests: known.calls }, null, 2)}\n` };
    })() };
  }
}
