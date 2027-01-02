import type { Component, KeyRule } from "./types.ts";

/**
 * A plan can ask for a test key at one outside address. The sandbox never gets it: the way out (src/exit.ts) adds it to the requests that
 * the plan names. Here is what such a wish may say, and which request it covers. The plan's check and the way out use the same rules.
 */
export const MOST = 200, CEILING = 1000;
/** Set by the system, by programs or by the factory. A product's key has another name. */
const TAKEN = /^(?:ANTHROPIC|OPENAI|CLAUDE|FACTORY|OPENSANDBOX|KUBERNETES|DOCKER|NODE|NPM|YARN|PIP|UV|PYTHON|RUBY|GEM|BUNDLE|PERL5?|JAVA|JDK|GO|CARGO|RUST|GIT|SSH|SSL|CURL|REQUESTS|LD|DYLD|BASH|LC|XDG|DBOS)(?:_|$)|PROXY$|^(?:GO|PYTHON|RUBY|PERL|BASH|JAVA)[A-Z]+$|(?:^|_)CA_(?:BUNDLE|CERTS?|FILE|PATH)$|CERT_(?:FILE|DIR)$|^(?:PATH|HOME|SHELL|USER|LOGNAME|PWD|OLDPWD|LANG|LANGUAGE|TERM|TZ|TMP|TEMP|TMPDIR|HOSTNAME|IFS|ENV|CI|PS[0-9]|PROMPT_COMMAND|EDITOR|VISUAL|PAGER|DISPLAY|DEBUG)$/;
const IN_BROWSER = /^(?:NEXT_PUBLIC_|VITE_|REACT_APP_|PUBLIC_|EXPO_PUBLIC_)/;
/** Headers that say how a request travels, where it goes or what it holds. A key never belongs there. */
const TRAVELS = /^(?:host|connection|keep-alive|te|trailer|upgrade|expect|via|forwarded|date|origin|referer|user-agent|range|cookie2?|set-cookie|pragma|cache-control|http2-settings|(?:accept|content|transfer|proxy|sec|if|access-control|x-forwarded|x-http|x-original|x-rewrite)(?:-.*)?|x-method-override)$/;
export const KEY_NAME = /^[A-Z][A-Z0-9_]{2,79}$/;

