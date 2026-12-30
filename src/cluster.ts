import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isIPv4 } from "node:net";
import { userInfo } from "node:os";
import path from "node:path";
import type { Definition } from "./engine/types.ts";
import { buildImages, buildScanners, checkKeys, docker, infra, needsScanners } from "./local.ts";
import { caddyfile, fetchRanges, publicNames } from "./public.ts";
import { FactoryError } from "./quality/util.mjs";
import { ownKeys } from "./runner/litellm.ts";
import { HARNESS } from "./runner/harness.ts";
import type { Home } from "./runner/home.ts";
import { SCANNERS } from "./runner/scan.ts";
import { fillVault, keepVaultKind, OpenBao, vaultEnv, vaultKind } from "./runner/vault.ts";

const NAMESPACES = ["factory", "factory-sandboxes", "opensandbox-system"];
/** The cluster is always named, so that a command never reaches another cluster you happen to be connected to. */
export const clusterName = (given?: string) => given ?? process.env.FACTORY_CLUSTER ?? "orbstack";
function kubectl(cluster: string, args: string[], input?: string): string {
  try { return execFileSync("kubectl", ["--context", cluster, ...args], { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 }); }
  catch (e: any) { throw new FactoryError(e.code === "ENOENT" ? "kubectl is not installed. OrbStack brings it when Kubernetes is turned on in its settings" : `kubectl ${args.slice(0, 3).join(" ")} failed on "${cluster}": ${String(e.stderr).trim().slice(0, 800)}`); }
}
const secret = (namespace: string, name: string, data: Record<string, string>) => ({ apiVersion: "v1", kind: "Secret", metadata: { name, namespace }, stringData: data });
/** Made once, kept with your other keys. */
export const own = (home: Home, name: string) => { if (!existsSync(home.at(name))) writeFileSync(home.at(name), randomBytes(24).toString("hex"), { mode: 0o600 }); return readFileSync(home.at(name), "utf8"); };

function wait(cluster: string, ns: string, what: string) {
  try { kubectl(cluster, ["rollout", "status", "-n", ns, what, "--timeout=300s"]); }
  catch (e) { throw new FactoryError(`${(e as Error).message}\n${kubectl(cluster, ["get", "pods", "-n", ns])}\n${kubectl(cluster, ["logs", "-n", ns, what, "--tail=5"])}`); }
}

/** The IPv4 addresses of the cluster's machines, as a list for a network policy. Sandboxes must not reach them. IPv6 is closed anyway. */
export function nodeAddresses(nodes: { items: { status: { addresses?: { type: string; address: string }[] } }[] }): string {
  const found = nodes.items.flatMap((n) => n.status.addresses ?? []).filter((a) => a.type !== "Hostname" && isIPv4(a.address)).map((a) => `${a.address}/32`);
  if (found.length === 0) throw new FactoryError("The cluster does not say which IPv4 address its machines have, so the sandboxes cannot be kept away from them");
  return [...new Set(found)].join(", ");
}

