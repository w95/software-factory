import { lookup } from "node:dns/promises";
import { ConnectionConfig, Sandbox, SandboxManager } from "@alibaba-group/opensandbox";
import { Fault } from "../engine/types.ts";
import { INSIDE, makePass } from "../exit.ts";

export interface Box {
  readonly id: string;
  /** Runs a command and waits for it. */
  run(command: string, o?: { env?: Record<string, string>; seconds?: number }): Promise<{ code: number; output: string }>;
  /** Starts a command that goes on even if the engine stops. */
  start(command: string, env: Record<string, string>): Promise<void>;
  write(files: Record<string, string | Buffer>): Promise<void>;
  /** The file, or null if it does not exist. */
  read(path: string): Promise<string | null>;
  /** The same for a file that is not text, such as an archive. It may be larger. */
  bytes(path: string): Promise<Buffer | null>;
  /** Where a program outside of the sandbox reaches this port, if the network lets it: "host:port", maybe with a path. */
  address(port: number): Promise<string>;
  close(): Promise<void>;
}
export interface Access { host: string; ports: number[]; }
/** The only code that knows OpenSandbox. Another product needs another class with these two methods. */
export interface Sandboxes {
  find(label: string): Promise<Box | null>;
  create(label: string, o: { image: string; seconds: number; gateway: Access | null; hosts: string[]; /** Marks a sandbox that the previews' proxy may reach. */ preview?: boolean; /** Only for fetching packages: the registry may be a name on the inside. */ inner?: boolean; /** Hosts that are reached only with the test key lent under this name. They are also in `hosts`. */ keys?: { id: string; hosts: string[] } }): Promise<Box>;
  /** Closes every sandbox of a preview whose label is not kept. Never touches any other. */
  sweep(keep: Set<string>): Promise<void>;
}

/**
 * Runs in a new gVisor sandbox before anything else does. The cluster closes the network a moment after a pod starts, so this waits until
 * the cluster's own address, which always answers, cannot be reached any more, while the way out can. A network that is not there yet is not a fence.
 */
export const fence = (inner: string, exit: string | null) => `case "$(uname -r)" in *gvisor*) ;; *) echo "it does not run in gVisor"; exit 3;; esac
command -v bash >/dev/null && command -v timeout >/dev/null || { echo "its image has no bash or timeout, so the fence could not be checked"; exit 4; }
to() { timeout 2 bash -c "</dev/tcp/$1" 2>/dev/null; }
for n in $(seq 40); do if ! to ${inner}${exit ? ` && to ${exit}` : ""}; then exit 0; fi; sleep 0.25; done
echo "its network is not closed, or the way out does not answer"; exit 5`;

/**
 * Runs a command of the product for so many seconds. Afterwards it ends with code 124, or with 137 if it did not want to end. A test that
 * hangs because of the change is the change's fault. Without this it would look like a sandbox that does not answer.
 */
export const within = (seconds: number, command: string) => `timeout -k 10 ${seconds} "$(command -v bash || command -v sh)" -c '${command.replaceAll("'", "'\\''")}'`;
/** What to say about such a command that failed. */
export const ended = (code: number, seconds: number) => (code === 124 ? `did not finish in ${Math.round(seconds / 60)} minutes` : code === 137 ? "was ended from outside (code 137): it used too much memory, or it did not finish in time" : `failed with code ${code}`);
/** For a file that may be unusable, such as one that is too large. A sandbox that is gone stays a fault of the factory: it says nothing about what an agent wrote. */
export const orNull = (e: unknown): null => { if (e instanceof Fault) throw e; return null; };
/** What the sandbox service could not do in a sandbox that was there. The work in it did not fail; it is gone. */
const lost = (e: unknown) => new Fault(`The sandbox stopped answering: ${(e as Error).message || "no reason was given"}`, true);

/** It is closed already, or something else closes it now: a sandbox that broke is also cleaned up by the service. Otherwise this would hide why it broke. */
export const isGone = (e: any) => /not.?found|404|deletion is already in progress/i.test(`${e?.error?.code ?? ""} ${e?.message ?? ""}`);
const number = (ip: string) => ip.split(".").reduce((n, x) => n * 256 + Number(x), 0), written = (n: number) => [24, 16, 8, 0].map((s) => Math.floor(n / 2 ** s) % 256).join(".");
/**
 * For OpenSandbox's own fence: rules against every address on the inside, so that an allowed name cannot lead there. There a "deny" always
 * wins, so the addresses that are allowed by number, such as the gateway's, are left out.
 */
