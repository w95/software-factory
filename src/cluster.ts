import { execFileSync, spawn } from "node:child_process";
import { createHash, createPrivateKey, randomBytes, X509Certificate } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isIPv4 } from "node:net";
import { userInfo } from "node:os";
import path from "node:path";
import type { Definition } from "./engine/types.ts";
import { PROTOTYPE_PORT } from "./previews/rule.ts";
import { buildImages, buildScanners, checkKeys, docker, infra, needsScanners } from "./local.ts";
import { caddyfile, fetchRanges, publicNames } from "./public.ts";
import { FactoryError } from "./quality/util.mjs";
import { ownKeys } from "./runner/litellm.ts";
import { HARNESS } from "./runner/harness.ts";
import type { Home } from "./runner/home.ts";
import { SCANNERS } from "./runner/scan.ts";
import { sitesOf, type Site } from "./sites/rule.ts";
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

/** gVisor gives every sandbox a kernel of its own. "container" is for a cluster that cannot have it, and has to be chosen. */
export function isolation(env: Record<string, string | undefined> = process.env): "gvisor" | "container" {
  const kind = env.FACTORY_ISOLATION || "gvisor";
  if (kind !== "gvisor" && kind !== "container") throw new FactoryError(`FACTORY_ISOLATION is "gvisor" or "container", not "${kind}"`);
  return kind;
}
/** OpenSandbox's settings. In gVisor mode it puts every sandbox there, and does not start if the cluster has no class of that name. */
export function sandboxService(text: string, kind: "gvisor" | "container"): string {
  if (kind === "container") return text;
  const made = text.replace(/^( *)\[ingress\]$/m, (line, by) => `${by}[secure_runtime]\n${by}type = "gvisor"\n${by}k8s_runtime_class = "gvisor"\n${line}`);
  // Names cannot be looked up there. Without this, a program would wait for an answer that never comes, instead of failing at once.
  const all = made.replace("restartPolicy: Never\\n", (found) => `${found}      dnsPolicy: None\\n      dnsConfig: { nameservers: [127.0.0.1] }\\n`);
  if (made === text || all === made) throw new FactoryError("opensandbox.yaml has no place for the gVisor settings");
  return all;
}
/** Starts one small pod in gVisor and asks it for its kernel. The name of a class alone proves nothing. */
async function proveGvisor(cluster: string) {
  const pod = `gvisor-check-${randomBytes(3).toString("hex")}`, look = (path: string) => kubectl(cluster, ["get", "pod", "-n", "factory-sandboxes", pod, "-o", `jsonpath=${path}`]).trim();
  kubectl(cluster, ["apply", "-f", "-"], JSON.stringify({ apiVersion: "node.k8s.io/v1", kind: "RuntimeClass", metadata: { name: "gvisor" }, handler: "runsc" }));
  kubectl(cluster, ["apply", "-f", "-"], JSON.stringify({ apiVersion: "v1", kind: "Pod", metadata: { name: pod, namespace: "factory-sandboxes" }, spec: { runtimeClassName: "gvisor", restartPolicy: "Never", automountServiceAccountToken: false, containers: [{ name: "check", image: "postgres:16-alpine", command: ["uname", "-r"] }] } }));
  try {
    let state = ""; for (let n = 0; n < 60 && !["Succeeded", "Failed"].includes(state); n++) { await new Promise((r) => setTimeout(r, 2000)); state = look("{.status.phase}"); }
    const kernel = state === "Succeeded" ? kubectl(cluster, ["logs", "-n", "factory-sandboxes", pod]).trim() : "";
    if (kernel.includes("gvisor")) return;
    const why = kubectl(cluster, ["get", "events", "-n", "factory-sandboxes", "--field-selector", `involvedObject.name=${pod},type=Warning`, "-o", "jsonpath={.items[-1:].message}"]).trim().slice(0, 400);
    throw new FactoryError(`gVisor does not work in "${cluster}"${kernel ? `: the sandbox got the kernel ${kernel}` : why ? `: ${why}` : ""}. On a k3s server, install it with infra/server/gvisor.sh. For a cluster that cannot have it, set FACTORY_ISOLATION=container; sandboxes then share the machine's kernel`);
  } finally { kubectl(cluster, ["delete", "pod", "-n", "factory-sandboxes", pod, "--wait=false", "--ignore-not-found"]); }
}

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

