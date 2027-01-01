import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { FactoryError } from "../quality/util.mjs";
import { Home } from "./home.ts";

/** Where the factory's keys come from. "up" with FACTORY_VAULT chooses it, and it stays until the next choice. Without a choice it is the vault. */
export function vaultKind(home = new Home()): "file" | "openbao" {
  const chosen = home.at("vault.kind"), kind = process.env.FACTORY_VAULT || (existsSync(chosen) ? readFileSync(chosen, "utf8").trim() : "openbao");
  if (kind !== "file" && kind !== "openbao") throw new FactoryError(`FACTORY_VAULT is "${kind}". Use file or openbao`);
  return kind;
}
export const keepVaultKind = (home: Home) => writeFileSync(home.at("vault.kind"), vaultKind(home));

/** OpenBao's own keys, made once. vault.key opens the stored data: without it, a backup of the database cannot be read. */
export function vaultEnv(home: Home, database: string): Record<string, string> {
  const own = (name: string) => { if (!existsSync(home.at(name))) writeFileSync(home.at(name), randomBytes(32).toString("hex"), { mode: 0o600 }); return readFileSync(home.at(name), "utf8").trim(); };
  return { VAULT_KEY: own("vault.key"), VAULT_ADMIN_PASSWORD: own("vault-admin.key"), VAULT_ENGINE_PASSWORD: own("vault-engine.key"), BAO_PG_CONNECTION_URL: database };
}
export const VAULT_URL = () => process.env.FACTORY_VAULT_URL ?? `http://127.0.0.1:${process.env.FACTORY_VAULT_PORT ?? 8210}`;

const NAME = /^[A-Z][A-Z0-9_]*$/;
/**
 * What the engine may do. infra/openbao/vault.hcl says the same for a new vault, and "up" brings an existing one up to date.
 * Test keys of products have a place of their own: the engine reads one by its name and cannot list them.
 */
export const ENGINE_POLICY = `path "kv/data/factory/*" { capabilities = ["read"] }
path "kv/metadata/factory/*" { capabilities = ["list"] }
path "kv/data/products/+/test/+" { capabilities = ["read"] }
`;
/** A test key of a product, with the only address that it is for. */
export interface TestKey { value: string; address: string; version: number; at: string; }
const testKey = (part: "data" | "metadata", product: string, name = "") => {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(product) || (name && !NAME.test(name))) throw new FactoryError(`"${product} ${name}" is not a product and the name of a key`);
  return `kv/${part}/products/${product}/test${name && `/${name}`}`;
};
type Who = "admin" | "engine";
export class OpenBao {
  private home: Home; private url: string; private who: Who; private token: Promise<string> | null = null;
  constructor(home: Home, who: Who, url = VAULT_URL()) { this.home = home; this.who = who; this.url = url; }