/** Puts the factory into a cluster. Safe to run again, for example after changing a key. */
export async function clusterUp(home: Home, d: Definition, cluster: string, say: (line: string) => void, root?: string) {
  // Read first, so that a wrong name stops everything before anything changes.
  const open = publicNames(), ranges = open ? await fetchRanges() : [];
  if (open?.vault && vaultKind(home) !== "openbao") throw new FactoryError("FACTORY_VAULT_DOMAIN needs the vault, but this factory reads its keys from a file");
  kubectl(cluster, ["get", "--raw", "/readyz"]);
  say(`Cluster: ${cluster}`);
  // checkKeys also makes the factory's own keys, so it comes before the passwords.
  home.prepare();
  mkdirSync(home.dir, { recursive: true, mode: 0o700 }); keepVaultKind(home);
  const apply = (objects: object[]) => kubectl(cluster, ["apply", "-f", "-"], JSON.stringify({ apiVersion: "v1", kind: "List", items: objects }));
  const file = (name: string) => readFileSync(path.join(infra, name), "utf8"), vault = vaultKind(home);
  const password = own(home, "database.key"), sandboxKey = own(home, "opensandbox.key"), pageKey = own(home, "web.key"), settingsFile = home.at("gateway", "litellm.yaml"), local = existsSync(settingsFile) ? readFileSync(settingsFile, "utf8") : null;
  apply(NAMESPACES.map((name) => ({ apiVersion: "v1", kind: "Namespace", metadata: { name } })));
  apply([secret("factory", "database", { password, url: `postgres://factory:${password}@postgres:5432/factory` })]);
  kubectl(cluster, ["apply", "-f", path.join(infra, "kubernetes/postgres.yaml")]);
  // The keys are in the vault, so it comes before everything that needs one.
  if (vault === "openbao") {
    const env = vaultEnv(home, `postgres://factory:${password}@postgres:5432/vault`), config = { "vault.hcl": file("openbao/vault.hcl"), "cluster.hcl": file("openbao/cluster.hcl") };
    apply([secret("factory", "vault", env), { apiVersion: "v1", kind: "ConfigMap", metadata: { name: "vault", namespace: "factory" }, data: config }]);
    kubectl(cluster, ["apply", "-f", "-"], file("kubernetes/openbao.yaml").replaceAll("VAULT_SETTINGS", createHash("sha256").update(JSON.stringify([env, config])).digest("hex").slice(0, 16)));
    say("Starting the vault."); wait(cluster, "factory", "statefulset/postgres"); wait(cluster, "factory", "deploy/openbao");
    const way = await clusterVault(home, cluster);
    try { await fillVault(home, way.vault, say); home.opened = await way.vault.all(); } finally { way.close(); }
  }
  const names = await checkKeys(home, d, say, root), have = home.secrets();
  const settings = { "litellm.yaml": readFileSync(settingsFile, "utf8"), "litellm.sql": file("litellm.sql") };
  // The file on this machine belongs to the setup in Docker.
  if (local) writeFileSync(settingsFile, local);
  const keys = Object.fromEntries([...(vault === "file" ? ["secrets.env", "github-app.json"] : []), "attempt.key", "opensandbox.key", "gateway.key", "gateway.json"].filter((f) => existsSync(home.at(f))).map((f) => [f, readFileSync(home.at(f), "utf8")]));

  say("Building the images. The first time takes a few minutes.");
  // FACTORY_KEEP_IMAGES is for a machine that has to build them in its own way, for example behind a company proxy.
  const build = !process.env.FACTORY_KEEP_IMAGES;
  if (build) for (const [name, h] of Object.entries(HARNESS)) docker(["build", "-q", "-t", h.image, path.join(infra, name)]);
  if (build) docker(["build", "-q", "-t", "factory/engine:build", "-f", path.join(infra, "engine/Dockerfile"), path.join(infra, "..")]);
  if (build) buildScanners(d, say);
  if (root) await buildImages(home, root, d, say);
  // Named after its content, so the cluster notices a new one.
  const engine = `factory/engine:${docker(["image", "inspect", "factory/engine:build", "-f", "{{.Id}}"], { quiet: true }).replace("sha256:", "").slice(0, 12)}`;
  docker(["tag", "factory/engine:build", engine]);
  // OrbStack and Docker Desktop share their images with their cluster. Another cluster needs a command that gets the name as $1.
  if (process.env.FACTORY_LOAD_IMAGE) for (const image of [engine, ...Object.values(HARNESS).map((h) => h.image), ...(needsScanners(d) ? [SCANNERS] : []), ...new Set(Object.values(d.products).flatMap((p) => Object.values(p.components).flatMap((c) => c.image || [])))]) execFileSync("sh", ["-c", process.env.FACTORY_LOAD_IMAGE, "sh", image], { stdio: "inherit" });

  kubectl(cluster, ["apply", "--server-side", "--force-conflicts", "-f", path.join(infra, "kubernetes/opensandbox.yaml")]);
  const secrets = [
    secret("factory", "gateway-settings", settings), secret("factory", "gateway-keys", { ...Object.fromEntries(names.map((n) => [n, have[n]!])), ...ownKeys(home) }),
    secret("factory", "engine-keys", keys), secret("factory", "web", { key: pageKey }), secret("opensandbox-system", "opensandbox-key", { key: sandboxKey }),
  ];
  // "apply" makes them but leaves entries of an earlier setup in place, such as keys that are now in the vault. "replace" removes those.
  apply(secrets); kubectl(cluster, ["replace", "-f", "-"], JSON.stringify({ apiVersion: "v1", kind: "List", items: secrets }));
  // A pod reads its key only when it starts, so a new key must start a new pod.
  kubectl(cluster, ["patch", "-n", "opensandbox-system", "deploy/opensandbox-server", "-p", JSON.stringify({ spec: { replicas: 1, template: { metadata: { annotations: { key: createHash("sha256").update(sandboxKey).digest("hex").slice(0, 16) } } } } })]);
  const values: Record<string, string> = {
    SETTINGS: createHash("sha256").update(JSON.stringify([settings, keys, vault === "file" ? names.map((n) => have[n]) : have])).digest("hex").slice(0, 16),
    NODE_ADDRESSES: nodeAddresses(JSON.parse(kubectl(cluster, ["get", "nodes", "-o", "json"]))),
    PAGE_DOMAIN: open ? `,${open.page}` : "", PAGE_URL: open ? `https://${open.page}` : "", ENGINE_IMAGE: engine, VAULT_KIND: vault, GITHUB_ADDRESS: d.github, USER_NAME: userInfo().username, PAGE_KEY: createHash("sha256").update(pageKey).digest("hex").slice(0, 16), SANDBOX_CPU: process.env.FACTORY_SANDBOX_CPU ?? "2", SANDBOX_MEMORY: process.env.FACTORY_SANDBOX_MEMORY ?? "4Gi",
  };
  kubectl(cluster, ["apply", "-f", "-"], ["factory.yaml", "gateway.yaml"].map((f) => readFileSync(path.join(infra, "kubernetes", f), "utf8")).join("\n---\n").replaceAll(/(?<![A-Z_])(SETTINGS|PAGE_DOMAIN|PAGE_URL|NODE_ADDRESSES|VAULT_KIND|USER_NAME|PAGE_KEY|ENGINE_IMAGE|GITHUB_ADDRESS|SANDBOX_CPU|SANDBOX_MEMORY)(?![A-Z_])/g, (w) => values[w]!));
  say("Waiting until everything runs.");
  for (const [ns, what] of [["factory", "statefulset/postgres"], ["factory", "deploy/gateway"], ["opensandbox-system", "deploy/opensandbox-controller-manager"], ["opensandbox-system", "deploy/opensandbox-server"], ["factory", "deploy/engine"], ["factory", "deploy/web"]] as const) wait(cluster, ns, what);
  if (open) {
    const Caddyfile = caddyfile(open, ranges);
    apply([{ apiVersion: "v1", kind: "ConfigMap", metadata: { name: "proxy", namespace: "factory" }, data: { Caddyfile } }]);
    const words: Record<string, string> = { PUBLIC_SETTINGS: createHash("sha256").update(Caddyfile).digest("hex").slice(0, 16), CLOUDFLARE_RANGES: JSON.stringify(ranges.map((cidr) => ({ ipBlock: { cidr } }))), NODE_ADDRESSES: values.NODE_ADDRESSES!, ENGINE_IMAGE: engine, ACCESS_TEAM: open.access.team, ACCESS_AUDIENCE: open.access.audience };
    kubectl(cluster, ["apply", "-f", "-"], file("kubernetes/public.yaml").replaceAll(/(?<![A-Z_])(PUBLIC_SETTINGS|CLOUDFLARE_RANGES|NODE_ADDRESSES|ENGINE_IMAGE|ACCESS_TEAM|ACCESS_AUDIENCE)(?![A-Z_])/g, (w) => words[w]!));
    if (open.vault) kubectl(cluster, ["apply", "-f", path.join(infra, "kubernetes/public-vault.yaml")]); else closeVault(cluster);
    for (const what of ["deploy/gate", "deploy/proxy"]) wait(cluster, "factory", what);
    say(`Public, behind the login: ${[open.page, open.gateway, open.vault].filter(Boolean).join(", ")} (Cloudflare Access, team ${open.access.team})`);
  } else closePublic(cluster);
  for (const p of Object.values(d.products)) for (const [id, c] of Object.entries(p.components)) if (/^[./]/.test(c.repository)) say(`Note: ${p.id}/${id} is a folder on this machine. The cluster can work only with repositories on GitHub.`);
  say(`The factory runs in "${cluster}". Add --cluster to the other commands to use it, for example: node src/cli.ts status --cluster`);
}
/** Takes the names off the internet. The certificates stay for the next time. */
function closePublic(cluster: string) { kubectl(cluster, ["delete", "-n", "factory", "deploy/proxy", "deploy/gate", "--ignore-not-found"]); closeVault(cluster); }
/** The proxy may reach the vault only while the vault has a name on the internet. */
function closeVault(cluster: string) { kubectl(cluster, ["delete", "-n", "factory", "networkpolicy/openbao-public", "networkpolicy/proxy-vault", "--ignore-not-found"]); }
/** Stops everything. The database and the evidence stay. */
export function clusterDown(cluster: string) {
  closePublic(cluster);
  for (const what of ["deploy/engine", "deploy/web", "deploy/gateway", "deploy/openbao", "statefulset/postgres"]) if (what !== "deploy/openbao" || kubectl(cluster, ["get", "-n", "factory", what, "--ignore-not-found", "-o", "name"])) kubectl(cluster, ["scale", "-n", "factory", what, "--replicas=0"]);
  kubectl(cluster, ["scale", "-n", "opensandbox-system", "deploy/opensandbox-server", "--replicas=0"]);
}

