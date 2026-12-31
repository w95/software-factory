import { isIPv4 } from "node:net";
import type { Access } from "./access.ts";
import { FactoryError } from "./quality/util.mjs";

/**
 * The factory's page, gateway and vault under names on the internet, optional: Caddy with its certificates, and Cloudflare Access's login in
 * front of everything. Traffic arrives through Cloudflare's proxy, and only from there.
 */
export interface Public { page: string; gateway: string | null; vault: string | null; access: Access; /** The names of previews, with a star for the part that differs: "*.preview.example.com" or "*-preview.example.com". Null: no previews. */ preview: string | null; }

/** From FACTORY_PAGE_DOMAIN, FACTORY_GATEWAY_DOMAIN, FACTORY_VAULT_DOMAIN, FACTORY_PREVIEW_* and FACTORY_ACCESS_*. Without the first, nothing is public. */
export function publicNames(env: Record<string, string | undefined> = process.env): Public | null {
  const page = env.FACTORY_PAGE_DOMAIN || null, gateway = env.FACTORY_GATEWAY_DOMAIN || null, vault = env.FACTORY_VAULT_DOMAIN || null, given = env.FACTORY_PREVIEW_DOMAIN || null, preview = given && !given.startsWith("*") ? `*.${given}` : given;
  for (const name of [page, gateway, vault, preview && preview.replace(/^\*[.-]/, "")]) if (name && !/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(name)) throw new FactoryError(`"${name}" is not a name like factory.example.com`);
  if (gateway && !page) throw new FactoryError("FACTORY_GATEWAY_DOMAIN needs FACTORY_PAGE_DOMAIN too");
  if (vault && !page) throw new FactoryError("FACTORY_VAULT_DOMAIN needs FACTORY_PAGE_DOMAIN too");
  if (preview && !page) throw new FactoryError("FACTORY_PREVIEW_DOMAIN needs FACTORY_PAGE_DOMAIN too");
  const all = [page, gateway, vault].filter((x) => x !== null);
  // Every name under the preview domain leads to code that nobody approved yet. So no name of the factory may be there, and it may not be under
  // one of theirs. Next to them is allowed: "preview" beside "factory" under one domain. What that costs is in the README.
  const end = preview?.slice(1) ?? "", above = end.slice(end.indexOf(".") + 1), close = preview && all.find((name) => name.endsWith(end) || name === above || above.endsWith(`.${name}`));
  if (close) throw new FactoryError(`FACTORY_PREVIEW_DOMAIN needs names of its own. "${preview}" and "${close}" are inside each other`);
  if (new Set(all).size < all.length) throw new FactoryError("The page, the gateway and the vault need different names");
  // The gateway's own key would otherwise be a password on the internet.
  if (gateway && !sharedLoginOff(env)) throw new FactoryError("Make your own admin account in LiteLLM and try it first. Then set FACTORY_GATEWAY_SHARED_LOGIN=off, and only then FACTORY_GATEWAY_DOMAIN");
  if (!page) return null;
  // Never public without a login: the team and the application of Cloudflare Access have to be known. Neither is a secret.
  const team = env.FACTORY_ACCESS_TEAM ?? "", audience = env.FACTORY_ACCESS_AUDIENCE ?? "";
  if (!/^[a-z0-9-]+$/.test(team) || !/^[0-9a-f]{64}$/.test(audience)) throw new FactoryError("FACTORY_PAGE_DOMAIN needs FACTORY_ACCESS_TEAM (the team name) and FACTORY_ACCESS_AUDIENCE (the application's AUD tag) of Cloudflare Access");
  const previews = env.FACTORY_PREVIEW_AUDIENCE ?? "";
  if (preview && (!/^[0-9a-f]{64}$/.test(previews) || previews === audience)) throw new FactoryError("FACTORY_PREVIEW_DOMAIN needs FACTORY_PREVIEW_AUDIENCE: the AUD tag of an application of its own in Cloudflare Access");
  return { page, gateway, vault, access: { team, audience, ...(preview ? { previews } : {}) }, preview };
}
export const sharedLoginOff = (env: Record<string, string | undefined> = process.env) => env.FACTORY_GATEWAY_SHARED_LOGIN === "off";

