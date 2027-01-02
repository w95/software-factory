import { createHmac, timingSafeEqual } from "node:crypto";
import { lookup } from "node:dns/promises";
import { createServer } from "node:http";
import { BlockList, connect, isIPv4, type Socket } from "node:net";
import { keys } from "./exit-keys.ts";

/**
 * The only way from a gVisor sandbox to the internet. It connects to port 443 of the hosts that the engine named for that one
 * sandbox, and reads nothing of what passes. The engine and this program share a key, so nothing has to be registered here.
 * The one exception are hosts for which an approved plan has a test key: src/exit-keys.ts reads those requests and adds the key.
 */
export interface Pass { hosts: string[]; until: number; /** Hosts that are reached only with the key lent under this name. */ loan?: { id: string; hosts: string[] }; }
const sign = (key: string, text: string) => createHmac("sha256", key).update(text).digest("base64url");
export function makePass(key: string, p: Pass): string { const text = Buffer.from(JSON.stringify(p)).toString("base64url"); return `${text}.${sign(key, text)}`; }
export function readPass(key: string, pass: string, now = Date.now()): Pass | null {
  const [text, seal, more] = pass.split("."); if (!key || !text || !seal || more !== undefined) return null;
  const good = Buffer.from(sign(key, text)), given = Buffer.from(seal);
  if (good.length !== given.length || !timingSafeEqual(good, given)) return null;
  const p = JSON.parse(Buffer.from(text, "base64url").toString("utf8")) as Pass;
  return p.until > now ? p : null;
}
/** "*.example.com" means every name below example.com, as in OpenSandbox's own rules. */
export const allowed = (host: string, hosts: string[]) => hosts.some((h) => { h = h.toLowerCase(); return h.startsWith("*.") ? host.endsWith(h.slice(1)) && host.length > h.length - 1 : host === h; });

/** Addresses that are not on the internet. An allowed name must never lead back to this machine or its neighbours. */
export const INSIDE = [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]] as const;
const inside = new BlockList();
for (const [net, bits] of INSIDE) inside.addSubnet(net, bits);
export const outside = (address: string) => isIPv4(address) && !inside.check(address);

type Find = (host: string) => Promise<string[]>;
const names: Find = async (host) => (await lookup(host, { all: true, family: 4 })).map((a) => a.address);
export function exit(key: string, o: { find?: Find; open?: (address: string) => ReturnType<typeof connect>; say?: (line: string) => void; trust?: string[]; now?: () => number } = {}) {
  const find = o.find ?? names, open = o.open ?? ((address) => connect(443, address)), say = o.say ?? console.log;
  const lent = keys(key, { find, open, say, outside, ...(o.trust ? { trust: o.trust } : {}), ...(o.now ? { now: o.now } : {}) });
  const server = createServer((q, r) => { r.writeHead(q.url === "/ready" ? 200 : 405); r.end(); });
  server.on("connect", async (q, client, head) => {
    client.on("error", () => client.destroy());
    const no = (code: string, why: string) => { say(`refused ${JSON.stringify(String(q.url).slice(0, 200))}: ${why}`); client.end(`HTTP/1.1 ${code}\r\nconnection: close\r\n\r\n`); };
    try {
      const login = Buffer.from((q.headers["proxy-authorization"] ?? "").replace(/^Basic /i, ""), "base64").toString("utf8"), pass = readPass(key, login.slice(login.indexOf(":") + 1));
      if (!pass) return no("407 Proxy Authentication Required", "no valid pass");
      const [, name, port] = String(q.url).match(/^([a-z0-9.-]+):(\d+)$/i) ?? [], host = name?.toLowerCase();
      if (!host || port !== "443" || !allowed(host, pass.hosts)) return no("403 Forbidden", "not allowed for this sandbox");
      // Never the unread way for such a host, also when nothing is lent: then each request is refused.
      if (pass.loan?.hosts.includes(host)) return lent.serve(client as Socket, head, pass.loan.id, host);
      const found = await find(host);
      if (!found.length || !found.every(outside)) return no("403 Forbidden", "the name does not lead to the internet");
      const far = open(found[0]!); let through = false;
      far.on("error", () => (through ? client.destroy() : no("502 Bad Gateway", "no connection")));
      far.on("connect", () => { through = true; say(`open ${host}`); client.write("HTTP/1.1 200 Connection Established\r\n\r\n"); if (head.length) far.write(head); far.pipe(client); client.pipe(far); });
      client.on("close", () => far.destroy()); far.on("close", () => client.destroy());
      for (const s of [client as Socket, far]) s.setTimeout(300_000, () => { client.destroy(); far.destroy(); });
    } catch { no("502 Bad Gateway", "could not look up the name"); }
  });
  server.on("close", lent.close);
  return Object.assign(server, { /** Where the engine lends keys. In the cluster only its pod gets here. */ desk: lent.desk });
}
export const LOANS_PORT = 3129;

if (import.meta.main) {
  const key = process.env.FACTORY_EXIT_KEY; if (!key) { console.error("FACTORY_EXIT_KEY is needed"); process.exit(2); }
  const way = exit(key); way.desk.listen(LOANS_PORT); way.listen(3128, () => console.log("The way out is open")); process.on("SIGTERM", () => process.exit(0));
}
