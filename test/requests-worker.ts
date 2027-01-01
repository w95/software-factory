// Only the reader and sorter of requests, started and killed by the tests.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { Store } from "../src/engine/store.ts";
import { requests } from "../src/requests/loop.ts";
import { farGateway } from "./requests-fake.ts";

const [dir, url] = process.argv.slice(2) as [string, string];
const { crashes, gateway } = JSON.parse(readFileSync(path.join(dir, "setup.json"), "utf8"));
const file = path.join(dir, "crashes.txt"), seen = new Set(existsSync(file) ? readFileSync(file, "utf8").split("\n") : []);
const crash = (point: string) => { if (!crashes || seen.has(point)) return; appendFileSync(file, `${point}\n`); process.kill(process.pid, "SIGKILL"); for (;;); };
const store = new Store(url), r = requests({ store, gateway: farGateway(gateway), say: () => {}, pollMs: 20, retryMs: 50, crash });
process.on("SIGTERM", async () => { await r.stop(); await store.close(); process.exit(0); });