/** Opens a way to a service in the cluster until it is closed. */
async function forward(home: Home, cluster: string, service: string, inside: number, what: string): Promise<{ port: string; close: () => void }> {
  if (!existsSync(home.at("database.key"))) throw new FactoryError('The factory is not in a cluster yet. Use "factory cluster up"');
  const child = spawn("kubectl", ["--context", cluster, "port-forward", "-n", "factory", `svc/${service}`, `:${inside}`], { stdio: ["ignore", "pipe", "pipe"] });
  const port = await new Promise<string>((ok, no) => {
    let err = ""; child.stderr.on("data", (x) => (err += x)); child.on("error", no); child.on("exit", () => no(new FactoryError(`The cluster's ${what} does not answer: ${err.trim().slice(0, 300)}`)));
    child.stdout.on("data", (x) => { const m = String(x).match(/127\.0\.0\.1:(\d+)/); if (m) ok(m[1]!); });
  });
  return { port, close: () => child.kill() };
}
/** Opens a way to the cluster's database for as long as one command runs. */
export async function clusterDatabase(home: Home, cluster: string): Promise<{ url: string; close: () => void }> {
  const { port, close } = await forward(home, cluster, "postgres", 5432, "database");
  return { url: `postgres://factory:${readFileSync(home.at("database.key"), "utf8")}@127.0.0.1:${port}/factory`, close };
}
/** The same for its vault, as the person at this machine. */
export async function clusterVault(home: Home, cluster: string): Promise<{ vault: OpenBao; close: () => void }> {
  const { port, close } = await forward(home, cluster, "openbao", 8200, "vault");
  return { vault: new OpenBao(home, "admin", `http://127.0.0.1:${port}`), close };
}

/** The address of the page. OrbStack makes names in its own cluster work on the Mac, so for another cluster such a name would open the wrong page. */
export async function clusterPage(cluster: string, key: string): Promise<string> {
  const direct = "http://web.factory.svc.cluster.local";
  if (cluster === "orbstack") return `${direct}/?key=${key}`;
  return `http://localhost:4400/?key=${key}\nafter this, in another window: kubectl --context ${cluster} port-forward -n factory svc/web 4400:80`;
}
