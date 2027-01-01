// The pretend engine together with the real watcher, started and killed by the tests. Messages go to a file.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { serve } from "../src/engine/engine.ts";
import { Store } from "../src/engine/store.ts";
import { FakeAgent, FakeWorld, readLines, scripted } from "../src/fake/fake.ts";
import { watcher } from "../src/faults/watcher.ts";
import { slackText } from "../src/messages/slack.ts";
import { TOKEN } from "./pretend-sentry.ts";

const [dir, url] = process.argv.slice(2) as [string, string];
const { script, crashes, token, healthMs, faultMs, engineCrashes } = JSON.parse(readFileSync(path.join(dir, "setup.json"), "utf8"));
const file = path.join(dir, "crashes.txt"), seen = new Set(existsSync(file) ? readFileSync(file, "utf8").split("\n") : []), posts = path.join(dir, "posts.jsonl");
const crash = (point: string, always = false) => { if (!(crashes || always) || seen.has(point)) return; appendFileSync(file, `${point}\n`); process.kill(process.pid, "SIGKILL"); for (;;); };
// Like the merge on GitHub, it says which commit holds the change.
class World extends FakeWorld { override async apply(key: string, effect: string, input: { component: string | null }) { const r = await super.apply(key, effect, input); return effect === "merge" ? { ...r, merged_as: "c0ffee1".padEnd(40, "0") } : r; } }
const store = new Store(url), world = new World(dir, []), look = world.lookup.bind(world);
world.lookup = async (key) => { const r = await look(key); return r && key.includes("merge") ? { ...r, merged_as: "c0ffee1".padEnd(40, "0") } : r; };
const engine = await serve(url, { store, agent: new FakeAgent(dir, script), effector: world, checks: scripted(dir, script ?? {}), ...(faultMs === undefined ? {} : { faultMs, pauseMs: () => 20 }), ...(engineCrashes ? { crash: (p: string) => { if (new RegExp(engineCrashes).test(p)) crash(p, true); } } : {}), sourceCheck: async () => true, today: () => "2026-12-28" }, 20);
const w = watcher({
  store, secrets: (): Record<string, string> => (token === null ? {} : { SENTRY_READ_TOKEN: token ?? TOKEN }), page: "https://factory.example.com", say: (l) => appendFileSync(path.join(dir, "said.txt"), `${l}\n`), pollMs: 20, sentryMs: 60, healthMs: healthMs ?? 30, retryMs: 50, crash: (p) => crash(p),
  channel: { lookup: async (key) => readLines(posts).find((p) => p.key === key)?.ref ?? null, send: async (key, m) => { appendFileSync(posts, `${JSON.stringify({ key, ref: key, text: slackText(m) })}\n`); return key; } },
});
process.on("SIGTERM", async () => { await w.stop(); await engine.stop(); await store.close(); process.exit(0); });