/** "authorization: Bearer {key}" in its two parts, or null. */
export function headerOf(text: unknown): { name: string; value: string } | null {
  const m = typeof text === "string" && text.length <= 200 ? text.match(/^([A-Za-z][A-Za-z0-9-]{0,63}): ?([\x21-\x7e](?:[\x20-\x7e]*[\x21-\x7e])?)$/) : null;
  return m && m[2]!.split("{key}").length === 2 && !/[{}]/.test(m[2]!.replace("{key}", "")) ? { name: m[1]!.toLowerCase(), value: m[2]! } : null;
}
function requestProblem(text: unknown): string | null {
  const said = JSON.stringify(text ?? null).slice(0, 200), m = typeof text === "string" && text.length <= 300 ? text.match(/^(GET|HEAD|POST|PUT|PATCH|DELETE) (\/\S*)$/) : null;
  if (!m) return `${said} is not a request. Write the method and the path, such as "GET /v1/orders"`;
  const parts = m[2]!.slice(1).split("/");
  if (parts[0] === "*") return `${said} opens the whole address. Name the paths that the work needs`;
  if (pathOf(m[2]!) === null || /[%?]/.test(m[2]!) || parts.some((p) => p.includes("*") && p !== "*")) return `${said} has a path that is not clear. Use plain parts, and "*" only for a whole part, such as "GET /v1/orders/*"`;
  return null;
}
/** Reads the wish for a key strictly. What is not clear goes back with the reason, and is never repaired here. */
export function readKey(component: Component, raw: unknown): { key: KeyRule } | { wrong: string } {
  const no = (wrong: string) => ({ wrong }), k = raw as Record<string, unknown>;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return no('"key" must be an object with name, variable, header and requests');
  const more = Object.keys(k).filter((x) => !["name", "variable", "header", "requests", "most"].includes(x)); if (more.length) return no(`"key" does not know ${more.slice(0, 5).join(", ").slice(0, 200)}`);
  const { name, variable, requests, most = MOST } = k, shown = (x: unknown) => JSON.stringify(x ?? null).slice(0, 120);
  if (typeof name !== "string" || !KEY_NAME.test(name)) return no(`${shown(name)} is not the name of a key. Use capitals, digits and _, such as EXAMPLE_TEST_KEY, and never the key itself`);
  if (typeof variable !== "string" || !KEY_NAME.test(variable)) return no(`${shown(variable)} is not the name of an environment variable. Use capitals, digits and _, such as EXAMPLE_API_KEY`);
  if (TAKEN.test(variable)) return no(`the variable ${variable} is used by the factory, the system or common programs. Choose the one that the product reads its key from`);
  if (IN_BROWSER.test(variable)) return no(`the variable ${variable} is sent to the browser, so it cannot hold a key`);
  const declared = component.env[variable]; if (declared && !declared.secret) return no(`${variable} is an ordinary setting in the product file, not a secret`);
  const header = headerOf(k.header); if (!header) return no(`${shown(k.header)} is not one header with {key} in it once, such as "authorization: Bearer {key}"`);
  if (TRAVELS.test(header.name)) return no(`the header ${header.name} cannot carry a key here`);
  if (!Array.isArray(requests) || !requests.length || requests.length > 20) return no('"requests" must list one to twenty requests, such as "GET /v1/orders"');
  for (const r of requests) { const wrong = requestProblem(r); if (wrong) return no(wrong); }
  if (new Set(requests).size !== requests.length) return no('"requests" has the same request twice');
  if (!Number.isInteger(most) || (most as number) < 1 || (most as number) > CEILING) return no(`"most" is how many requests one attempt may send: a whole number from 1 to ${CEILING}`);
  return { key: { name, variable, header: `${header.name}: ${header.value}`, requests: requests as string[], most: most as number } };
}

/** The path of a request, without what comes after "?". Null for everything that two programs could read in two ways. */
export function pathOf(url: string): string | null {
  const path = url.split("?")[0]!;
  if (url.length > 8000 || !/^\/(?:[A-Za-z0-9._~!$&'()*+,=:@/-]|%[0-9A-Fa-f]{2})*$/.test(path) || /[^\x21-\x7e]|#/.test(url)) return null;
  // A dot, a slash, a backslash, a percent sign, a semicolon and control signs, each in another spelling.
  if (/\/\/|%(?:2e|2f|5c|25|3b|3f|23|[01][0-9a-f]|7f)/i.test(path) || path.split("/").some((p) => p === "." || p === "..")) return null;
  return path;
}
/** "*" stands for one whole part of the path, and at the end for everything below. */
export function covers(requests: string[], method: string, path: string): boolean {
  const have = path.split("/");
  return requests.some((r) => {
    const [verb, way] = r.split(" ") as [string, string], want = way.split("/"), open = want.at(-1) === "*";
    if (verb !== method || (open ? have.length < want.length : have.length !== want.length)) return false;
    return want.every((w, n) => (w === "*" ? have[n] !== "" : w === have[n]));
  });
}

/** Only the way out of a gVisor cluster can add a key, and only the vault keeps one with its address. Null when it works here. */
export function keysOff(env: Record<string, string | undefined> = process.env): string | null {
  if (env.FACTORY_ISOLATION !== "gvisor") return "this factory does not run its sandboxes in gVisor, and only there a key can stay outside of the sandbox";
  return env.FACTORY_VAULT === "file" ? "this factory reads its keys from a file, and test keys need the vault" : null;
}
/** What a person types to save a key. It never holds the value. */
export const keyCommand = (product: string, name: string, address: string) => `npm run factory -- keys set ${name} --product ${product} --for ${address} --cluster`;
