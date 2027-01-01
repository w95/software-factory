import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, request, type IncomingHttpHeaders, type IncomingMessage, type OutgoingHttpHeaders, type Server, type ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { previewAddress } from "./rule.ts";

/**
 * The way from a browser to a preview. It stands next to code that an agent wrote, so it is a program of its own and holds no key of the
 * factory: the engine tells it which names are open. Its own key only proves that it is the engine who tells.
 */
export interface Open { name: string; address: string; /** Answers with 200 when the product is there. */ ready: string; /** After this moment it is closed, whatever else happens. */ until: number; }
/** "answers" is null as long as nobody tried. */
export interface Seen { visited: number | null; answers: boolean | null; }
interface Held extends Open, Seen { tried: number; trying: boolean; /** What has to end when the preview closes. */ going: Set<{ destroy(): unknown }>; }

/** Without word from the engine for so long, nobody gets in: it may have closed something in the meantime. */
const SILENCE = 120_000, AGAIN = 15_000;
const HOP = new Set(["connection", "keep-alive", "proxy-connection", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade"]);
const NOT_IN = /^(cf-|x-forwarded-|x-real-ip$|true-client-ip$|forwarded$|cdn-loop$)/, NOT_OUT = /^(alt-svc|strict-transport-security|x-robots-tag|expires|pragma|(.*-)?cache-control)$/;
const OURS = /^\s*(__(host-|secure-)?)?(cf|factory)_/i;

/** What the product may see of a request: nothing of the login, of the factory, or of where the visitor is. */
export function inward(h: IncomingHttpHeaders, https: boolean): OutgoingHttpHeaders {
  const named = new Set(String(h.connection ?? "").toLowerCase().split(",").map((x) => x.trim())), out: OutgoingHttpHeaders = {};
  for (const [k, v] of Object.entries(h)) if (v !== undefined && !HOP.has(k) && !named.has(k) && !NOT_IN.test(k)) out[k] = v;
  const cookies = (h.cookie ?? "").split(";").filter((c) => c.trim() && !OURS.test(c)).map((c) => c.trim()).join("; ");
  if (cookies) out.cookie = cookies; else delete out.cookie;
  // Without this, a body without a length would be sent without any mark where it ends.
  if (h["transfer-encoding"]) { out["transfer-encoding"] = "chunked"; delete out["content-length"]; }
  return { ...out, "x-forwarded-proto": https ? "https" : "http", "x-forwarded-host": h.host };
}
/** What a browser may get from the product: no cookie for other names, nothing that is kept or found by search engines. */
export function outward(h: IncomingHttpHeaders, host: string, https: boolean): OutgoingHttpHeaders {
  const named = new Set(String(h.connection ?? "").toLowerCase().split(",").map((x) => x.trim())), out: OutgoingHttpHeaders = {};
  for (const [k, v] of Object.entries(h)) if (v !== undefined && !HOP.has(k) && !named.has(k) && !NOT_OUT.test(k)) out[k] = v;
  const cookies = (h["set-cookie"] ?? []).filter((c) => !/;\s*domain\s*=/i.test(c) && !OURS.test(c));
  if (cookies.length) out["set-cookie"] = cookies; else delete out["set-cookie"];
  // The product does not know that there is https in front of it.
  if (https && h.location?.toLowerCase().startsWith(`http://${host.toLowerCase()}`)) out.location = `https${h.location.slice(4)}`;
  return { ...out, "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" };
}

const page = (title: string, text: string) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><body style="font:16px/1.5 system-ui,sans-serif;max-width:32em;margin:20vh auto;padding:0 20px"><h1 style="font-size:22px">${title}</h1><p>${text}</p>`;
const CLOSED = [404, "This preview is closed", "Open the run in the factory to see whether there is a newer one."] as const;
const AWAY = [503, "One moment", "The factory does not answer just now. Try again in a minute."] as const;
const SILENT = [502, "This preview does not answer", "The product in it may have stopped. Try again in a moment."] as const;
const plain = { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex, nofollow", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'", "x-content-type-options": "nosniff" };
const same = (a: string, b: string) => timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());

export type Words = readonly [code: number, title: string, text: string];
/** What changes in the headers on the way to a product and back. */
export interface Rules { inward(h: IncomingHttpHeaders): OutgoingHttpHeaders; outward(h: IncomingHttpHeaders, host: string): OutgoingHttpHeaders; }
/** Where to send it. The path is tidied first, so that dots in it never lead out of the product. */
export function wayTo(address: string, at: string) {
  const to = new URL(`http://${address}`), u = new URL(`http://x${at}`);
  return { host: to.hostname, port: to.port, path: `${to.pathname === "/" ? "" : to.pathname.replace(/\/$/, "")}${u.pathname}${u.search}` };
}
export const say = (r: ServerResponse, [code, title, text]: Words) => { if (r.headersSent) r.destroy(); else r.writeHead(code, plain).end(page(title, text)); };
export const ended = (client: Duplex, [code, title]: Words) => void client.end(`HTTP/1.1 ${code} Closed\r\nconnection: close\r\ncontent-type: text/plain\r\n\r\n${title}\n`, () => client.destroy());
/** One request to the product and its answer back. */
export function carry(q: IncomingMessage, r: ServerResponse, address: string, rules: Rules, silent: Words) {
  const out = request({ ...wayTo(address, q.url!), method: q.method, headers: rules.inward(q.headers), agent: false, timeout: 120_000 }, (a) => {
    r.writeHead(a.statusCode!, rules.outward(a.headers, q.headers.host!)); a.pipe(r); a.on("error", () => r.destroy());
  });
  out.on("timeout", () => out.destroy(new Error("no answer"))); out.on("error", () => say(r, silent));
  r.on("close", () => out.destroy()); q.pipe(out);
}
/** Only WebSockets: any other change of protocol would take the connection out of these rules. */
export function carrySocket(q: IncomingMessage, client: Duplex, head: Buffer, address: string, rules: Rules, o: { no: Words; silent: Words; heard?: () => void }) {
  if (q.headers.upgrade?.toLowerCase() !== "websocket" || !q.url?.startsWith("/")) return ended(client, o.no);
  const as = { connection: "Upgrade", upgrade: "websocket" }, out = request({ ...wayTo(address, q.url), method: q.method, headers: { ...rules.inward(q.headers), ...as }, agent: false, timeout: 30_000 });
  client.on("close", () => out.destroy());
  out.on("timeout", () => out.destroy(new Error("no answer"))); out.on("error", () => ended(client, o.silent));
  out.on("response", (a) => { a.resume(); ended(client, o.silent); });
  out.on("upgrade", (a, far, first) => {
    const lines = Object.entries({ ...rules.outward(a.headers, q.headers.host!), ...as }).flatMap(([k, v]) => [v].flat().map((x) => `${k}: ${x}`));
    client.write(`HTTP/1.1 101 Switching Protocols\r\n${lines.join("\r\n")}\r\n\r\n`); if (first.length) client.write(first); if (head.length) far.write(head);
    far.setTimeout(0); far.on("error", () => client.destroy()); far.on("close", () => client.destroy()); client.on("close", () => far.destroy());
    // Nobody half closes a WebSocket. Without this, a visitor who left would keep both ends open.
    client.on("end", () => client.destroy()); far.on("end", () => far.destroySoon());
    if (o.heard) client.on("data", o.heard); far.pipe(client); client.pipe(far);
  });
  out.end();
}

export function previewProxy(o: { domain: string; https: boolean; key: string; now?: () => number }): { front: Server; back: Server } {
  const now = o.now ?? Date.now, table = new Map<string, Held>(); let told = -Infinity;
  const drop = (p: Held) => { table.delete(p.name); for (const x of p.going) x.destroy(); };
  /** The preview of this name, or what to say instead. */
  const find = (q: IncomingMessage): Held | typeof CLOSED | typeof AWAY => {
    const host = (q.headers.host ?? "").toLowerCase().replace(/:\d+$/, ""), end = `.${o.domain}`;
    if (now() - told > SILENCE) return AWAY;
    const p = host.endsWith(end) ? table.get(host.slice(0, -end.length)) : undefined;
    return p && p.until > now() ? p : CLOSED;
  };
  const rules: Rules = { inward: (h) => inward(h, o.https), outward: (h, host) => outward(h, host, o.https) };

  const front = createServer((q, r) => {
    const p = find(q); if (!("name" in p)) return say(r, p);
    if (!q.url?.startsWith("/")) return say(r, CLOSED);
    p.visited = now(); p.going.add(r); r.on("close", () => p.going.delete(r));
    carry(q, r, p.address, rules, SILENT);
  });
  front.on("upgrade", (q, client, head) => {
    client.on("error", () => client.destroy());
    const p = find(q); if (!("name" in p)) return ended(client, p);
    p.visited = now(); p.going.add(client); client.on("close", () => p.going.delete(client));
    carrySocket(q, client, head, p.address, rules, { no: CLOSED, silent: SILENT, heard: () => { p.visited = now(); } });
  });

  /** Does the product answer from here? Tried until it does, and then now and then. The visitor does not count this as a visit. */
  const look = (p: Held) => {
    if (p.trying || (p.answers === true && now() - p.tried < AGAIN)) return;
    p.trying = true; const done = (yes: boolean) => { p.trying = false; p.tried = now(); p.answers = yes; };
    const q = request({ ...wayTo(p.address, p.ready), headers: { host: `${p.name}.${o.domain}` }, agent: false, timeout: 10_000 }, (a) => { a.resume(); done(a.statusCode === 200); });
    q.on("timeout", () => q.destroy(new Error("no answer"))); q.on("error", () => done(false)); q.end();
  };
  const GOOD = /^[\w.-]+:\d+(\/[\w./-]*)?$/;
  const back = createServer(async (q, r) => {
    const answer = (code: number, body: object = {}) => r.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(body));
    try {
      if (q.method === "GET" && q.url === "/ready") return answer(200);
      if (!o.key || !same(q.headers.authorization ?? "", `Bearer ${o.key}`)) return answer(403);
      if (q.method !== "POST" || q.url !== "/previews") return answer(404);
      let text = ""; for await (const c of q) { text += c; if (text.length > 64 * 1024) return answer(413); }
      const list = (JSON.parse(text) as { previews: Open[] }).previews;
      if (!list.every((x) => /^[a-z0-9][a-z0-9-]{18,61}[a-z0-9]$/.test(x.name) && GOOD.test(x.address) && x.ready.startsWith("/") && Number.isFinite(x.until))) return answer(400);
      told = now();
      for (const p of [...table.values()]) if (!list.some((x) => x.name === p.name && x.address === p.address)) drop(p);
      for (const x of list) { const p = table.get(x.name); if (p) Object.assign(p, { ready: x.ready, until: x.until }); else table.set(x.name, { name: x.name, address: x.address, ready: x.ready, until: x.until, visited: null, answers: null, tried: 0, trying: false, going: new Set() }); }
      for (const p of table.values()) look(p);
      return answer(200, { seen: Object.fromEntries([...table.values()].map((p) => [p.name, { visited: p.visited, answers: p.answers } satisfies Seen])) });
    } catch { return answer(400); }
  });
  // Connections that stay open end too, also when the engine is away.
  const timer = setInterval(() => { for (const p of [...table.values()]) if (p.until <= now() || now() - told > SILENCE) for (const x of p.going) x.destroy(); }, 15_000); timer.unref(); front.on("close", () => clearInterval(timer));
  return { front, back };
}

