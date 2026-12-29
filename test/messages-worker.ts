// The pretend engine together with the real sender of messages, started and killed by the tests.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { serve } from "../src/engine/engine.ts";
import { Store } from "../src/engine/store.ts";
import { FakeAgent, FakeWorld, fakeChecks } from "../src/fake/fake.ts";
import { messenger } from "../src/messages/messages.ts";
import { Slack } from "../src/messages/slack.ts";

const [dir, url] = process.argv.slice(2) as [string, string];
const { script, failing, crashes, slack } = JSON.parse(readFileSync(path.join(dir, "setup.json"), "utf8"));
const file = path.join(dir, "crashes.txt"), seen = new Set(existsSync(file) ? readFileSync(file, "utf8").split("\n") : []);
const crash = (point: string) => { if (!crashes || seen.has(point)) return; appendFileSync(file, `${point}\n`); process.kill(process.pid, "SIGKILL"); for (;;); };
const store = new Store(url);
const engine = await serve(url, { store, agent: new FakeAgent(dir, script), effector: new FakeWorld(dir, failing), checks: fakeChecks, sourceCheck: async () => true, today: () => "2026-12-28" }, 20);
const sender = messenger({ store, channel: new Slack("xoxb-pretend", "C0123456", slack), page: "https://factory.example.com", say: () => {}, pollMs: 20, retryMs: 50, crash });
process.on("SIGTERM", async () => { await sender.stop(); await engine.stop(); await store.close(); process.exit(0); });
