// "May this visitor in?" for the names on the internet. Cloudflare Access asks the person to log in and signs a pass; the proxy asks here
// about every request. Checking the pass ourselves matters: coming from a Cloudflare address proves nothing, anybody can send from there.
// The factory's page checks the same pass once more by itself, because a program inside the cluster could ask it without the proxy.
import { createPublicKey, verify, type JsonWebKey, type KeyObject } from "node:crypto";
import { createServer } from "node:http";

const HOUR = 3_600_000;
export interface Access { team: string; audience: string; /** Previews are an application of their own, so a pass for one never opens the other. */ previews?: string; /** The same for MCP. */ mcp?: string; }
export const issuer = (a: Access) => `https://${a.team}.cloudflareaccess.com`;
const read = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

/** Null when the pass is good, otherwise why not. "keys" are Cloudflare's, by name. */
export function refusal(pass: string | undefined, a: Access, keys: Map<string, KeyObject>, now = Date.now()): string | null {
  if (!pass) return "no pass";
  try {
    const parts = pass.split("."); if (parts.length !== 3) return "not a pass";
    const head = read(parts[0]!), key = keys.get(head.kid);
    if (head.alg !== "RS256" || !key) return "not signed by Cloudflare";
    if (!verify("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2]!, "base64url"))) return "not signed by Cloudflare";
    const says = read(parts[1]!), at = now / 1000;
    if (says.iss !== issuer(a)) return "from another team";
    if (![says.aud].flat().includes(a.audience)) return "for something else";
    if (says.type !== "app") return "not a pass for a page";
    if (typeof says.exp !== "number" || says.exp <= at) return "too old";
    if ([says.nbf, says.iat].some((t) => t !== undefined && !(typeof t === "number" && t <= at + 60))) return "not valid yet";
    return null;
  } catch { return "not a pass"; }
}

/** Cloudflare's signing keys. They change every few weeks, so they are read again each hour, and sooner when a new name appears. */
export class Keys {
  known = new Map<string, KeyObject>(); private good = 0; private tried = 0; private readonly a: Access; private readonly get: typeof fetch;
  constructor(a: Access, get: typeof fetch = fetch) { this.a = a; this.get = get; }
  async fresh(kid?: string): Promise<Map<string, KeyObject>> {
    const now = Date.now(), due = now - this.good > HOUR || (kid !== undefined && !this.known.has(kid));
    if (due && now - this.tried > 30_000) {
      this.tried = now;
      try {
        const r = await this.get(`${issuer(this.a)}/cdn-cgi/access/certs`, { signal: AbortSignal.timeout(8000), redirect: "error" }); if (!r.ok) throw new Error(`answer ${r.status}`);
        const list = ((await r.json()) as { keys: (JsonWebKey & { kid: string })[] }).keys.filter((k) => k.kty === "RSA" && k.kid);
        if (!list.length) throw new Error("no keys");
        this.known = new Map(list.map((k) => [k.kid, createPublicKey({ key: k, format: "jwk" })])); this.good = now;
      } catch (e) { console.error(`Cloudflare's keys could not be read: ${(e as Error).message}`); }
    }
    // Could not check for a day: nobody gets in.
    return now - this.good < 24 * HOUR ? this.known : new Map();
  }
}

/** The same for one request: null lets it in. A key that is not known yet is looked up first. */
export async function refused(pass: string | undefined, a: Access, keys: Keys): Promise<string | null> {
  let kid: string | undefined; try { kid = String(read(pass!.split(".")[0]!).kid); } catch { /* refused below */ }
  return refusal(pass, a, await keys.fresh(kid));
}

export function gate(a: Access, keys = new Keys(a)) {
  return createServer(async (q, r) => {
    const answer = (code: number, text: string) => { r.writeHead(code, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }); r.end(`${text}\n`); };
    try {
      if (q.url === "/ready") return (await keys.fresh()).size ? answer(200, "ready") : answer(503, "Cloudflare's keys are missing");
      // LiteLLM's page asks for its settings without its cookie, and stops when it is sent to a login. So Cloudflare lets that one path pass,
      // and here it is "not found" without a pass, which the page understands. Cloudflare adds no header there, only the cookie has the pass.
      // Caddy leaves the visitor's own question mark and what follows on the path. Which pass counts must not depend on that.
      const at = q.url!.split("?")[0], its = at === "/check/preview" ? { ...a, audience: a.previews ?? "" } : at === "/check/mcp" ? { ...a, audience: a.mcp ?? "" } : at === "/check" || at === "/check/quiet" ? a : { ...a, audience: "" };
      // A preview can be under the same domain as the factory, and then a browser sends the login along with what a script there asks for. A browser always
      // says which page asks, except for a plain visit. So a request from any other page ends here, before the page, the gateway or the vault sees it.
      const from = q.headers.origin; if (at !== "/check/preview" && from !== undefined && from !== `https://${[q.headers["x-forwarded-host"]].flat()[0]}`) return answer(403, "This request came from another page.");
      const quiet = at === "/check/quiet", cookie = quiet ? (q.headers.cookie ?? "").match(/(?:^|;\s*)CF_Authorization=([^;]*)/)?.[1] : undefined;
      const pass = [q.headers["cf-access-jwt-assertion"]].flat()[0] ?? cookie;
      const no = !its.audience ? "no such page" : await refused(pass, its, keys); return !no ? answer(200, "ok") : quiet ? answer(404, "Not found") : answer(403, "Log in through Cloudflare first.");
    } catch { return answer(403, "Log in through Cloudflare first."); }
  });
}

if (import.meta.main) {
  const a = { team: process.env.FACTORY_ACCESS_TEAM ?? "", audience: process.env.FACTORY_ACCESS_AUDIENCE ?? "", ...(process.env.FACTORY_PREVIEW_AUDIENCE ? { previews: process.env.FACTORY_PREVIEW_AUDIENCE } : {}), ...(process.env.FACTORY_MCP_AUDIENCE ? { mcp: process.env.FACTORY_MCP_AUDIENCE } : {}) };
  if (!a.team || !a.audience) { console.error("FACTORY_ACCESS_TEAM and FACTORY_ACCESS_AUDIENCE are needed"); process.exit(2); }
  gate(a).listen(9091, () => console.log("The gate is open for asking")); process.on("SIGTERM", () => process.exit(0));
}
