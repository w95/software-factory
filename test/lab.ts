import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { loadDefinition } from "../src/engine/definition.ts";
import { statusOf, type Status, type Waiting } from "../src/engine/status.ts";
import { Store } from "../src/engine/store.ts";
import type { Definition } from "../src/engine/types.ts";
import { readLines, type Script } from "../src/fake/fake.ts";

export const ADMIN = process.env.DATABASE_URL ?? "";
// On your machine these tests are skipped without a database. In CI that would be a green check that tested little.
if (process.env.CI && !ADMIN) throw new Error("set DATABASE_URL: CI must not skip the tests that need a database");
export const examples = path.resolve(import.meta.dirname, "../examples");
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export type Answer = { decision: string; note?: string; artifact?: string; by?: string };
let count = 0;

/** A lab is its own database, its own outside world and an engine that can be killed. */
export async function lab(setup: { script?: Script; failing?: string[]; crashes?: boolean | string; worker?: string; github?: string; /** The address of the pretend outside world, see lost-lab.ts. */ world?: string; keep?: boolean; /** How long something of the factory may be broken, with short pauses in between. */ faultMs?: number; phases?: object[] } = {}) {
  const name = `factory_test_${process.pid}_${++count}`, dir = mkdtempSync(path.join(tmpdir(), "factory-"));
  const admin = new pg.Client({ connectionString: ADMIN });
  await admin.connect(); await admin.query(`CREATE DATABASE ${name}`);
  const u = new URL(ADMIN); u.pathname = `/${name}`;
  const url = u.href, store = new Store(url);
  await store.migrate();
  writeFileSync(path.join(dir, "setup.json"), JSON.stringify({ script: {}, failing: [], crashes: false, ...setup }));
  let child: ChildProcess | null = null, starts = 0, closing = false, down = false, stderr = "", odd = "";
  const boot = () => {
    starts++;
    child = spawn(process.execPath, [path.join(import.meta.dirname, setup.worker ?? "worker.ts"), dir, url], { stdio: ["ignore", "ignore", "pipe"] });
    child.stderr!.on("data", (d) => (stderr += d));
    const me = child;
    child.on("exit", (code, signal) => { if (child === me) child = null; if (signal !== "SIGKILL" && !closing) odd = `engine exited with ${code}: ${stderr}`; else if (!closing && !down) boot(); });
  };
  return {
    dir, store, url,
    boot, kill: () => child?.kill("SIGKILL"), starts: () => starts, /** A killed engine stays away until "boot". */ stayDown: (on: boolean) => { down = on; }, runs: () => child !== null, errors: () => stderr,
    stop: async () => { closing = true; const c = child; if (c) { const gone = new Promise((r) => c.once("exit", r)); c.kill("SIGTERM"); await gone; } closing = false; },
    world: () => readLines(path.join(dir, "world.jsonl")), calls: () => readLines(path.join(dir, "agent.jsonl")),
    async start(pipeline: string, product: string, feature = "", change: (d: Definition) => void = () => {}, id = "run") {
      const { definition } = loadDefinition(examples); change(definition);
      await store.saveDefinition(id, definition); await store.createRun({ id, definition: id, pipeline, product, feature });
    },
    /** Answers whatever the run waits for until it ends. */
    async drive(answer: (w: Waiting) => Answer | null, { run = "run", until = (_: Status): boolean => false, ms = 60_000 } = {}): Promise<Status> {
      const answered = new Set<string>(), end = Date.now() + ms;
      for (;;) {
        const s = statusOf(await store.events(run));
        if (["finished", "stopped", "failed"].includes(s.state) || until(s)) return s;
        if (odd) throw new Error(odd);
        if (Date.now() > end) throw new Error(`stuck: ${JSON.stringify(s)}\n${stderr}`);
        for (const w of s.waiting) {
          if (answered.has(w.topic)) continue;
          const a = answer(w);
          if (!a) continue;
          answered.add(w.topic);
          await store.addDecision(run, w.topic, w.workflow, { id: `${name}-${run}-${w.topic}`, artifact: w.artifact, by: "enrike", note: "", ...a });
        }
        await sleep(20);
      }
    },
    async close() { closing = true; const c = child; if (c) { const gone = new Promise((r) => c.once("exit", r)); c.kill("SIGKILL"); await gone; } await store.close(); await admin.query(`DROP DATABASE ${name} WITH (FORCE)`); await admin.end(); },
  };
}
export const yes = () => ({ decision: "approve" });
/** "fix" on notes, with requirements and a design before it. */
export function withDesign(d: Definition) {
  const gate = (id: string, level: "block" | "overridable") => ({ id, check: id, run: null, level, wait_minutes: 1, watch: false });
  d.stages.define = { id: "define", role: "analyst", output: "requirements", per: "run", gates: [], approval: "always", effects: [], repairs: null };
  d.stages.design = { id: "design", role: "designer", output: "design", per: "run", gates: [gate("prototype", "block")], approval: "always", effects: [], repairs: null };
  d.products.notes!.components.app!.start = { command: "run", port: 3000, ready: "/", seconds: 5, values: { token: "t" }, about: "" };
  d.stages.build!.gates.push(gate("design-match", "overridable")); d.pipelines.fix = ["define", "design", ...d.pipelines.fix!];
}
