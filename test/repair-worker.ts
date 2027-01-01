// The whole way of a live fault in one process: the real watcher, runner, checks, pull requests and releases. Pretend are Sentry, GitHub, the live product, the model and the walls of the sandbox.
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { serve } from "../src/engine/engine.ts";
import { Store } from "../src/engine/store.ts";
import { watcher } from "../src/faults/watcher.ts";
import { GitHub } from "../src/git-host/github.ts";
import { Effects, PullRequests } from "../src/git-host/pull-requests.ts";
import { LiveReleases } from "../src/releases/releases.ts";
import { changeChecks } from "../src/runner/checks.ts";
import { Repos } from "../src/runner/git.ts";
import { Home } from "../src/runner/home.ts";
import { Runner, sandboxChecks } from "../src/runner/runner.ts";
import { LocalSandboxes, noGateway } from "./local-box.ts";
import { TOKEN } from "./pretend-sentry.ts";

const [dir, url] = process.argv.slice(2) as [string, string], { github } = JSON.parse(readFileSync(path.join(dir, "setup.json"), "utf8")), bin = path.join(dir, "bin");
mkdirSync(bin, { recursive: true }); writeFileSync(path.join(bin, "claude"), `#!/bin/sh\nAGENT_LOG='${path.join(dir, "prompts.jsonl")}' exec '${process.execPath}' '${path.join(import.meta.dirname, "repair-agent.mjs")}'\n`); chmodSync(path.join(bin, "claude"), 0o755);
const home = new Home(path.join(dir, "home")); home.prepare();
const host = new GitHub(home, github), repos = new Repos(home, dir, github, (r) => host.login(r, "read")), store = new Store(url);
const parts = { home, repos, gateway: noGateway, sandboxes: new LocalSandboxes(path.join(dir, "boxes"), bin), gatewayHost: async () => "127.0.0.1", pollMs: 50 }, pulls = new PullRequests(host, repos, (r) => store.events(r), { quietMs: 200, settleMs: 100 }), releases = new LiveReleases(store, host, repos, home, { lookMs: 10, minuteMs: 1500 });
const engine = await serve(url, { store, agent: new Runner(parts), effector: new Effects({ "pull-request": pulls, merge: pulls, deploy: releases, rollback: releases }), releases, checks: { ...changeChecks, ...sandboxChecks(parts), "pull-request": pulls.check, "main-branch": pulls.main, "live-version": releases.versionCheck, "live-tests": releases.testCheck }, sourceCheck: async () => true, today: () => "2026-12-28", pauseMs: () => 60 }, 20);
const w = watcher({ store, secrets: () => ({ SENTRY_READ_TOKEN: TOKEN }), channel: null, page: null, pollMs: 30, sentryMs: 60, healthMs: 1000, retryMs: 50 });
process.on("SIGTERM", async () => { await w.stop(); await engine.stop(); await store.close(); process.exit(0); });