/** Cloudflare's addresses, from its own list. Without a list that makes sense nothing is opened. */
export function cloudflareRanges(text: string): string[] {
  const found = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const good = (r: string) => { const [ip, bits, more] = r.split("/"); return more === undefined && isIPv4(ip ?? "") && /^\d+$/.test(bits ?? "") && Number(bits) >= 8 && Number(bits) <= 32; };
  if (found.length < 5 || found.length > 100 || !found.every(good)) throw new FactoryError("Cloudflare's list of addresses does not look right, so the names were not opened");
  return found;
}
export const fetchRanges = async () => cloudflareRanges(await fetch("https://www.cloudflare.com/ips-v4", { signal: AbortSignal.timeout(20_000) }).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.text(); }).catch((e) => { throw new FactoryError(`Cloudflare's list of addresses could not be read: ${e.message}`); }));

/** Closing, opening and setting up the vault, and making a new root key: only on the server, never under the public name, whoever asks. A namespace can stand before "sys". */
const NEVER = "(?i)^/v1/(.*/)?sys/(seal|unseal|init|step-down|generate-root|generate-root-token|rekey|rotate/root|rotate/recovery|raw|namespaces/.*/(seal|unseal))(/|$)";

/** The names for which a certificate and a web server need to be, when they know a star only for a whole word. */
export const starred = (preview: string) => `*${preview.slice(preview.indexOf("."))}`;
/** Nothing answers without a pass from Cloudflare Access. */
export function caddyfile(p: Public, ranges: string[]): string {
  const site = (name: string, to: string, more = "") => `${name} {
	import guarded
${more}	handle {
		import asked ${to} /check
	}
}
`;
  // See src/access.ts: the one path that Cloudflare lets pass without a login.
  const settings = `	@settings path /litellm/.well-known/litellm-ui-config
	handle @settings {
		import asked gateway:4000 /check/quiet
	}
`;
  // Caddy compares the decoded and tidied path. "seal-status" is not in the list: the vault's page asks for it.
  const never = `	@never path_regexp ${NEVER}
	handle @never {
		respond "Not on this address. Use the server itself." 403
	}
`;
  // One certificate for all of them, from a file: a certificate for each would write every name into a public list. Caddy knows a star only for a whole
  // word. So for "*-preview.example.com" this answers for every other name there too: without a pass nobody gets in, and with one it is a closed preview.
  const previews = `${p.preview && starred(p.preview)} {
	tls /certificates/tls.crt /certificates/tls.key
	import marked
	handle {
		import asked previews:4500 /check/preview
	}
}
`;
  return `{
	admin off
	http_port 8080
	https_port 8443
	servers {
		protocols h1 h2
		# Cloudflare says who the visitor is. Nobody else is believed.
		trusted_proxies static ${ranges.join(" ")}
		client_ip_headers CF-Connecting-IP
	}
}
(guarded) {
	${p.preview ? "# The certificate for the others may fit these names too, but they keep their own.\n\ttls force_automate" : "tls"} {
		issuer acme {
			disable_tlsalpn_challenge
		}
	}
	import marked
}
(marked) {
	header {
		Strict-Transport-Security "max-age=31536000"
		X-Robots-Tag "noindex, nofollow"
		# Cloudflare would otherwise keep scripts and pictures, and show them without a login.
		Cloudflare-CDN-Cache-Control "no-store"
	}
}
(asked) {
	forward_auth gate:9091 {
		uri {args[1]}
		header_up X-Forwarded-For {client_ip}
		header_up X-Forwarded-Proto https
		header_up X-Forwarded-Host {host}
	}
	reverse_proxy {args[0]} {
		header_up X-Forwarded-For {client_ip}
		header_up X-Forwarded-Proto https
		# The pass is nobody else's business.
		header_up -Cf-Access-Jwt-Assertion
		header_up -Cf-Access-Authenticated-User-Email
		header_up Cookie "(^|;\\s*)CF_(Authorization|AppSession)=[^;]*" ""
	}
}
${site(p.page, "web:80")}${p.gateway ? site(p.gateway, "gateway:4000", settings) : ""}${p.vault ? site(p.vault, "openbao:8200", never) : ""}${p.preview ? previews : ""}`;
}
