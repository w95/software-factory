import type { Definition, LiveRule } from "../engine/types.ts";
import { previewAddress } from "../previews/rule.ts";

/**
 * A live product under a name next to the previews: "public_name: shop" in its file, and the domain only in the settings of the installation.
 * The name of a preview has at least 20 characters, see src/previews/proxy.ts. These have at most 18, so neither can ever take the other's.
 */
export const SITE_NAME = /^[a-z]([a-z0-9-]{0,16}[a-z0-9])?$/;
/** Nothing of the factory or of the cluster itself may get a public name this way. */
const NOT_THESE = /^(factory|factory-.*|opensandbox.*|kube-.*|default)$/;

/** Name and namespace of a Service in the cluster, and its port. Null for every other address, and for the factory's own. */
export function insideOf(url: string): { address: string; namespace: string; port: number } | null {
  const u = URL.canParse(url) ? new URL(url) : null, m = u?.hostname.match(/^[a-z0-9-]+\.([a-z0-9-]+)\.svc(\.cluster\.local)?$/);
  return u && m && u.protocol === "http:" && !NOT_THESE.test(m[1]!) ? { address: `${u.hostname}:${u.port || 80}`, namespace: m[1]!, port: Number(u.port || 80) } : null;
}
export interface Site { name: string; address: string; namespace: string; port: number; }
export const sitesOf = (d: Definition): Site[] => Object.values(d.products).flatMap((p) => Object.values(p.components).flatMap((c) => { const at = c.live?.public_name && insideOf(c.live.url); return at ? [{ name: c.live!.public_name!, ...at }] : []; }));

/** What people open: the address in the product file, or its name under the domain of this installation. Only the page is told that domain. */
export function openAt(live: Pick<LiveRule, "public_url" | "public_name">, url = process.env.FACTORY_LIVE_URL): string | undefined {
  return live.public_url ?? (live.public_name && url ? previewAddress(url).of(live.public_name) : undefined);
}
