import { createHash, pbkdf2Sync } from "node:crypto";
import { isIPv4 } from "node:net";
import { stringify } from "yaml";
import { FactoryError } from "./quality/util.mjs";

/**
 * The factory's page and gateway under names on the internet, optional: Caddy with its certificates, and Authelia's login in front of
 * everything. Traffic arrives through Cloudflare's proxy, and only from there.
 */
export interface Public { page: string; gateway: string | null; }

/** From FACTORY_PAGE_DOMAIN and FACTORY_GATEWAY_DOMAIN. Without the first, nothing is public. */
export function publicNames(env: Record<string, string | undefined> = process.env): Public | null {
  const page = env.FACTORY_PAGE_DOMAIN || null, gateway = env.FACTORY_GATEWAY_DOMAIN || null;
  for (const name of [page, gateway]) if (name && !/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(name)) throw new FactoryError(`"${name}" is not a name like factory.example.com`);
  if (gateway && !page) throw new FactoryError("FACTORY_GATEWAY_DOMAIN needs FACTORY_PAGE_DOMAIN too");
  if (gateway && gateway === page) throw new FactoryError("The page and the gateway need two different names");
  // The gateway's own key would otherwise be a password on the internet.
  if (gateway && !sharedLoginOff(env)) throw new FactoryError("Make your own admin account in LiteLLM and try it first. Then set FACTORY_GATEWAY_SHARED_LOGIN=off, and only then FACTORY_GATEWAY_DOMAIN");
  return page ? { page, gateway } : null;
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

/** Nothing but the login itself answers without a session. */
export function caddyfile(p: Public, ranges: string[]): string {
  const site = (name: string, to: string) => `${name} {
	import guarded ${to}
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
	@login path /authelia /authelia/*
	handle @login {
		reverse_proxy login:9091 {
			header_up X-Forwarded-For {client_ip}
			header_up X-Forwarded-Proto https
			header_up X-Forwarded-Host {host}
		}
	}
	handle {
		forward_auth login:9091 {
			uri /api/authz/forward-auth
			header_up X-Forwarded-For {client_ip}
			header_up X-Forwarded-Proto https
			header_up X-Forwarded-Host {host}
		}
		reverse_proxy {args[0]} {
			header_up X-Forwarded-For {client_ip}
			header_up X-Forwarded-Proto https
			# The session of the login is nobody else's business.
			header_up Cookie "(^|;\\s*)factory_login=[^;]*" ""
		}
	}
}
${site(p.page, "web:80")}${p.gateway ? site(p.gateway, "gateway:4000") : ""}`;
}

/** The form that Authelia reads: PBKDF2 with SHA-512, and "." instead of "+". The same password always gives the same text. */
export function passwordHash(password: string): string {
  const rounds = 310_000, salt = createHash("sha256").update(`salt ${password}`).digest().subarray(0, 16), b64 = (b: Buffer) => b.toString("base64").replaceAll("+", ".").replaceAll("=", "");
  return `$pbkdf2-sha512$${rounds}$${b64(salt)}$${b64(pbkdf2Sync(password, salt, rounds, 64, "sha512"))}`;
}

/** Authelia's settings: one person, "admin". Each name has its own session, so its cookie is sent to no other name. */
export function loginFiles(p: Public, password: string, store: string): Record<string, string> {
  const names = [p.page, ...(p.gateway ? [p.gateway] : [])], derived = (what: string) => createHash("sha256").update(`${what} ${store}`).digest("hex");
  return {
    "configuration.yml": stringify({
      server: { address: "tcp://:9091/authelia", disable_healthcheck: true, endpoints: { authz: { "forward-auth": { implementation: "ForwardAuth", authn_strategies: [{ name: "CookieSession" }] } } } },
      log: { level: "warn" }, telemetry: { metrics: { enabled: false } }, ntp: { disable_startup_check: true },
      authentication_backend: { password_reset: { disable: true }, password_change: { disable: true }, file: { path: "/config/users.yml" } },
      access_control: { default_policy: "deny", rules: [{ domain: names, policy: "one_factor" }] },
      session: { name: "factory_login", secret: derived("session"), same_site: "lax", inactivity: "2 hours", expiration: "12 hours", remember_me: "7 days", cookies: names.map((n) => ({ domain: n, authelia_url: `https://${n}/authelia`, default_redirection_url: `https://${n}/` })) },
      // Only the visitor's address is shut out. Shutting out the user would let anybody lock the owner out.
      regulation: { modes: ["ip"], max_retries: 5, find_time: "10 minutes", ban_time: "1 hour" },
      identity_validation: { reset_password: { jwt_secret: derived("reset") } },
      storage: { encryption_key: derived("storage"), local: { path: "/data/login.sqlite3" } },
      notifier: { filesystem: { filename: "/data/messages.txt" } },
    }),
    "users.yml": stringify({ users: { admin: { disabled: false, displayname: "admin", password: passwordHash(password), email: "admin@localhost.localdomain", groups: [] } } }),
  };
}
