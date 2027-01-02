import { createServer as httpsServer } from "node:https";
import { type IncomingMessage, type ServerResponse } from "node:http";
import { connect as plain, type AddressInfo, type Socket } from "node:net";
import { connect as tls } from "node:tls";
import { authorityCertificate, certificates } from "../src/authority.ts";
import { exit, makePass } from "../src/exit.ts";
import { close as sealed, type LentKey, type Order, type Receipt } from "../src/exit-keys.ts";
import { HOLDER as PLACE } from "../src/runner/loans.ts";

/** The way out with a pretend API behind it, and sandboxes that are only connections. */
// Every key here is made up, and the API is a small program in this file.
export const EXIT = "exit-key-of-a-test", OTHER = "authority-of-the-pretend-api", HOST = "api.example.com", KEY = "made-up-key-0123456789-abcdefghij", HOLDER = PLACE;
export type Answer = (q: IncomingMessage, r: ServerResponse) => void;

export async function world(o: { answer?: Answer; now?: () => number; name?: string } = {}) {
  const got: { method: string; url: string; headers: IncomingMessage["headers"]; raw: string[]; body: string }[] = [], said: string[] = [], opened: string[] = [];
  const api = httpsServer({ ...certificates(OTHER)(o.name ?? HOST) }, (q, r) => { let body = ""; q.on("data", (c) => body += c).on("end", () => { got.push({ method: q.method!, url: q.url!, headers: q.headers, raw: q.rawHeaders, body }); (o.answer ?? ((_, r) => r.end("hello")))(q, r); }); });
  await new Promise<void>((ok) => api.listen(0, "127.0.0.1", ok)); const far = (api.address() as AddressInfo).port;
  const start = async (port = 0, desk = 0) => { const x = exit(EXIT, { find: async (h) => h === "inside.example.com" ? ["10.0.0.7"] : ["93.184.216.34"], open: (a) => { opened.push(a); return plain(far, "127.0.0.1"); }, say: (l) => said.push(l), trust: [authorityCertificate(OTHER)], ...(o.now ? { now: o.now } : {}) }); await new Promise<void>((ok) => x.desk.listen(desk, "127.0.0.1", ok)); await new Promise<void>((ok) => x.listen(port, "127.0.0.1", ok)); return x; };
  let x = await start(); const port = (x.address() as AddressInfo).port, desk = (x.desk.address() as AddressInfo).port;
  const clock = o.now ?? Date.now; let at = 0;
  const send = async (order: object) => { const r = await fetch(`http://127.0.0.1:${desk}/loans`, { method: "POST", body: new Uint8Array(sealed(EXIT, { at: at = Math.max(at + 1, clock()), after: { boot: "", n: 0 }, ...order } as Order)) }); return { status: r.status, receipt: r.status === 200 ? await r.json() as Receipt : null }; };
  const lent = (more: Partial<LentKey> = {}): LentKey => ({ host: HOST, key: KEY, header: "authorization: Bearer {key}", requests: ["GET /v1/orders", "GET /v1/orders/*", "POST /v1/orders"], most: 200, ...more });
  const pass = (id = "one", hosts = [HOST], keyed = hosts) => makePass(EXIT, { hosts, until: Date.now() + 60_000, loan: { id, hosts: keyed } });
  /** A connection as a sandbox makes it. `from` is another address on this machine, so another sandbox. */
  const line = (host = HOST, p = pass(), from = "127.0.0.1") => new Promise<Socket>((ok, fail) => {
    const s = plain({ port, host: "127.0.0.1", localAddress: from }); s.on("error", fail); s.write(`CONNECT ${host}:443 HTTP/1.1\r\nhost: ${host}:443\r\nproxy-authorization: Basic ${Buffer.from(`sandbox:${p}`).toString("base64")}\r\n\r\n`);
    s.once("data", (d) => { const code = String(d).split(" ")[1]; if (code !== "200") { s.destroy(); return fail(new Error(`CONNECT ${code}`)); } const t = tls({ socket: s, servername: host, ca: [authorityCertificate(EXIT)], ALPNProtocols: ["http/1.1"] }, () => ok(t)); t.on("error", fail); });
  });
  /** Sends exactly these signs, and gives back everything that came. */
  const raw = async (text: string, o: { host?: string; pass?: string; from?: string } = {}) => { const s = await line(o.host, o.pass, o.from); let out = ""; s.on("error", () => {}); s.on("data", (d) => out += d.toString("latin1")); s.write(text); await new Promise((ok) => s.on("close", ok)); return out; };
  const ask = (method: string, way: string, headers: Record<string, string> = {}, body = "", o = {}) => raw(`${method} ${way} HTTP/1.1\r\n${Object.entries({ host: HOST, authorization: `Bearer ${HOLDER}`, connection: "close", ...(body ? { "content-length": String(Buffer.byteLength(body)) } : {}), ...headers }).map(([k, v]) => `${k}: ${v}\r\n`).join("")}\r\n${body}`, o);
  return { got, said, opened, send, lent, pass, line, raw, ask, port, desk, lend: (keys = [lent()], more = {}) => send({ do: "lend", id: "one", ms: 120_000, keys, used: {}, ...more }), end: (more = {}) => send({ do: "end", id: "one", ...more }),
    restart: async () => { x.closeAllConnections(); x.desk.closeAllConnections(); await Promise.all([new Promise((ok) => x.close(ok)), new Promise((ok) => x.desk.listening ? x.desk.close(ok) : ok(0))]); x = await start(port, desk); },
    close: () => { x.closeAllConnections(); x.close(); x.desk.closeAllConnections(); x.desk.close(); api.closeAllConnections(); api.close(); } };
}
export type World = Awaited<ReturnType<typeof world>>;
export const status = (answer: string) => Number(answer.split(" ")[1]);