/** The certificate for all previews, from two files next to your keys. Null when there are no previews. One that would not work stops everything before anything changes. */
export function previewCertificate(home: Home, domain: string | null, now = Date.now()): { "tls.crt": string; "tls.key": string } | null {
  if (!domain) return null;
  const files = ["preview.crt", "preview-certificate.key"].map((f) => home.at(f)) as [string, string], no = (why: string) => new FactoryError(`FACTORY_PREVIEW_DOMAIN needs a certificate for *.${domain} in ${files[0]} and its key in ${files[1]}, for example an origin certificate from Cloudflare: ${why}`);
  if (!files.every((f) => existsSync(f))) throw no("a file is missing");
  const [crt, key] = files.map((f) => readFileSync(f, "utf8")) as [string, string]; let c, fits;
  try { c = new X509Certificate(crt); fits = c.checkPrivateKey(createPrivateKey(key)); } catch { throw no("a file cannot be read"); }
  if (!fits) throw no("the key belongs to another certificate"); if (!c.checkHost(`x.${domain}`)) throw no("this one is for other names"); if (!(Date.parse(c.validTo) > now && Date.parse(c.validFrom) <= now)) throw no("this one is not valid now");
  return { "tls.crt": crt, "tls.key": key };
}
/** The ports on which products and prototypes answer in their previews. */
export const previewPorts = (d: Definition) => [...new Set([...Object.values(d.products).flatMap((p) => Object.values(p.components).flatMap((c) => (c.preview && c.start ? [c.start.port] : []))), ...(Object.values(d.stages).some((s) => s.output === "design") ? [PROTOTYPE_PORT] : [])])];

