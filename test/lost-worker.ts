// An engine whose builders go through the real runner, with the gateway and the sandboxes of lost-lab.ts. The other agents and the checks are the pretend ones.
import { readFileSync } from "node:fs";
import path from "node:path";
import { serve } from "../src/engine/engine.ts";
import { Store } from "../src/engine/store.ts";
import type { Agent } from "../src/engine/types.ts";
import { FakeAgent, FakeWorld, fakeChecks } from "../src/fake/fake.ts";
import { Home } from "../src/runner/home.ts";
import { Runner } from "../src/runner/runner.ts";
import { parts } from "./lost-lab.ts";

const [dir, url] = process.argv.slice(2) as [string, string], { world, script, faultMs } = JSON.parse(readFileSync(path.join(dir, "setup.json"), "utf8"));
const home = new Home(path.join(dir, "home")); home.prepare();
const store = new Store(url), fake = new FakeAgent(dir, script), real = new Runner({ home, ...parts(world) });
const agent: Agent = { work: (i) => (i.stage === "build" ? real : fake).work(i), end: async (i, why) => (i.stage === "build" ? real.end(i, why) : null) };
const engine = await serve(url, { store, agent, effector: new FakeWorld(dir), checks: { ...fakeChecks, command: async () => ({ pass: true }) }, sourceCheck: async () => true, today: () => "2026-12-28", faultMs: faultMs ?? 60_000, pauseMs: () => 20 }, 20);
process.on("SIGTERM", async () => { await engine.stop(); await store.close(); process.exit(0); });
