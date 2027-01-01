import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Socket } from "node:net";
import { pipeline, Transform, type TransformCallback } from "node:stream";
import { connect as tlsConnect, rootCertificates, TLSSocket } from "node:tls";
import { certificates } from "./authority.ts";
import { covers, headerOf, pathOf } from "./engine/keys.ts";

/**
 * Test keys at the way out. The engine lends a key for a short time, while one piece of work goes on. For the host of a lent key, and only
 * there, this program opens HTTPS, holds each request against what the plan allows, puts the key into the approved header and sends it on.
 * Keys are only in memory: after a restart every request is refused until the engine lends again.
 */
export interface LentKey { host: string; key: string; header: string; requests: string[]; most: number; }
/** One request, as the evidence of the run shows it. Never with a header, a body or what came after "?". */
export interface KeyCall { at: string; host: string; method: string; path: string; /** The status, or why it went no further. */ answer: string; }
export type Order = { do: "lend"; id: string; at: number; ms: number; /** The work has a new sandbox, and the one before is gone. */ moved?: boolean; keys: LentKey[]; used: Record<string, number>; after: { boot: string; n: number } } | { do: "end"; id: string; at: number; after: { boot: string; n: number } };
export interface Receipt { boot: string; n: number; used: Record<string, number>; calls: KeyCall[]; /** Refused requests that are only counted. */ more: number; }

const FRESH = 60_000, LONGEST = 300_000, KEPT = 6 * 3_600_000;
const MAX_REFUSED = 200, MAX_BODY = 25 * 1024 * 1024, MAX_ANSWER = 200 * 1024 * 1024, AT_ONCE = 32, CONNECTIONS = 64, ALL_CONNECTIONS = 256;

/** Keys travel between two pods of the cluster. Sealed with the key that both have, so that nobody on the way reads, changes or invents an order. */
const seal = (exitKey: string) => Buffer.from(hkdfSync("sha256", exitKey, "", "factory exit loans", 32));
export function close(exitKey: string, order: Order): Buffer {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", seal(exitKey), iv), text = Buffer.concat([c.update(JSON.stringify(order)), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), text]);
}
export function open(exitKey: string, sealed: Buffer): Order | null {
  if (!exitKey || sealed.length < 29) return null;
  try { const d = createDecipheriv("aes-256-gcm", seal(exitKey), sealed.subarray(0, 12)); d.setAuthTag(sealed.subarray(12, 28)); return JSON.parse(Buffer.concat([d.update(sealed.subarray(28)), d.final()]).toString("utf8")) as Order; } catch { return null; }
}

