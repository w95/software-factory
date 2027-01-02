// An engine with the real review and the real runner for the reviewer. The gateway and the sandboxes are those of lost-lab.ts, everything else is pretended.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { serve } from "../src/engine/engine.ts";
import { Store } from "../src/engine/store.ts";
import { FakeAgent, FakeWorld, fakeChecks } from "../src/fake/fake.ts";
import { Home } from "../src/runner/home.ts";
import { reviewCheck } from "../src/runner/review.ts";
import { Runner } from "../src/runner/runner.ts";
import { parts } from "./lost-lab.ts";

const [dir, url] = process.argv.slice(2) as [string, string], { world, script, crashes, faultMs } = JSON.parse(readFileSync(path.join(dir, "setup.json"), "utf8"));
const file = path.join(dir, "crashes.txt"), seen = new Set(existsSync(file) ? readFileSync(file, "utf8").split("\n") : []);
const crash = (point: string) => { if (!crashes || seen.has(point) || !new RegExp(crashes).test(point)) return; appendFileSync(file, `${point}\n`); process.kill(process.pid, "SIGKILL"); for (;;); };
const home = new Home(path.join(dir, "home")); home.prepare();
const store = new Store(url), p = { home, ...parts(world), crash }, fake = new FakeAgent(dir, script);
const agent = { work: async (i: Parameters<FakeAgent["work"]>[0]) => { const r = await fake.work(i); return i.stage === "build" ? { ...r, body: { ...r.body, base: "b", patch: script.patch } } : r; } };
const engine = await serve(url, { store, agent, effector: new FakeWorld(dir), checks: { ...fakeChecks, command: async () => ({ pass: true }), review: reviewCheck(p, new Runner(p)) }, sourceCheck: async () => true, today: () => "2027-01-01", crash, faultMs: faultMs ?? 60_000, pauseMs: () => 20 }, 20);
process.on("SIGTERM", async () => { await engine.stop(); await store.close(); process.exit(0); });
