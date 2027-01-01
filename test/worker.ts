// One engine process, started and killed by the tests.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { serve } from "../src/engine/engine.ts";
import { Store } from "../src/engine/store.ts";
import { FakeAgent, FakeWorld, scripted } from "../src/fake/fake.ts";

const [dir, url] = process.argv.slice(2) as [string, string];
const { script, failing, crashes, faultMs } = JSON.parse(readFileSync(path.join(dir, "setup.json"), "utf8"));
const file = path.join(dir, "crashes.txt");
const seen = new Set(existsSync(file) ? readFileSync(file, "utf8").split("\n") : []);
/** Dies once at every point it reaches, or only at those that fit a pattern. SIGKILL gives the process no chance to tidy up. */
const crash = (point: string) => {
  if (!crashes || seen.has(point) || (typeof crashes === "string" && !new RegExp(crashes).test(point))) return;
  appendFileSync(file, `${point}\n`);
  process.kill(process.pid, "SIGKILL");
  for (;;); // never runs on, even if the signal takes a moment
};
const store = new Store(url);
const engine = await serve(url, { store, agent: new FakeAgent(dir, script), effector: new FakeWorld(dir, failing), checks: scripted(dir, script), ...(faultMs === undefined ? {} : { faultMs, pauseMs: () => 20 }), sourceCheck: async (_p, s) => !s.path.includes("gone"), today: () => "2026-12-28", crash }, 20);
process.on("SIGTERM", async () => { await engine.stop(); await store.close(); process.exit(0); });