/** The ways in which an answer could hold the key: as it is, a large part of it, and in the usual other spellings. */
export function spellings(key: string, header = "{key}"): Buffer[] {
  const out = new Set<string>(), part = Math.ceil(key.length * 0.75);
  for (const from of [0, 1, 2]) out.add(key.substr(Math.floor((key.length * from) / 8), part));
  const more = [key]; if (/^basic /i.test(header)) { const plain = Buffer.from(key, "base64").toString("utf8"); if (/^[\x20-\x7e]{8,}$/.test(plain)) { more.push(plain); out.add(plain); const word = plain.slice(plain.indexOf(":") + 1); if (word.length >= 8) { more.push(word); out.add(word); } } }
  for (const k of more) {
    for (const before of [0, 1, 2]) {
      // Inside a longer text the first and the last signs also depend on the neighbours, so they are left out.
      const text = Buffer.concat([Buffer.alloc(before), Buffer.from(k)]).toString("base64").replace(/=+$/, ""), sure = text.slice(before ? before + 1 : 0, Math.floor(((before + k.length) * 8) / 6));
      out.add(sure); out.add(sure.replaceAll("+", "-").replaceAll("/", "_"));
    }
    const hex = Buffer.from(k).toString("hex"); out.add(hex); out.add(hex.toUpperCase());
    out.add(encodeURIComponent(k)); out.add(encodeURIComponent(k).replace(/%../g, (x) => x.toLowerCase())); out.add(JSON.stringify(k).slice(1, -1)); out.add(k.replaceAll("/", "\\/"));
    out.add(k.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;"));
  }
  return [...out].filter((x) => x.length >= 8).map((x) => Buffer.from(x, "latin1"));
}
export class KeySeen extends Error { constructor() { super("the answer held the key"); } }
/** Passes an answer on and stops before the key. Only an end that could be the beginning of the key is held back, so a stream keeps flowing. */
export class Watch extends Transform {
  private held = Buffer.alloc(0); private seen = 0; private words: Buffer[]; private most: number;
  constructor(words: Buffer[], most = MAX_ANSWER) { super(); this.words = words; this.most = most; }
  override _transform(chunk: Buffer, _: BufferEncoding, done: TransformCallback) {
    const all = this.held.length ? Buffer.concat([this.held, chunk]) : chunk;
    if (this.words.some((w) => all.includes(w))) return done(new KeySeen());
    if ((this.seen += chunk.length) > this.most) return done(new Error("the answer is too large"));
    let keep = 0;
    for (const w of this.words) for (let n = Math.min(w.length - 1, all.length); n > keep; n--) if (all[all.length - n] === w[0] && all.subarray(all.length - n).equals(w.subarray(0, n))) { keep = n; break; }
    this.held = Buffer.from(all.subarray(all.length - keep)); done(null, all.subarray(0, all.length - keep));
  }
  override _flush(done: TransformCallback) { done(null, this.held); }
}
class Limit extends Transform {
  private seen = 0;
  override _transform(chunk: Buffer, _: BufferEncoding, done: TransformCallback) { done((this.seen += chunk.length) > MAX_BODY ? new Error("the request is too large") : null, chunk); }
}

type Lent = LentKey & { name: string; value: string; words: Buffer[] };
interface Loan { /** When the engine sent its last order, so that an older one is not taken again. */ at: number; until: number; keys: Map<string, Lent>; used: Record<string, number>; /** The first sandbox that used it. A pass that got into another one does not work there. */ from: string | null; calls: { n: number; call: KeyCall }[]; refused: number; going: Map<object, { call: KeyCall; stop: () => void }>; }

export interface Ways { find: (host: string) => Promise<string[]>; outside: (address: string) => boolean; open: (address: string) => Socket; say: (line: string) => void; /** Who may vouch for the other side. Only tests change it. */ trust?: string[]; now?: () => number; }
export function keys(exitKey: string, o: Ways) {
  const loans = new Map<string, Loan>(), ended = new Map<string, number>(), boot = randomBytes(8).toString("hex"), now = o.now ?? Date.now, certify = certificates(exitKey);
  const places = new WeakMap<Socket, { id: string; host: string; from: string }>(), lines = new Map<string, number>(); let n = 0, all = 0;

  const stop = (l: Loan) => { l.keys.clear(); for (const g of l.going.values()) g.stop(); };
  /** An engine that was away may come back for the list of requests, so that stays for a while. The key does not. */
  const current = (id: string) => { const l = loans.get(id); if (!l) return null; if (l.until > now()) return l; if (l.keys.size) stop(l); return null; };
  const sweep = setInterval(() => { for (const [id, l] of loans) { current(id); if (now() - l.until > KEPT) loans.delete(id); } for (const [id, at] of ended) if (now() - at > 2 * LONGEST) ended.delete(id); }, 5000); sweep.unref();

  /** Null: an order that is old, or that comes after the end of the same loan. */
  function take(order: Order): Receipt | null {
    if (Math.abs(now() - order.at) > FRESH || order.at <= (ended.get(order.id) ?? 0)) return null;
    current(order.id); let l = loans.get(order.id); if (l && order.at <= l.at) return null;
    if (order.do === "lend") {
      const lent = new Map(order.keys.map((k) => { const h = headerOf(k.header); if (!h) throw new Error("a header without a place for the key"); return [k.host, { ...k, ...h, words: spellings(k.key, h.value) }] as const; }));
      if (!l) loans.set(order.id, l = { at: 0, until: 0, keys: lent, used: {}, from: null, calls: [], refused: 0, going: new Map() });
      l.at = order.at; if (order.moved) l.from = null; l.keys = lent; l.until = now() + Math.min(order.ms, LONGEST);
      for (const [host, used] of Object.entries(order.used)) l.used[host] = Math.max(l.used[host] ?? 0, used);
    } else ended.set(order.id, order.at);
    if (!l) return { boot, n, used: {}, calls: [], more: 0 };
    const after = order.after.boot === boot ? order.after.n : 0, receipt = { boot, n, used: { ...l.used }, calls: l.calls.filter((c) => c.n > after).map((c) => c.call), more: Math.max(0, l.refused - MAX_REFUSED) };
    if (order.do === "end") { for (const g of l.going.values()) receipt.calls.push({ ...g.call, answer: "stopped, because the work ended" }); loans.delete(order.id); stop(l); } else l.calls = l.calls.filter((c) => c.n > after);
    return receipt;
  }

  async function answer(q: IncomingMessage, r: ServerResponse) {
    const place = places.get(q.socket)!, { id, host, from } = place, method = q.method ?? "", url = q.url ?? "", path = pathOf(url);
    const call: KeyCall = { at: new Date(now()).toISOString(), host, method: method.slice(0, 20), path: (path ?? url.split(/[?#]/)[0]!.replace(/[^\x21-\x7e]/g, "?")).slice(0, 300), answer: "" }, mine = {};
    let loan: Loan | null = null, noted = false;
    const note = (said: string, refused = false) => {
      if (noted) return; noted = true; call.answer = said; o.say(`${call.at} key ${host} ${JSON.stringify(`${call.method} ${call.path}`)} ${said}`);
      // Without a loan there is nobody to tell. What was refused is listed only up to a limit, so that nobody fills the memory.
      if (!loan) return; loan.going.delete(mine); if (!(refused && ++loan.refused > MAX_REFUSED)) loan.calls.push({ n: ++n, call });
    };
    const no = (status: number, why: string) => {
      note(`refused: ${why}`, true); q.resume(); if (r.headersSent) return void r.destroy();
      const text = `The factory's way out refused this request: ${why}.\n`; r.writeHead(status, { "content-type": "text/plain", "content-length": Buffer.byteLength(text), connection: "close", ...(status === 503 ? { "retry-after": "5" } : {}) }).end(text);
    };
    loan = current(id); const key = loan?.keys.get(host);
    if (!loan || !key) return no(503, "the test key for this address is not lent at the moment, try again in some seconds");
    if (loan.from !== null && loan.from !== from) return no(403, "the key belongs to another sandbox"); loan.from = from;
    // Everything that could mean one thing here and another thing at the other end is refused, and not repaired.
    const hosts = q.rawHeaders.filter((_, i) => i % 2 === 0 && q.rawHeaders[i]!.toLowerCase() === "host"), named = (q.headers.host ?? "").toLowerCase();
    if (hosts.length !== 1 || (named !== host && named !== `${host}:443`)) return no(421, "the Host header names another address");
    if (q.headers.upgrade !== undefined || /\bupgrade\b/i.test(q.headers.connection ?? "")) return no(501, "only ordinary requests work with a test key, and no WebSockets");
    const coded = q.headers["transfer-encoding"]; if (coded !== undefined && coded.toLowerCase() !== "chunked") return no(501, "this transfer-encoding is not supported");
    if (path === null) return no(400, "the path is not written plainly");
    const other = Object.keys(q.headers).find((h) => /^x-(?:http-method(?:-override)?|method-override|original-(?:url|uri|method)|rewrite-url|override-url)$/.test(h)) ?? (/[?&]_method=/i.test(url) ? "_method" : null);
    if (other) return no(403, `${other} could turn this into another request`);
    if (!covers(key.requests, method, path)) return no(403, `the approved plan does not allow ${method} ${call.path}`);
    if (loan.going.size >= AT_ONCE) return no(503, `more than ${AT_ONCE} requests at once`);
    if ((loan.used[host] ?? 0) >= key.most) return no(429, `the approved limit of ${key.most} requests is used up`);
    loan.used[host] = (loan.used[host] ?? 0) + 1;

    let far: TLSSocket | null = null, off = false; const lent = loan;
    const quit = (why: string) => { off = true; note(why); far?.destroy(); r.destroy(); };
    lent.going.set(mine, { call, stop: () => quit("stopped, because the key was taken back") });
    r.on("close", () => { if (!r.writableFinished) quit("cut off by the sandbox"); else far?.destroy(); });
    const broke = (why: string) => { if (off) return; off = true; far?.destroy(); if (r.headersSent) { note(`cut off: ${why}`); r.destroy(); return; } note(`failed: ${why}`); q.resume(); r.writeHead(502, { "content-type": "text/plain", connection: "close" }).end(`The factory's way out got no usable answer: ${why}.\n`); };
    try {
      const found = await o.find(host); if (off) return;
      if (!found.length || !found.every(o.outside)) return broke("the name does not lead to the internet");
      far = await reach(o.open(found[0]!), host, o.trust); if (off) return void far.destroy();
      // Time has passed. The key goes only into a request that is still allowed now.
      if (current(id) !== lent || lent.keys.get(host) !== key && lent.keys.get(host)?.key !== key.key) return quit("stopped, because the key was taken back");
      const drop = new Set(["host", "connection", "keep-alive", "te", "trailer", "transfer-encoding", "upgrade", "expect", "content-length", "accept-encoding", "range", "if-range", key.name, ...(q.headers.connection ?? "").toLowerCase().split(",").map((x) => x.trim())]), headers: Record<string, string | string[]> = Object.create(null);
      for (let i = 0; i < q.rawHeaders.length; i += 2) { const h = q.rawHeaders[i]!.toLowerCase(); if (drop.has(h) || h.startsWith("proxy-")) continue; const v = q.rawHeaders[i + 1]!, had = headers[h]; headers[h] = had === undefined ? v : Array.isArray(had) ? [...had, v] : [had, v]; }
      Object.assign(headers, { host, "accept-encoding": "identity", connection: "close", [key.name]: key.value.replace("{key}", () => key.key), ...(coded !== undefined ? { "transfer-encoding": "chunked" } : q.headers["content-length"] !== undefined ? { "content-length": q.headers["content-length"] } : {}) });
      // Without an agent, and only without one, Node writes to this connection and opens no other.
      const socket = far, up = request({ method, path: url, headers, createConnection: () => socket });
      up.on("error", (e) => broke(short(e))); up.on("response", (a) => back(a)); far.on("error", (e) => broke(short(e)));
      pipeline(q, new Limit(), up, (e) => { if (e && !up.writableFinished) broke(short(e)); });
    } catch (e) { broke(short(e)); }

    function back(a: IncomingMessage) {
      if (off) return void a.destroy();
      const packed = a.headers["content-encoding"], sent = a.headers["transfer-encoding"];
      if ((packed && packed.toLowerCase() !== "identity") || (sent && sent.toLowerCase() !== "chunked")) return broke("the answer is compressed although it must not be, so it cannot be searched for the key");
      if (a.statusCode === 206 || a.headers["content-range"]) return broke("the answer is only a part, so it cannot be searched for the key");
      const keep: string[] = [], skip = new Set(["connection", "keep-alive", "transfer-encoding", "trailer", "upgrade", "alt-svc", ...(a.headers.connection ?? "").toLowerCase().split(",").map((x) => x.trim())]);
      for (let i = 0; i < a.rawHeaders.length; i += 2) { const h = a.rawHeaders[i]!; if (!skip.has(h.toLowerCase()) && !/^proxy-/i.test(h)) keep.push(h, a.rawHeaders[i + 1]!); }
      const head = Buffer.from([a.statusMessage ?? "", ...a.rawHeaders].join("\n"), "latin1"); if (key!.words.some((w) => head.includes(w))) return broke(new KeySeen().message);
      r.sendDate = false; r.writeHead(a.statusCode!, keep); r.flushHeaders();
      const watch = new Watch(key!.words); watch.on("error", (e) => broke(short(e))); a.on("error", (e) => broke(short(e)));
      pipeline(a, watch, r, (e) => { if (e) broke(short(e)); else { note(String(a.statusCode)); far?.destroy(); } });
    }
  }

  // It listens nowhere. Connections come from the way out, after the sandbox showed its pass.
  const inner = createServer({ maxHeaderSize: 32 * 1024, keepAliveTimeout: 60_000 }, (q, r) => { answer(q, r).catch(() => r.destroy()); }); inner.timeout = 300_000;
  inner.on("clientError", (_, s) => s.destroy());
  function serve(client: Socket, head: Buffer, id: string, host: string) {
    const mine = lines.get(id) ?? 0; if (mine >= CONNECTIONS || all >= ALL_CONNECTIONS) { o.say(`refused ${host}: too many connections`); return void client.end("HTTP/1.1 503 Service Unavailable\r\nconnection: close\r\n\r\n"); }
    lines.set(id, mine + 1); all++;
    client.once("close", () => { all--; const left = lines.get(id)! - 1; if (left) lines.set(id, left); else lines.delete(id); });
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n"); if (head.length) client.unshift(head);
    const s = new TLSSocket(client, { isServer: true, ...certify(host), ALPNProtocols: ["http/1.1"] }), late = setTimeout(() => client.destroy(), 20_000);
    s.once("secure", () => clearTimeout(late)); s.on("error", () => client.destroy()); s.on("close", () => { clearTimeout(late); client.destroy(); });
    places.set(s, { id, host, from: client.remoteAddress ?? "" }); inner.emit("connection", s);
  }

  /** The engine's door. Nothing but orders under the seal is answered. */
  const desk: Server = createServer((q, r) => {
    const parts: Buffer[] = []; let size = 0;
    q.on("data", (c: Buffer) => { if ((size += c.length) > 256 * 1024) q.destroy(); else parts.push(c); }); q.on("error", () => {});
    q.on("end", () => {
      const order = q.method === "POST" && q.url === "/loans" ? open(exitKey, Buffer.concat(parts)) : null; if (!order) return void r.writeHead(403).end();
      try { const receipt = take(order); if (!receipt) return void r.writeHead(409).end(); r.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(receipt)); } catch { r.writeHead(400).end(); }
    });
  });
  return { serve, desk, take, close: () => { clearInterval(sweep); for (const l of loans.values()) stop(l); loans.clear(); inner.close(); desk.close(); } };
}
const short = (e: unknown) => { const x = e as NodeJS.ErrnoException; return x instanceof KeySeen || /too large$/.test(x.message) ? x.message : /^[A-Z_0-9]{3,60}$/.test(String(x.code ?? "")) ? `no connection (${x.code})` : "no connection"; };

/** Resolves only when the other side has proved its name. Nothing is sent before that. */
function reach(raw: Socket, host: string, trust: string[] = [...rootCertificates]): Promise<TLSSocket> {
  return new Promise((ok, fail) => {
    const s = tlsConnect({ socket: raw, servername: host, ca: trust, rejectUnauthorized: true, ALPNProtocols: ["http/1.1"] }), late = setTimeout(() => { s.destroy(); raw.destroy(); fail(Object.assign(new Error("late"), { code: "ETIMEDOUT" })); }, 20_000);
    raw.on("error", (e) => { clearTimeout(late); s.destroy(); fail(e); });
    s.once("error", (e) => { clearTimeout(late); raw.destroy(); fail(e); });
    s.once("secureConnect", () => { clearTimeout(late); if (!s.authorized) { s.destroy(); return fail(Object.assign(new Error("name"), { code: "WRONG_CERTIFICATE" })); } s.setTimeout(300_000, () => s.destroy()); ok(s); });
  });
}
