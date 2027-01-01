import { createServer, type IncomingHttpHeaders, type IncomingMessage, type OutgoingHttpHeaders, type Server } from "node:http";
import { carry, carrySocket, ended, inward, outward, say, type Rules, type Words } from "../previews/proxy.ts";
import { previewAddress } from "../previews/rule.ts";
import { SITE_NAME, type Site } from "./rule.ts";

/**
 * The way from a browser to a live product whose name stands next to those of the previews. A preview runs code that nobody approved yet, and
 * a browser lets names under one domain do things to each other. So this is a pod of its own, which previews cannot reach, and it trusts nothing that a
 * neighbour can send or leave in the browser.
 */
const MARK = "__Host-";

/**
 * In the browser each cookie of the product is called __Host-NAME. Browsers let only the name itself make such a cookie, never a neighbour for the
 * whole domain. Every other cookie could be from a neighbour and is left out. So the product gets its own cookies, but no script can find or make one.
 */
export function unmarked(h: IncomingHttpHeaders): IncomingHttpHeaders {
  const own = (h.cookie ?? "").split(";").map((c) => c.trim()).filter((c) => c.startsWith(MARK)).map((c) => c.slice(MARK.length)).join("; "), { cookie: _, ...rest } = h;
  return own ? { ...rest, cookie: own } : rest;
}
/** The mark needs "Secure" and the path "/", also if the product said something else. */
export function marked(h: OutgoingHttpHeaders): OutgoingHttpHeaders {
  const all = ([h["set-cookie"] ?? []].flat() as string[]).flatMap((c) => {
    const [pair = "", ...more] = c.split(";").map((x) => x.trim()); if (pair.indexOf("=") < 1) return [];
    return [[MARK + pair, ...more.filter((x) => x && !/^(path|secure)\s*(=|$)/i.test(x)), "Path=/", "Secure"].join("; ")];
  });
  const { "set-cookie": _, ...rest } = h; return all.length ? { ...rest, "set-cookie": all } : rest;
}
/** Does a page under a neighbouring name ask, such as a preview? A link that somebody follows is fine. Browsers do not let a page lie about this. */
export function fromNeighbour(q: Pick<IncomingMessage, "headers" | "method">, domain: string): boolean {
  const h = q.headers, from = h.origin && URL.canParse(h.origin) ? new URL(h.origin).hostname : "", own = (h.host ?? "").toLowerCase().replace(/:\d+$/, "");
  if (from && from !== own && (from === domain || from.endsWith(`.${domain}`))) return true;
  return h["sec-fetch-site"] === "same-site" && !(q.method === "GET" && h["sec-fetch-mode"] === "navigate" && h["sec-fetch-dest"] === "document");
}

const NOTHING: Words = [404, "Nothing here", "This name leads nowhere."], SILENT: Words = [502, "No answer just now", "A new version may be starting. Try again in a minute."];
const REFUSED: Words = [403, "Not from there", "Another page tried to use this one. Open it by its own address."];

export function siteProxy(o: { domain: string; https: boolean; sites: Pick<Site, "name" | "address">[] }): Server {
  const table = new Map(o.sites.map((s) => [`${s.name}.${o.domain}`, s.address]));
  const rules: Rules = { inward: (h) => inward(unmarked(h), o.https), outward: (h, host) => marked(outward(h, host, o.https)) };
  const find = (q: IncomingMessage): string | Words => { const to = table.get((q.headers.host ?? "").toLowerCase().replace(/:\d+$/, "")); return !to || !q.url?.startsWith("/") ? NOTHING : fromNeighbour(q, o.domain) ? REFUSED : to; };
  const front = createServer((q, r) => { const to = find(q); if (typeof to === "string") carry(q, r, to, rules, SILENT); else say(r, to); });
  front.on("upgrade", (q, client, head) => { client.on("error", () => client.destroy()); const to = find(q); if (typeof to === "string") carrySocket(q, client, head, to, rules, { no: NOTHING, silent: SILENT }); else ended(client, to); });
  return front;
}
/** From the setting that "cluster up" writes. Anything odd in it stops the program. */
export function sitesFrom(text: string): Pick<Site, "name" | "address">[] {
  const all = JSON.parse(text) as Site[];
  if (!Array.isArray(all) || !all.length || !all.every((s) => SITE_NAME.test(s.name) && /^[a-z0-9.-]+:\d+$/.test(s.address))) throw new Error("FACTORY_SITES is not a list of names and addresses");
  return all;
}

if (import.meta.main) {
  const { FACTORY_LIVE_URL: url, FACTORY_SITES: sites } = process.env;
  if (!url || !sites) { console.error("FACTORY_LIVE_URL and FACTORY_SITES are needed"); process.exit(2); }
  const { domain, https } = previewAddress(url);
  siteProxy({ domain, https, sites: sitesFrom(sites) }).listen(4500, "0.0.0.0", () => console.log("The way to the live products is open")); process.on("SIGTERM", () => process.exit(0));
}