  private async send(method: string, way: string, body?: object, token?: string) {
    const r = await fetch(`${this.url}/v1/${way}`, { method, headers: token ? { "x-vault-token": token } : {}, body: body && JSON.stringify(body), signal: AbortSignal.timeout(15_000) }).catch((e) => { throw new FactoryError(`The vault does not answer at ${this.url}: ${e.cause?.message ?? e.message}`); });
    const text = await r.text(); let json: any = {}; try { json = text ? JSON.parse(text) : {}; } catch { /* told below */ }
    return { status: r.status, json };
  }
  ready = () => this.send("GET", "sys/health").then((r) => r.status === 200, () => false);
  /** In a cluster the engine shows its Kubernetes identity. On one machine it has a password file. */
  private async login(): Promise<string> {
    const pod = process.env.FACTORY_VAULT_IDENTITY, file = `vault-${this.who}.key`;
    if (!pod && !existsSync(this.home.at(file))) throw new FactoryError(`${this.home.at(file)} is missing, so the vault cannot be opened. Use "factory up" first`);
    const r = pod ? await this.send("POST", "auth/kubernetes/login", { role: "engine", jwt: readFileSync(pod, "utf8").trim() }) : await this.send("POST", `auth/userpass/login/${this.who}`, { password: readFileSync(this.home.at(file), "utf8").trim() });
    if (r.status !== 200) throw new FactoryError(`The vault did not accept the login of the ${this.who} (${r.status}): ${(r.json.errors ?? []).join(", ").slice(0, 300)}`);
    return r.json.auth.client_token;
  }
  private async ask(method: string, way: string, body?: object) {
    const token = () => this.token ??= this.login().catch((e) => { this.token = null; throw e; }), used = token();
    let r = await this.send(method, way, body, await used);
    // A login ends after some minutes, and the engine lives longer.
    if (r.status === 403) { if (this.token === used) this.token = null; r = await this.send(method, way, body, await token()); }
    if (r.status >= 400 && r.status !== 404) throw new FactoryError(`The vault refused ${method} ${way} (${r.status}): ${(r.json.errors ?? []).join(", ").slice(0, 300)}`);
    return r;
  }
  /** Every name the vault knows, also those whose value was removed. */
  names = async (): Promise<string[]> => (await this.ask("LIST", "kv/metadata/factory")).json.data?.keys ?? [];
  async read(name: string): Promise<{ value: string; version: number; at: string } | null> {
    const d = (await this.ask("GET", `kv/data/factory/${name}`)).json.data;
    return typeof d?.data?.value === "string" ? { value: d.data.value, version: d.metadata.version, at: d.metadata.created_time } : null;
  }
  async write(name: string, value: string) {
    if (!NAME.test(name)) throw new FactoryError(`"${name}" is not a key name. Use capitals, digits and _`);
    if (!value || /[\r\n\0]/.test(value)) throw new FactoryError(`The value of ${name} must be one line and not empty`);
    await this.ask("POST", `kv/data/factory/${name}`, { data: { value } });
  }
  /** The name stays known, so that an old value in secrets.env does not come back at the next "up". */
  remove = async (name: string) => { await this.ask("DELETE", `kv/data/factory/${name}`); };
  /** A vault that was set up by an earlier version does not know the newest rules. Only the admin can do this, and it can be repeated. */
  async keepPolicy(say: (line: string) => void) {
    const now = (await this.ask("GET", "sys/policies/acl/engine")).json.data?.policy; if (typeof now === "string" && now.trim() === ENGINE_POLICY.trim()) return;
    await this.ask("PUT", "sys/policies/acl/engine", { policy: ENGINE_POLICY }); say("The vault has the newest rules for the engine.");
  }
  testKeys = async (product: string): Promise<string[]> => (await this.ask("LIST", testKey("metadata", product))).json.data?.keys ?? [];
  async readTestKey(product: string, name: string): Promise<TestKey | null> {
    const d = (await this.ask("GET", testKey("data", product, name))).json.data;
    return typeof d?.data?.value === "string" ? { value: d.data.value, address: String(d.data.address ?? ""), version: d.metadata.version, at: d.metadata.created_time } : null;
  }
  writeTestKey = async (product: string, name: string, value: string, address: string) => { await this.ask("POST", testKey("data", product, name), { data: { value, address } }); };
  /** With all its versions. */
  removeTestKey = async (product: string, name: string) => { await this.ask("DELETE", testKey("metadata", product, name)); };
  async all(): Promise<Record<string, string>> {
    const found = await Promise.all((await this.names()).map(async (n) => [n, (await this.read(n))?.value] as const));
    return Object.fromEntries(found.filter((x): x is readonly [string, string] => !!x[1]));
  }
}

export const APP = "GITHUB_APP";
/** Copies keys the vault has never seen from the files on this machine. After that the vault decides, and the files are not read again. */
export async function fillVault(home: Home, vault: OpenBao, say: (line: string) => void) {
  const known = new Set(await vault.names()), app = home.at("github-app.json"), old = home.fromFile();
  if (existsSync(app)) old[APP] = JSON.stringify(JSON.parse(readFileSync(app, "utf8")));
  for (const [name, value] of Object.entries(old)) {
    if (!known.has(name)) { await vault.write(name, value); say(`${name} is now in the vault.`); }
    else if (!(await vault.read(name))) say(`${name} was removed from the vault, so it is not used, although it is still in a file on this machine.`);
    else if ((await vault.read(name))!.value !== value) say(`${name} has another value in the vault than in ${name === APP ? "github-app.json" : "secrets.env"}. The vault's value is used. To change it: factory keys set ${name}`);
  }
}
/** Reads the keys once, before anything needs them. A new value is used after the next "up". */
export async function openVault(home: Home, who: Who = "engine") {
  if (vaultKind(home) === "file") return;
  const vault = new OpenBao(home, who);
  // Both start at the same time in a cluster.
  for (let n = 0; ; n++) { try { home.opened = await vault.all(); return; } catch (e) { if (!process.env.FACTORY_VAULT_IDENTITY || n >= 30) throw e; await new Promise((r) => setTimeout(r, 2000)); } }
}
