// Sandboxes that are only folders on this machine, so the real runner and the real checks can be tested within seconds. They fence nothing:
// what runs here are the small programs of these tests. The real ones have their own test, test:live.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ModelGateway } from "../src/runner/gateway.ts";
import type { Box, Sandboxes } from "../src/runner/sandbox.ts";

/** "bin" comes first in the path, so a pretend program can take the place of the coding agent there. */
export class LocalSandboxes implements Sandboxes {
  readonly dir: string; private bin: string; made = 0;
  constructor(dir = mkdtempSync(path.join(tmpdir(), "boxes-")), bin = "/nowhere") { this.dir = dir; this.bin = bin; mkdirSync(dir, { recursive: true }); }
  private at(label: string) { return path.join(this.dir, createHash("md5").update(label).digest("hex")); }
  async find(label: string): Promise<Box | null> { return existsSync(this.at(label)) ? this.box(label) : null; }
  async create(label: string): Promise<Box> { mkdirSync(path.join(this.at(label), "task"), { recursive: true }); mkdirSync(path.join(this.at(label), "work")); this.made++; return this.box(label); }
  async sweep() {}
  private box(label: string): Box {
    const at = this.at(label), here = (t: string) => t.replace(/(^|[^\w.])\/(task|work)\b/g, `$1${at}/$2`), there = (t: string) => t.replaceAll(`${at}/`, "/");
    // Nothing of the test program itself gets in, such as the variable that makes "node --test" a part of it.
    const env = (e: Record<string, string> = {}) => ({ PATH: `${this.bin}:${process.env.PATH}`, HOME: at, ...e });
    const read = async (p: string) => (existsSync(here(p)) ? readFileSync(here(p)) : null);
    return {
      id: label, read: async (p) => (await read(p))?.toString().replaceAll(`${at}/`, "/") ?? null, bytes: read, address: async () => { throw new Error("no address"); }, close: async () => rmSync(at, { recursive: true, force: true }),
      write: async (files) => { for (const [p, text] of Object.entries(files)) { mkdirSync(path.dirname(here(p)), { recursive: true }); writeFileSync(here(p), typeof text === "string" ? here(text) : text); } },
      start: async (command, e) => { spawn("bash", ["-c", here(command)], { cwd: at, env: env(e), stdio: "ignore", detached: true }).unref(); },
      run: (command, o = {}) => new Promise((ok) => {
        const c = spawn("bash", ["-c", here(command)], { cwd: at, env: env(o.env), stdio: ["ignore", "pipe", "pipe"], timeout: (o.seconds ?? 60) * 1000 }); let output = "";
        for (const s of [c.stdout, c.stderr]) s.on("data", (d) => (output += d)); c.on("close", (code) => ok({ code: code ?? 124, output: there(output) }));
      }),
    };
  }
}
/** A gateway that hands out keys and counts a fixed price. There is no model behind it. */
export const noGateway: ModelGateway = {
  way: () => ({ models: "http://127.0.0.1:1", tools: "http://127.0.0.1:1", ports: [] }) as any, open: async () => ({ key: "fk_pretend", tools: null }), tool: async () => { throw new Error("no tools"); }, message: async () => { throw new Error("no model"); },
  revoke: async () => {}, spent: async () => ({ usd: 0.01, calls: 1 }), trouble: async () => null, finalSpend: async () => 0.01, close: async () => {},
};