/** Tells the proxy what is open, and gets back what it saw. */
export const tellProxy = (url: string, key: string) => async (previews: Open[]): Promise<Record<string, Seen>> => {
  const r = await fetch(`${url}/previews`, { method: "POST", headers: { authorization: `Bearer ${key}` }, body: JSON.stringify({ previews }), signal: AbortSignal.timeout(10_000) }).catch((e) => { throw new Error(`the proxy for previews does not answer: ${e.cause?.message ?? e.message}`); });
  if (!r.ok) throw new Error(`the proxy for previews refused the engine (${r.status})`);
  return (await r.json() as { seen: Record<string, Seen> }).seen;
};
export async function runProxy(url: string, key: string, listen: string, ports: [number, number] = [4500, 4501]): Promise<() => void> {
  const { domain, https } = previewAddress(url), { front, back } = previewProxy({ domain, https, key }), all = [front, back];
  await Promise.all(all.map((s, n) => new Promise<void>((ok, no) => s.once("error", no).listen(ports[n], listen, ok))));
  return () => { for (const s of all) { s.closeAllConnections(); s.close(); } };
}

if (import.meta.main) {
  const { FACTORY_PREVIEW_URL: url, FACTORY_PREVIEW_KEY: key } = process.env;
  if (!url || !key) { console.error("FACTORY_PREVIEW_URL and FACTORY_PREVIEW_KEY are needed"); process.exit(2); }
  await runProxy(url, key, process.env.FACTORY_PREVIEW_LISTEN ?? "127.0.0.1"); console.log("The way to previews is open"); process.on("SIGTERM", () => process.exit(0));
}