export function noInside(keep: string[]): { action: "deny"; target: string }[] {
  const own = keep.flatMap((k) => { const m = k.match(/^(\d+\.\d+\.\d+\.\d+)(?:\/(\d+))?$/); return m ? [{ at: number(m[1]!), bits: Number(m[2] ?? 32) }] : []; });
  const rules = (at: number, bits: number): string[] => {
    const start = (n: number, b: number) => Math.floor(n / 2 ** (32 - b));
    if (own.some((o) => o.bits <= bits && start(o.at, o.bits) === start(at, o.bits))) return [];
    if (!own.some((o) => start(o.at, bits) === start(at, bits))) return [`${written(at)}/${bits}`];
    return [...rules(at, bits + 1), ...rules(at + 2 ** (31 - bits), bits + 1)];
  };
  return [...INSIDE.flatMap(([net, bits]) => rules(number(net), bits)), "::1/128", "fc00::/7", "fe80::/10"].map((target) => ({ action: "deny", target }));
}

const LIMIT = 20 * 1024 * 1024, LARGE = 400 * 1024 * 1024;
export class OpenSandbox implements Sandboxes {
  private connection: ConnectionConfig;
  private manager: SandboxManager;
  private size = { cpu: process.env.FACTORY_SANDBOX_CPU ?? "2", memory: process.env.FACTORY_SANDBOX_MEMORY ?? "4Gi" };
  /** Two factories on one Docker, such as a test next to yours, see each other's sandboxes. Only a named one marks its own, so what already runs in a cluster is still found. */
  private stack: Record<string, string> = process.env.FACTORY_STACK ? { stack: process.env.FACTORY_STACK } : {};
  private gvisor = process.env.FACTORY_ISOLATION === "gvisor";
  constructor(address = process.env.OPENSANDBOX_URL ?? `127.0.0.1:${process.env.FACTORY_SANDBOX_PORT ?? 8090}`) {
    this.connection = new ConnectionConfig({ domain: address, useServerProxy: true, disableMetrics: true, ...(process.env.OPENSANDBOX_KEY ? { apiKey: process.env.OPENSANDBOX_KEY } : {}), /* The first start on a new node unpacks the image first. */ requestTimeoutSeconds: 240 });
    this.manager = SandboxManager.create({ connectionConfig: this.connection });
  }
  /** An engine that was killed while a sandbox was being made never saw it. Nobody uses it, and it would run until its time is over. */
  private async removeOthers(label: string, keep: string) {
    const { items } = await this.manager.listSandboxInfos({ metadata: { attempt: label, ...this.stack }, page: 1, pageSize: 20 });
    for (const info of items) if (info.id !== keep) await this.manager.killSandbox(info.id).catch(() => {});
  }
  private box(s: Sandbox, label: string): Box {
    const get = async (path: string, limit: number): Promise<Buffer | null> => {
      const size = await box.run(`stat -c %s '${path}' 2>/dev/null || echo none`), n = size.output.trim();
      if (n === "none") return null;
      if (!(Number(n) <= limit)) throw new Error(`${path} is too large (${n} bytes)`);
      return Buffer.from(await s.files.readBytes(path).catch((e) => { throw lost(e); }));
    };
    const box: Box = {
      id: s.id,
      run: async (command, o = {}) => {
        const r = await s.commands.run(command, { envs: o.env, timeoutSeconds: o.seconds ?? 60 }).catch((e) => { throw lost(e); });
        // The answer broke off: nobody said how the command ended.
        if (r.exitCode == null && !r.error) throw lost(new Error("a command never ended"));
        return { code: r.exitCode ?? -1, output: [...r.logs.stdout, ...r.logs.stderr].map((l) => l.text).join("\n") };
      },
      start: async (command, env) => { await s.commands.run(command, { envs: env, background: true }).catch((e) => { throw lost(e); }); },
      write: async (files) => { await s.files.writeFiles(Object.entries(files).map(([path, data]) => ({ path, data, mode: 644 }))).catch((e) => { throw lost(e); }); },
      read: async (path) => (await get(path, LIMIT))?.toString("utf8") ?? null,
      bytes: (path) => get(path, LARGE),
      address: async (port) => {
        // Asked for directly: the SDK would give the way through OpenSandbox's server, which needs its key.
        const r = await fetch(`${this.connection.getBaseUrl()}/sandboxes/${s.id}/endpoints/${port}`, { headers: process.env.OPENSANDBOX_KEY ? { "OPEN-SANDBOX-API-KEY": process.env.OPENSANDBOX_KEY } : {}, signal: AbortSignal.timeout(20_000) });
        if (!r.ok) throw new Error(`the sandbox service does not say where port ${port} is (${r.status})`);
        // In Docker this name is only known inside of containers.
        return String((await r.json() as { endpoint: string }).endpoint).replace(/^host\.docker\.internal(?=:)/, "127.0.0.1");
      },
      close: async () => { await s.kill().catch((e) => { if (!isGone(e)) throw e; }); await s.close().catch(() => {}); await this.removeOthers(label, s.id).catch(() => {}); },
    };
    return box;
  }
  /** Throws unless the sandbox is what it should be. A sandbox that is found again may be working, so a way out that is away for a moment does not count against it. */
  private async fenced(s: Sandbox, fresh: boolean) {
    if (!this.gvisor) return;
    const inner = process.env.KUBERNETES_SERVICE_HOST, exit = fresh ? `${await address("FACTORY_EXIT_HOST")}/3128` : null;
    if (!inner) throw new Error("the cluster's address is not known, so the fence around the sandbox could not be checked");
    const r = await s.commands.run(fence(`${inner}/${process.env.KUBERNETES_SERVICE_PORT ?? 443}`, exit), { timeoutSeconds: 200 });
    if (r.exitCode !== 0) throw new Error(`The sandbox was not used: ${[...r.logs.stdout, ...r.logs.stderr].map((l) => l.text).join(" ").trim() || "the fence could not be checked"}`);
  }
  async find(label: string) {
    const { items } = await this.manager.listSandboxInfos({ metadata: { attempt: label, ...this.stack }, page: 1, pageSize: 5 });
    for (const info of items) try { const s = await Sandbox.connect({ sandboxId: info.id, connectionConfig: this.connection, readyTimeoutSeconds: 20 }); await this.fenced(s, false); return this.box(s, label); } catch { await this.manager.killSandbox(info.id).catch(() => {}); }
    return null;
  }
  async sweep(keep: Set<string>) {
    for (let page = 1, more = true; more; page++) {
      const { items } = await this.manager.listSandboxInfos({ metadata: { preview: "yes", ...this.stack }, page, pageSize: 100 });
      for (const info of items) if (info.metadata?.stack === this.stack.stack && !keep.has(info.metadata?.attempt ?? "")) await this.manager.killSandbox(info.id).catch((e) => { if (!isGone(e)) throw e; });
      more = items.length === 100;
    }
  }
  async create(label: string, o: { image: string; seconds: number; gateway: Access | null; hosts: string[]; preview?: boolean; inner?: boolean; keys?: { id: string; hosts: string[] } }) {
    if (o.keys && !this.gvisor) throw new Error("a test key needs the way out of a gVisor sandbox");
    const egress = [...(o.gateway ? [{ action: "allow" as const, target: o.gateway.host, ports: o.gateway.ports }] : []), ...o.hosts.map((target) => ({ action: "allow" as const, target })), ...(o.hosts.length && !o.inner ? noInside([...(o.gateway ? [o.gateway.host] : []), ...o.hosts]) : [])];
    // OpenSandbox refuses its own fence together with gVisor. There the cluster closes the network, and the hosts are reached through src/exit.ts.
    const network = this.gvisor ? (o.hosts.length ? { env: await wayOut(o) } : {}) : { networkPolicy: { defaultAction: "deny" as const, egress } };
    const made = Sandbox.create({
      connectionConfig: this.connection, image: o.image, timeoutSeconds: o.seconds, readyTimeoutSeconds: 120, /* In a cluster these become labels of the pod, and network policies choose by them. */ metadata: { attempt: label, ...this.stack, ...(o.preview ? { preview: "yes" } : {}) },
      resource: this.size, ...(process.env.OPENSANDBOX_KEY ? { /* In a cluster: what is set aside. Most sandboxes wait for the model most of the time. */ resourceRequests: { cpu: "250m", memory: "1Gi" } } : {}), ...network,
    });
    // It may have started although the answer never came. Nobody would look for it again.
    const s = await made.catch(async (e) => { await (await this.find(label).catch(() => null))?.close().catch(() => {}); throw e; });
    await this.removeOthers(label, s.id).catch(() => {});
    try { await this.fenced(s, true); } catch (e) { await this.box(s, label).close().catch(() => {}); throw e; }
    return this.box(s, label);
  }
}
const address = async (name: string) => { const host = process.env[name]; if (!host) throw new Error(`${name} is not set`); return (await lookup(host, 4)).address; };
/** Most programs find a proxy through these settings. The pass is good for these hosts only and ends with the sandbox. */
async function wayOut(o: { seconds: number; gateway: Access | null; hosts: string[]; keys?: { id: string; hosts: string[] } }): Promise<Record<string, string>> {
  const key = process.env.FACTORY_EXIT_KEY; if (!key) throw new Error("FACTORY_EXIT_KEY is not set");
  const way = `http://sandbox:${makePass(key, { hosts: o.hosts, until: Date.now() + (o.seconds + 300) * 1000, ...(o.keys ? { loan: o.keys } : {}) })}@${await address("FACTORY_EXIT_HOST")}:3128`, not = ["localhost", "127.0.0.1", "::1", ...(o.keys ? ["0.0.0.0"] : []), ...(o.gateway ? [o.gateway.host] : [])].join(",");
  return { HTTPS_PROXY: way, https_proxy: way, NO_PROXY: not, no_proxy: not, NODE_USE_ENV_PROXY: "1", /* Ruby looks only here, also for HTTPS. The way out answers nothing but HTTPS. */ ...(o.keys ? { http_proxy: way } : {}) };
}
