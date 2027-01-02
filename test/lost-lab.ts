// A gateway and a service for sandboxes that only exist in memory. Each of them can be away, and a sandbox can get lost with the agent in it.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { Fault } from "../src/engine/types.ts";
import type { ModelGateway } from "../src/runner/gateway.ts";
import type { Repos } from "../src/runner/git.ts";
import type { Box, Sandboxes } from "../src/runner/sandbox.ts";

/** What an agent does from its start. */
export type Doing = (a: { label: string; /** Which sandbox of the same attempt it is, from 1. */ nr: number; /** Which attempt it is. */ attempt: number; pay: (usd: number) => void; /** It ends, as the script in the sandbox writes it down. Code 0 comes with a change. */ end: (exit: string) => void; /** What is in its sandbox. */ files: Map<string, string> }) => void;

export class Outside {
  away = { gateway: false, sandboxes: false };
  /** Those that are open now. */ readonly boxes = new Map<string, Map<string, string>>();
  readonly made: string[] = []; readonly spent = new Map<string, number>(); readonly revoked = new Set<string>();
  private doing: Doing; private server: http.Server | null = null;
  constructor(doing: Doing) { this.doing = doing; }
  attempts = () => [...new Set(this.made)];
  /** The machine goes down with what runs in it. */
  lose() { this.boxes.clear(); }
  private start(label: string) {
    const box = this.boxes.get(label)!; if (box.has("/task/started")) return; box.set("/task/started", "");
    this.doing({ label, files: box, nr: this.made.filter((l) => l === label).length, attempt: this.attempts().indexOf(label) + 1, pay: (usd) => this.spent.set(label, (this.spent.get(label) ?? 0) + usd), end: (exit) => { if (exit.startsWith("0")) box.set("/task/change.patch", "diff --git a/a b/a\n"); box.set("/task/exit", exit); } });
  }
  /** One question of the runner. Undefined: that sandbox is gone. */
  answer(what: string, label: string, x: any): unknown {
    const box = this.boxes.get(label);
    switch (what) {
      case "open": return { key: "k", tools: null };
      case "revoke": this.revoked.add(label); return null;
      case "spent": return { usd: this.spent.get(label) ?? 0, calls: this.spent.has(label) ? 1 : 0 };
      case "trouble": return null;
      case "finalSpend": return this.spent.get(label) ?? 0;
      case "find": return !!box;
      case "create": this.made.push(label); this.boxes.set(label, new Map()); return true;
      case "close": this.boxes.delete(label); return null;
      case "start": if (box) this.start(label); return box ? null : undefined;
      case "write": for (const [f, text] of Object.entries(x)) box?.set(f, String(text)); return box ? null : undefined;
      case "read": return box ? box.get(x) ?? null : undefined;
      case "run": return box ? { code: 0, output: "" } : undefined;
      default: throw new Error(what);
    }
  }
  /** The same for an engine in a process of its own. What is away does not even take the connection. */
  async open(): Promise<string> {
    this.server = http.createServer(async (q, r) => {
      let text = ""; for await (const c of q) text += c; const { what, label, x } = JSON.parse(text);
      if (this.away[partOf(what)]) return q.socket.destroy();
      const value = this.answer(what, label, x); r.end(JSON.stringify(value === undefined ? { gone: true } : { value }));
    });
    await new Promise<void>((done) => this.server!.listen(0, "127.0.0.1", done));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }
  close() { this.server?.closeAllConnections(); this.server?.close(); }
}
const partOf = (what: string) => (["open", "revoke", "spent", "trouble", "finalSpend"].includes(what) ? "gateway" : "sandboxes");
/** What the real runner needs, over there or in this process. */
export function parts(world: Outside | string): { gateway: ModelGateway; sandboxes: Sandboxes; repos: Repos; gatewayHost: () => Promise<string>; pollMs: number } {
  const ask = async (what: string, label: string, x?: unknown): Promise<any> => {
    if (typeof world === "string") { const r: any = await (await fetch(world, { method: "POST", body: JSON.stringify({ what, label, x }) })).json(); return r.gone ? undefined : r.value; }
    if (world.away[partOf(what)]) throw new TypeError("fetch failed");
    return world.answer(what, label, x);
  };
  const box = (label: string): Box => {
    const inside = async (what: string, x?: unknown) => { const v = await ask(what, label, x).catch((e) => { throw new Fault(`The sandbox stopped answering: ${e.message}`, true); }); if (v === undefined) throw new Fault("The sandbox stopped answering: it is gone", true); return v; };
    return { id: label, run: (command) => inside("run", command), start: () => inside("start"), write: (files) => inside("write", Object.fromEntries(Object.entries(files).map(([f, t]) => [f, typeof t === "string" ? t : ""]))), read: (f) => inside("read", f), bytes: async () => null, address: async () => "", close: async () => { await ask("close", label); } };
  };
  return {
    gateway: { way: () => ({ models: "http://h", tools: "http://h", ports: [1] }), tool: async () => "", message: async () => ({ id: "", text: "", whole: true }), close: async () => {}, open: (l) => ask("open", l), revoke: (l) => ask("revoke", l), spent: (l) => ask("spent", l), trouble: (l) => ask("trouble", l), finalSpend: (l) => ask("finalSpend", l) },
    sandboxes: { find: async (l) => ((await ask("find", l)) ? box(l) : null), create: async (l) => { await ask("create", l); return box(l); }, sweep: async () => {} },
    repos: { head: async () => "c0", files: async () => Buffer.from(""), touched: async () => ["a"] } as unknown as Repos, gatewayHost: async () => "h", pollMs: 5,
  };
}