/** The pod in front of live products, with exactly their names, and a way out to exactly their ports. */
export function sitesFile(text: string, sites: Site[], engine: string, url: string): string {
  const names = { to: [{ namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": "kube-system" } } }], ports: [{ port: 53, protocol: "UDP" }, { port: 53, protocol: "TCP" }] };
  const words: Record<string, string> = { ENGINE_IMAGE: engine, PREVIEW_URL: url, SITES_LIST: JSON.stringify(sites.map(({ name, address }) => ({ name, address }))), SITES_EGRESS: JSON.stringify([names, ...sites.map((s) => ({ to: [{ namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": s.namespace } } }], ports: [{ port: s.port }] }))]) };
  return text.replaceAll(/(?<![A-Z_])(ENGINE_IMAGE|PREVIEW_URL|SITES_LIST|SITES_EGRESS)(?![A-Z_])/g, (w) => words[w]!);
}

/** Puts the factory into a cluster. Safe to run again, for example after changing a key. */
export async function clusterUp(home: Home, d: Definition, cluster: string, say: (line: string) => void, root?: string) {
  // Read first, so that a wrong name stops everything before anything changes.
  const kind = isolation(), open = publicNames(), certificate = previewCertificate(home, open?.preview ?? null), ports = previewPorts(d), ranges = open ? await fetchRanges() : [];
  if (open?.preview && !ports.length) throw new FactoryError(`FACTORY_PREVIEW_DOMAIN is set, but no product has a "preview" part`);
  if (open?.vault && vaultKind(home) !== "openbao") throw new FactoryError("FACTORY_VAULT_DOMAIN needs the vault, but this factory reads its keys from a file");
  kubectl(cluster, ["get", "--raw", "/readyz"]);
  say(`Cluster: ${cluster}`);
  // checkKeys also makes the factory's own keys, so it comes before the passwords.
  home.prepare();
  mkdirSync(home.dir, { recursive: true, mode: 0o700 }); keepVaultKind(home);
  const apply = (objects: object[]) => kubectl(cluster, ["apply", "-f", "-"], JSON.stringify({ apiVersion: "v1", kind: "List", items: objects }));
  const file = (name: string) => readFileSync(path.join(infra, name), "utf8"), vault = vaultKind(home);
  const password = own(home, "database.key"), sandboxKey = own(home, "opensandbox.key"), pageKey = own(home, "web.key"), exitKey = own(home, "exit.key"), previewKey = own(home, "preview.key"), settingsFile = home.at("gateway", "litellm.yaml"), local = existsSync(settingsFile) ? readFileSync(settingsFile, "utf8") : null;
  apply(NAMESPACES.map((name) => ({ apiVersion: "v1", kind: "Namespace", metadata: { name } })));
  if (kind === "gvisor") { say("Checking that gVisor works."); await proveGvisor(cluster); } else say("Note: sandboxes are ordinary containers here and share the machine's kernel.");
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
  const settings = { "litellm.yaml": readFileSync(settingsFile, "utf8"), "litellm.sql": file("litellm.sql"), "charged.py": file("charged.py"), "reading.py": file("reading.py") };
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

  kubectl(cluster, ["apply", "--server-side", "--force-conflicts", "-f", "-"], sandboxService(file("kubernetes/opensandbox.yaml"), kind));
  const secrets = [
    secret("factory", "gateway-settings", settings), secret("factory", "gateway-keys", { ...Object.fromEntries(names.map((n) => [n, have[n]!])), ...ownKeys(home) }),
    secret("factory", "engine-keys", keys), secret("factory", "web", { key: pageKey }), secret("factory", "exit", { key: exitKey }), secret("factory", "previews", { key: previewKey }), secret("opensandbox-system", "opensandbox-key", { key: sandboxKey }),
  ];
  // "apply" makes them but leaves entries of an earlier setup in place, such as keys that are now in the vault. "replace" removes those.
  apply(secrets); kubectl(cluster, ["replace", "-f", "-"], JSON.stringify({ apiVersion: "v1", kind: "List", items: secrets }));
  // A pod reads its key and settings only when it starts, so new ones must start a new pod.
  kubectl(cluster, ["patch", "-n", "opensandbox-system", "deploy/opensandbox-server", "-p", JSON.stringify({ spec: { replicas: 1, template: { metadata: { annotations: { key: createHash("sha256").update(`${sandboxKey} ${kind}`).digest("hex").slice(0, 16) } } } } })]);
  const values: Record<string, string> = {
    SETTINGS: createHash("sha256").update(JSON.stringify([settings, keys, previewKey, vault === "file" ? names.map((n) => have[n]) : have])).digest("hex").slice(0, 16),
    NODE_ADDRESSES: nodeAddresses(JSON.parse(kubectl(cluster, ["get", "nodes", "-o", "json"]))),
    PAGE_DOMAIN: open ? `,${open.page}` : "", PAGE_URL: open ? `https://${open.page}` : "", ACCESS_TEAM: open?.access.team ?? "", ACCESS_AUDIENCE: open?.access.audience ?? "", PREVIEW_URL: open?.preview ? `https://*.${open.preview}` : "", ENGINE_IMAGE: engine, VAULT_KIND: vault, ISOLATION_KIND: kind, EXIT_KEY: createHash("sha256").update(exitKey).digest("hex").slice(0, 16), GITHUB_ADDRESS: d.github, USER_NAME: process.env.FACTORY_USER ?? userInfo().username, PAGE_KEY: createHash("sha256").update(pageKey).digest("hex").slice(0, 16), SANDBOX_CPU: process.env.FACTORY_SANDBOX_CPU ?? "2", SANDBOX_MEMORY: process.env.FACTORY_SANDBOX_MEMORY ?? "4Gi",
  };
  kubectl(cluster, ["apply", "-f", "-"], ["factory.yaml", `fence-${kind}.yaml`, "gateway.yaml"].map((f) => readFileSync(path.join(infra, "kubernetes", f), "utf8")).join("\n---\n").replaceAll(/(?<![A-Z_])(SETTINGS|PAGE_DOMAIN|PAGE_URL|ACCESS_TEAM|ACCESS_AUDIENCE|PREVIEW_URL|NODE_ADDRESSES|VAULT_KIND|ISOLATION_KIND|EXIT_KEY|USER_NAME|PAGE_KEY|ENGINE_IMAGE|GITHUB_ADDRESS|SANDBOX_CPU|SANDBOX_MEMORY)(?![A-Z_])/g, (w) => values[w]!));
  if (kind === "container") kubectl(cluster, ["delete", "-n", "factory", "deploy/exit", "service/exit", "networkpolicy/exit", "--ignore-not-found"]);
  say("Waiting until everything runs.");
  for (const [ns, what] of [["factory", "statefulset/postgres"], ["factory", "deploy/gateway"], ["opensandbox-system", "deploy/opensandbox-controller-manager"], ["opensandbox-system", "deploy/opensandbox-server"], ...(kind === "gvisor" ? [["factory", "deploy/exit"]] as const : []), ["factory", "deploy/engine"], ["factory", "deploy/web"]] as const) wait(cluster, ns, what);
  if (open) {
    const sites = certificate ? sitesOf(d) : [], Caddyfile = caddyfile(open, ranges, sites.map((s) => s.name)), hash = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex").slice(0, 16);
    if (certificate) {
      apply([secret("factory", "preview-certificate", certificate)]);
      const words: Record<string, string> = { ENGINE_IMAGE: engine, PREVIEW_URL: values.PREVIEW_URL!, PREVIEW_KEY: hash(previewKey), PREVIEW_PORTS: JSON.stringify(ports.map((port) => ({ port }))) };
      kubectl(cluster, ["apply", "-f", "-"], file("kubernetes/public-preview.yaml").replaceAll(/(?<![A-Z_])(ENGINE_IMAGE|PREVIEW_URL|PREVIEW_KEY|PREVIEW_PORTS)(?![A-Z_])/g, (w) => words[w]!));
    } else closePreviews(cluster);
    if (sites.length) kubectl(cluster, ["apply", "-f", "-"], sitesFile(file("kubernetes/public-sites.yaml"), sites, engine, values.PREVIEW_URL!)); else closeSites(cluster);
    apply([{ apiVersion: "v1", kind: "ConfigMap", metadata: { name: "proxy", namespace: "factory" }, data: { Caddyfile } }]);
    const words: Record<string, string> = { PUBLIC_SETTINGS: hash([Caddyfile, certificate]), CLOUDFLARE_RANGES: JSON.stringify(ranges.map((cidr) => ({ ipBlock: { cidr } }))), NODE_ADDRESSES: values.NODE_ADDRESSES!, ENGINE_IMAGE: engine, ACCESS_TEAM: open.access.team, ACCESS_AUDIENCE: open.access.audience, PREVIEW_AUDIENCE: open.access.previews ?? "" };
    kubectl(cluster, ["apply", "-f", "-"], file("kubernetes/public.yaml").replaceAll(/(?<![A-Z_])(PUBLIC_SETTINGS|CLOUDFLARE_RANGES|NODE_ADDRESSES|ENGINE_IMAGE|ACCESS_TEAM|ACCESS_AUDIENCE|PREVIEW_AUDIENCE)(?![A-Z_])/g, (w) => words[w]!));
    if (open.vault) kubectl(cluster, ["apply", "-f", path.join(infra, "kubernetes/public-vault.yaml")]); else closeVault(cluster);
    for (const what of ["deploy/gate", ...(open.preview ? ["deploy/previews"] : []), ...(sites.length ? ["deploy/sites"] : []), "deploy/proxy"]) wait(cluster, "factory", what);
    say(`Public, behind the login: ${[open.page, open.gateway, open.vault, open.preview && `*.${open.preview}`].filter(Boolean).join(", ")} (Cloudflare Access, team ${open.access.team})`);
  } else closePublic(cluster);
  for (const p of Object.values(d.products)) for (const [id, c] of Object.entries(p.components)) if (/^[./]/.test(c.repository)) say(`Note: ${p.id}/${id} is a folder on this machine. The cluster can work only with repositories on GitHub.`);
  say(`The factory runs in "${cluster}". Add --cluster to the other commands to use it, for example: node src/cli.ts status --cluster`);
}
/** Takes the names off the internet. The certificates stay for the next time. */
function closePublic(cluster: string) { kubectl(cluster, ["delete", "-n", "factory", "deploy/proxy", "deploy/gate", "--ignore-not-found"]); closeVault(cluster); closePreviews(cluster); closeSites(cluster); }
/** Without the way to them, previews end by themselves after a day. The certificate is still in your folder. */
function closePreviews(cluster: string) {
  kubectl(cluster, ["delete", "-n", "factory", "deploy/previews", "service/previews", "networkpolicy/previews", "networkpolicy/proxy-previews", "secret/preview-certificate", "--ignore-not-found"]);
  kubectl(cluster, ["delete", "-n", "factory-sandboxes", "networkpolicy/previews", "--ignore-not-found"]);
}
/** The live products go on. They only have no name on the internet any more. */
function closeSites(cluster: string) { kubectl(cluster, ["delete", "-n", "factory", "deploy/sites", "service/sites", "networkpolicy/sites", "networkpolicy/proxy-sites", "--ignore-not-found"]); }
/** The proxy may reach the vault only while the vault has a name on the internet. */
function closeVault(cluster: string) { kubectl(cluster, ["delete", "-n", "factory", "networkpolicy/openbao-public", "networkpolicy/proxy-vault", "--ignore-not-found"]); }
/** Stops everything. The database and the evidence stay. */
export function clusterDown(cluster: string) {
  closePublic(cluster);
  for (const what of ["deploy/engine", "deploy/web", "deploy/exit", "deploy/gateway", "deploy/openbao", "statefulset/postgres"]) if (!["deploy/openbao", "deploy/exit"].includes(what) || kubectl(cluster, ["get", "-n", "factory", what, "--ignore-not-found", "-o", "name"])) kubectl(cluster, ["scale", "-n", "factory", what, "--replicas=0"]);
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
export async function clusterPage(cluster: string, key: string, name = publicNames()?.page): Promise<string> {
  // Behind Cloudflare's login the page has no key, and no other way in.
  if (name) return `https://${name}`;
  const direct = "http://web.factory.svc.cluster.local";
  if (cluster === "orbstack") return `${direct}/?key=${key}`;
  return `http://localhost:4400/?key=${key}\nafter this, in another window: kubectl --context ${cluster} port-forward -n factory svc/web 4400:80`;
}
