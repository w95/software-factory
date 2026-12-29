import { ConnectionConfig, Sandbox, SandboxManager } from "@alibaba-group/opensandbox";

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
  close(): Promise<void>;
}
export interface Access { host: string; ports: number[]; }
/** The only code that knows OpenSandbox. Another product needs another class with these two methods. */
export interface Sandboxes {
  find(label: string): Promise<Box | null>;
  create(label: string, o: { image: string; seconds: number; gateway: Access | null; hosts: string[] }): Promise<Box>;
}

const LIMIT = 20 * 1024 * 1024, LARGE = 400 * 1024 * 1024;
export class OpenSandbox implements Sandboxes {
  private connection: ConnectionConfig;
  private manager: SandboxManager;
  private size = { cpu: process.env.FACTORY_SANDBOX_CPU ?? "2", memory: process.env.FACTORY_SANDBOX_MEMORY ?? "4Gi" };
  constructor(address = process.env.OPENSANDBOX_URL ?? `127.0.0.1:${process.env.FACTORY_SANDBOX_PORT ?? 8090}`) {
    this.connection = new ConnectionConfig({ domain: address, useServerProxy: true, disableMetrics: true, ...(process.env.OPENSANDBOX_KEY ? { apiKey: process.env.OPENSANDBOX_KEY } : {}), /* The first start on a new node unpacks the image first. */ requestTimeoutSeconds: 240 });
    this.manager = SandboxManager.create({ connectionConfig: this.connection });
  }
  /** An engine that was killed while a sandbox was being made never saw it. Nobody uses it, and it would run until its time is over. */
  private async removeOthers(label: string, keep: string) {
    const { items } = await this.manager.listSandboxInfos({ metadata: { attempt: label }, page: 1, pageSize: 20 });
    for (const info of items) if (info.id !== keep) await this.manager.killSandbox(info.id).catch(() => {});
  }
  private box(s: Sandbox, label: string): Box {
    const get = async (path: string, limit: number): Promise<Buffer | null> => {
      const size = await box.run(`stat -c %s '${path}' 2>/dev/null || echo none`), n = size.output.trim();
      if (n === "none") return null;
      if (!(Number(n) <= limit)) throw new Error(`${path} is too large (${n} bytes)`);
      return Buffer.from(await s.files.readBytes(path));
    };
    const box: Box = {
      id: s.id,
      run: async (command, o = {}) => {
        const r = await s.commands.run(command, { envs: o.env, timeoutSeconds: o.seconds ?? 60 });
        return { code: r.exitCode ?? -1, output: [...r.logs.stdout, ...r.logs.stderr].map((l) => l.text).join("\n") };
      },
      start: async (command, env) => { await s.commands.run(command, { envs: env, background: true }); },
      write: async (files) => { await s.files.writeFiles(Object.entries(files).map(([path, data]) => ({ path, data, mode: 644 }))); },
      read: async (path) => (await get(path, LIMIT))?.toString("utf8") ?? null,
      bytes: (path) => get(path, LARGE),
      close: async () => { await s.kill().catch((e) => { if (!/not.?found|404/i.test(String(e.error?.code ?? e.message))) throw e; }); await s.close().catch(() => {}); await this.removeOthers(label, s.id).catch(() => {}); },
    };
    return box;
  }
  async find(label: string) {
    const { items } = await this.manager.listSandboxInfos({ metadata: { attempt: label }, page: 1, pageSize: 5 });
    for (const info of items) try { return this.box(await Sandbox.connect({ sandboxId: info.id, connectionConfig: this.connection, readyTimeoutSeconds: 20 }), label); } catch { await this.manager.killSandbox(info.id).catch(() => {}); }
    return null;
  }
  async create(label: string, o: { image: string; seconds: number; gateway: Access | null; hosts: string[] }) {
    const egress = [...(o.gateway ? [{ action: "allow" as const, target: o.gateway.host, ports: o.gateway.ports }] : []), ...o.hosts.map((target) => ({ action: "allow" as const, target }))];
    const made = Sandbox.create({
      connectionConfig: this.connection, image: o.image, timeoutSeconds: o.seconds, readyTimeoutSeconds: 120, metadata: { attempt: label },
      resource: this.size, ...(process.env.OPENSANDBOX_KEY ? { /* In a cluster: what is set aside. Most sandboxes wait for the model most of the time. */ resourceRequests: { cpu: "250m", memory: "1Gi" } } : {}), networkPolicy: { defaultAction: "deny", egress },
    });
    // It may have started although the answer never came. Nobody would look for it again.
    const s = await made.catch(async (e) => { await (await this.find(label).catch(() => null))?.close().catch(() => {}); throw e; });
    await this.removeOthers(label, s.id).catch(() => {});
    return this.box(s, label);
  }
}
