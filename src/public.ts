import { isIPv4 } from "node:net";
import type { Access } from "./access.ts";
import { FactoryError } from "./quality/util.mjs";

/**
 * The factory's page and gateway under names on the internet, optional: Caddy with its certificates, and Cloudflare Access's login in
 * front of everything. Traffic arrives through Cloudflare's proxy, and only from there.
 */
export interface Public { page: string; gateway: string | null; access: Access; }

/** From FACTORY_PAGE_DOMAIN, FACTORY_GATEWAY_DOMAIN and FACTORY_ACCESS_*. Without the first, nothing is public. */
export function publicNames(env: Record<string, string | undefined> = process.env): Public | null {
  const page = env.FACTORY_PAGE_DOMAIN || null, gateway = env.FACTORY_GATEWAY_DOMAIN || null;
  for (const name of [page, gateway]) if (name && !/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(name)) throw new FactoryError(`"${name}" is not a name like factory.example.com`);
  if (gateway && !page) throw new FactoryError("FACTORY_GATEWAY_DOMAIN needs FACTORY_PAGE_DOMAIN too");
  if (gateway && gateway === page) throw new FactoryError("The page and the gateway need two different names");
  // The gateway's own key would otherwise be a password on the internet.
  if (gateway && !sharedLoginOff(env)) throw new FactoryError("Make your own admin account in LiteLLM and try it first. Then set FACTORY_GATEWAY_SHARED_LOGIN=off, and only then FACTORY_GATEWAY_DOMAIN");
  if (!page) return null;
  // Never public without a login: the team and the application of Cloudflare Access have to be known. Neither is a secret.
  const team = env.FACTORY_ACCESS_TEAM ?? "", audience = env.FACTORY_ACCESS_AUDIENCE ?? "";
  if (!/^[a-z0-9-]+$/.test(team) || !/^[0-9a-f]{64}$/.test(audience)) throw new FactoryError("FACTORY_PAGE_DOMAIN needs FACTORY_ACCESS_TEAM (the team name) and FACTORY_ACCESS_AUDIENCE (the application's AUD tag) of Cloudflare Access");
  return { page, gateway, access: { team, audience } };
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
	tls {
		issuer acme {
			disable_tlsalpn_challenge
		}
	}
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
${site(p.page, "web:80")}${p.gateway ? site(p.gateway, "gateway:4000", settings) : ""}`;
}
