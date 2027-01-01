import { designForPeople } from "./quality/design.mjs";
import { forPeople } from "./quality/requirements.mjs";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { release, userInfo } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { loadDefinition } from "./engine/definition.ts";
import { hashOf } from "./engine/hash.ts";
import { statusOf } from "./engine/status.ts";
import { checkApp } from "./git-host/app-setup.ts";
import { Store } from "./engine/store.ts";
import { readApp } from "./git-host/github.ts";
import { up, vaultUp } from "./local.ts";
import { Home } from "./runner/home.ts";
import { vaultKind } from "./runner/vault.ts";

const here = path.join(import.meta.dirname, "..");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const tell = (cmd: string, args: string[]) => { try { return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim(); } catch (e: any) { return `not available: ${String(e.stderr || e.message).trim().slice(0, 300)}`; } };

/** One guided run on the only product of a factory folder. Everything it says also goes to a report folder without keys, so that a problem can be looked at later. */
export async function firstRun(request: string | undefined, database: string, root = process.env.FACTORY_FIRST_RUN_ROOT ?? path.join(here, "demo")) {
  const home = new Home(), out = path.join(here, ".factory", "first-run"), lines: string[] = [];
  rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
  const write = (name: string, text: string) => writeFileSync(path.join(out, name), home.blank(text));
  const note = (text: string) => { lines.push(`${new Date().toISOString()}  ${text}`); write("report.txt", lines.join("\n")); };
  const say = (text: string) => { console.log(text); note(text); };
  const typed: string[] = [], waiting: ((v: string) => void)[] = []; let closed = false;
  const input = createInterface({ input: process.stdin });
  input.on("line", (l) => { const w = waiting.shift(); if (w) w(l); else typed.push(l); }).on("close", () => { closed = true; waiting.splice(0).forEach((w) => w("")); });
  const ask = async (q: string) => { process.stdout.write(q); const v = (typed.shift() ?? (closed ? "" : await new Promise<string>((r) => waiting.push(r)))).trim(); note(`${q}${v}`); return v; };

  const want = async () => { let v = ""; while (!v) v = await ask("What should be built? "); return v; };
  let store: Store | null = null, engine: ReturnType<typeof spawn> | null = null, id = "", engineLog = "", ended: number | null = null;
  const events = async () => (store && id ? store.events(id) : []);
  try {
    note(`node ${process.version}, ${process.platform} ${process.arch} ${release()}`);
    note(`docker ${tell("docker", ["version", "--format", "client {{.Client.Version}} server {{.Server.Version}} {{.Server.Os}}/{{.Server.Arch}}"])}; compose ${tell("docker", ["compose", "version", "--short"])}; ${tell("docker", ["info", "--format", "{{.OperatingSystem}}, {{.NCPU}} CPUs, {{.MemTotal}} bytes, kernel {{.KernelVersion}}"])}`);
    const { definition: d } = loadDefinition(root);
    const product = Object.values(d.products)[0]!, github = Object.values(product.components).filter((c) => !/^[./]/.test(c.repository));
    if (Object.keys(d.products).length !== 1 || !d.pipelines.change) throw new Error("the guided run needs a factory folder with one product and a pipeline named change");
    // Without its file the app's key is in the vault.
    if (github.length && !readApp(home) && vaultKind(home) === "openbao" && existsSync(home.at("vault.key"))) await vaultUp(home, say);
    if (github.length && !(await checkApp(home, d, say))) throw new Error(`connect GitHub first: npm run factory -- github-app --root ${path.relative(process.cwd(), root)}`);
    await up(home, d, say, root);
    store = new Store(database); await store.migrate(); await store.setLimits(d.limits);

    // An earlier run that was interrupted goes on, so that work already paid for is not lost.
    for (const r of await store.runs()) if (r.product === product.id && !["finished", "stopped", "failed"].includes(statusOf(await store.events(r.id)).state)) id = r.id;
    if (id) say(`Going on with ${id}, which was not finished.`);
    else {
      id = `run-${randomBytes(4).toString("hex")}`;
      const feature = `request-${id}`; d.features[feature] = { id: feature, title: request ?? (product.id !== "demo" ? await want() : "GET /time returns the current time as JSON, like {\"now\": \"2026-12-28T15:00:00.000Z\"}"), product: product.id };
      await store.saveDefinition(hashOf(d), d); await store.createRun({ id, definition: hashOf(d), pipeline: "change", product: product.id, feature });
      say(`Started ${id}: ${d.features[feature]!.title}`);
    }
    say(`Limits: $${Math.max(...Object.values(d.roles).map((r) => r.budget_usd))} for one attempt. You are asked before the run goes over $${d.limits.max_cost_usd}.\n`);
    engine = spawn(process.execPath, [path.join(here, "src/cli.ts"), "serve", "--root", root], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, DATABASE_URL: database } });
    for (const s of [engine.stdout!, engine.stderr!]) s.on("data", (c) => { engineLog += c; write("engine.log", engineLog); });
    engine.on("exit", (code) => { ended = code ?? -1; });

    /** Ends when the question is taken back, for example because somebody commented on the pull request. */
    const gone = async (topic: string): Promise<null> => { for (;;) { await sleep(1000); if (ended !== null || !statusOf(await events().catch(() => [])).waiting.some((w) => w.topic === topic)) return null; } };
    let seen = 0; const asked = new Set<string>(), told = new Set<string>();
    for (;;) {
      const all = await events(), s = statusOf(all, await store.counted(id!));
      for (const e of all.slice(seen)) {
        const x = e.data as any, who = [x.stage, x.component].filter(Boolean).join(", ");
        if (e.type === "agent.started") say(`Working: ${who}`);
        if (e.type === "agent.finished") say(x.error ? `Failed: ${who}. ${x.error}` : `Done: ${who}. $${Number(x.cost_usd).toFixed(3)}`);
        if (e.type === "gate.result" && x.cost_usd) say(`Read by a second agent. $${Number(x.cost_usd).toFixed(3)}`);
        if (e.type === "gate.result" && x.outcome === "pass") for (const r of x.remarks ?? []) say(`${r.proven ? "Proven, but rare" : "Remark"}: ${r.title}. ${String(r.text).slice(0, 600)}`);
        if (e.type === "gate.failed") say(`Check failed: ${x.gate}. ${String(x.detail ?? "").slice(0, 600)}`);
        if (e.type === "gate.result" && ["pull-request", "main-branch"].includes(x.id) && x.outcome === "pass") say(`Ready: ${x.detail}`);
        if (e.type === "effect.applied") say(x.effect === "pull-request" ? `Pull request: ${x.result.url}` : x.effect === "merge" ? `Merged: ${x.result.url}` : `Saved: ${JSON.stringify(x.result ?? x)}`);
        if (e.type === "withdrawn") say(`The question above no longer counts. ${String(x.reason).slice(0, 600)}`);
      }
      seen = all.length;
      for (const text of s.outside) if (!told.has(text)) { told.add(text); say(`Waiting: ${text}`); }
      if (["finished", "stopped", "failed"].includes(s.state)) { say(`\nThe run ${s.state === "finished" ? "is finished" : s.state}. Total cost $${s.cost_usd.toFixed(2)}${s.cost_open ? " or more" : ""}. ${s.detail}`); break; }
      if (ended !== null) throw new Error(`the engine stopped (${ended}):\n${engineLog.slice(-1500)}`);
      for (const w of s.waiting) if (!asked.has(w.topic)) {
        asked.add(w.topic);
        const event = all.findLast((e) => e.type === "agent.finished" && (e.data.artifact as any)?.hash === w.artifact), body = (event?.data.artifact as any)?.body;
        say(`\n${"-".repeat(70)}\n${w.reason}`);
        if (body?.phases) for (const p of body.phases) { say(`\n${p.name}`); for (const c of p.changes) { say(`  ${c.component}: ${c.task}`); for (const x of c.packages ?? []) say(`    New package ${x.name}: ${x.why}`); for (const x of c.hosts ?? []) say(`    Opens the address ${x.name}, for this run only: ${x.why}`); } }
        else if (body?.acceptance) say(forPeople(body));
        else if ((event?.data.artifact as any)?.type === "design") say(designForPeople(body));
        else if (body && !body.versions) say(body.document ?? JSON.stringify(body, null, 2));
        else if (w.why === "approval") { const b = (all.findLast((e) => e.type === "agent.finished" && (e.data.artifact as any)?.body.patch)?.data.artifact as any)?.body; if (b) say(`\n${b.summary}\n\n${b.patch}`); }
        let answer = "", why = "", choice = "";
        while (!w.allowed.includes(answer)) { if (closed && !typed.length) throw new Error("no answer: the input was closed"); answer = (await Promise.race([ask(`\nYour answer (${w.allowed.join(", ")}): `), gone(w.topic)])) ?? "gone"; if (answer === "gone") break; }
        if (answer === "gone") { waiting.length = 0; continue; }
        while (answer === "pick" && !w.choices?.includes(choice)) choice = await ask(`Which one (${(w.choices ?? []).join(", ")})? `);
        if (answer === "changes") while (!why) why = await ask("What should change? ");
        await store.addDecision(id, w.topic, w.workflow, { id: randomUUID(), decision: answer, artifact: w.artifact, by: userInfo().username, note: why, ...(answer === "pick" ? { choice } : {}) });
      }
      await sleep(500);
    }
    if (!github.length && statusOf(await events()).state === "finished") for (const [name, c] of Object.entries(product.components)) say(`Look at the result:\n  git -C ${path.relative(process.cwd(), path.resolve(root, c.repository)) || "."} show factory/${id}/${name}`);
  } catch (e) {
    say(`\nStopped: ${(e as Error).message}`); note((e as Error).stack ?? ""); process.exitCode = 1;
  } finally {
    input.close();
    const all = await events().catch(() => []);
    if (all.length) write("events.json", JSON.stringify(all, null, 1));
    for (const name of ["litellm", "sandboxes", "postgres"]) write(`${name}.log`, tell("docker", ["logs", "--tail", "300", `${process.env.FACTORY_STACK ?? "factory"}-${name}`]) + "\n" + tell("sh", ["-c", `docker logs --tail 300 ${process.env.FACTORY_STACK ?? "factory"}-${name} 2>&1 >/dev/null`]));
    if (id && existsSync(home.at("evidence", id))) cpSync(home.at("evidence", id), path.join(out, "evidence"), { recursive: true });
    if (engine && ended === null) { const gone = new Promise((r) => engine!.once("exit", r)); engine.kill("SIGTERM"); await Promise.race([gone, sleep(8000).then(() => engine!.kill("SIGKILL"))]); }
    await store?.close().catch(() => {});
    console.log(`\nReport, without keys: ${path.relative(process.cwd(), out)}`);
  }
}
