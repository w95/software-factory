import { randomBytes } from "node:crypto";
import { readPlan } from "../engine/checks.ts";
import { AskPerson, Fault, type Body, type Check, type Component, type Remark, type StartRule } from "../engine/types.ts";
import { judge, neededNothingNew, runScenario, today } from "../quality/accept.mjs";
import { sandboxEnv } from "./checks.ts";
import { HARNESS } from "./harness.ts";
import { installed, PackageError } from "./packages.ts";
import { folder, labelOf, place, quote, type Parts } from "./runner.ts";
import { ended, within, type Box } from "./sandbox.ts";

interface Criterion { id: string; text: string; manual?: string; }
interface Result { id: string; covers: string[]; passed: boolean; detail: string; step?: number; silent?: boolean; }
/** A hidden test. "new_from" is the first step that needs what is asked for, null if none does. Older requirements do not have it. */
interface Scenario { id: string; title: string; covers: string[]; new_from?: number | null; steps: unknown[]; }
export interface Answer { status: number; text: string; headers: Record<string, string>; ms: number; }
interface Request { method?: string; path: string; headers?: Record<string, string>; json?: unknown; form?: Record<string, unknown>; }

const MAX_BODY = 1024 * 1024, SECONDS = 15;

/** Starts the product as its product file says and waits until it answers. Returns null, or why it does not run. */
export async function startProduct(box: Box, at: string, rule: StartRule, env: Record<string, string>): Promise<string | null> {
  await box.write({ "/task/start.sh": `cd ${quote(at)} || exit 1\nset -e\n${rule.command}\n` });
  await box.start("sh -c 'sh /task/start.sh > /tmp/product.log 2>&1; echo $? > /tmp/product.exit'", env);
  const r = await box.run(`end=$(( $(date +%s) + ${rule.seconds} ))
while [ "$(date +%s)" -lt "$end" ]; do
  [ "$(curl -s -o /dev/null -m 5 -w '%{http_code}' ${quote(`http://127.0.0.1:${rule.port}${rule.ready}`)})" = 200 ] && exit 0
  [ -e /tmp/product.exit ] && { echo "it stopped with code $(cat /tmp/product.exit)"; exit 1; }
  sleep 0.5
done
echo "${rule.ready} on port ${rule.port} did not answer with 200 within ${rule.seconds} seconds"; exit 1`, { seconds: rule.seconds + 30 });
  return r.code === 0 ? null : `${r.output.trim()}:\n${(await box.run("tail -c 1500 /tmp/product.log")).output}`;
}

/**
 * Sends requests from inside the sandbox, because nothing outside can reach the product there. The product sees each
 * request when it arrives, as from any user. What the test expects never enters the sandbox.
 */
export function sender(box: Box, port: number): (q: Request) => Promise<Answer> {
  const jar = `/tmp/jar-${randomBytes(6).toString("hex")}`;
  return async (q) => {
    const headers = { ...(q.json !== undefined ? { "content-type": "application/json" } : {}), ...Object.fromEntries(Object.entries(q.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v.replace(/[\r\n]+/g, " ")])) };
    const data = q.json !== undefined ? JSON.stringify(q.json) : q.form ? new URLSearchParams(Object.entries(q.form).map(([k, v]) => [k, String(v)])).toString() : null, method = q.method ?? "GET";
    if (data !== null) await box.write({ "/task/request": data });
    // An empty value needs a semicolon in curl.
    const args = [method === "HEAD" ? "-I" : `-X ${method}`, `-b ${jar} -c ${jar}`, ...Object.entries(headers).map(([k, v]) => `-H ${quote(v === "" ? `${k};` : `${k}: ${v}`)}`), ...(data !== null ? ["--data-binary @/task/request"] : [])];
    const r = await box.run(`rm -f /tmp/head /tmp/body; touch ${jar}; curl -q -sS -g --path-as-is --noproxy '*' -m ${SECONDS} --max-filesize ${MAX_BODY} ${args.join(" ")} -D /tmp/head -o /tmp/body -w '%{http_code} %{time_total}' ${quote(`http://127.0.0.1:${port}${q.path}`)} 2>/tmp/said; code=$?
echo; echo "--- $code"; [ $code = 0 ] || head -c 300 /tmp/said; echo; echo ---; head -c 65536 /tmp/head | base64; echo ---; [ ! -e /tmp/body ] || head -c ${MAX_BODY} /tmp/body | base64`, { seconds: SECONDS + 15 });
    const [first, failure, head, body] = r.output.split(/^---/m) as [string, string, string, string];
    const [, code, said] = (failure ?? "").match(/^ (\d+)\s*([\s\S]*)$/) ?? [];
    if (code === undefined) throw new Error("the sandbox did not answer");
    if (code !== "0") throw new Error(said!.trim() || `curl ended with ${code}`);
    const text = (s: string) => Buffer.from((s ?? "").replace(/\s+/g, ""), "base64").toString("utf8"), [status, seconds] = first!.trim().split(" ");
    return { status: Number(status), ms: Number(seconds) * 1000, text: text(body), headers: Object.fromEntries(text(head).split(/\r?\n/).slice(1).flatMap((l) => { const n = l.indexOf(":"); return n > 0 ? [[l.slice(0, n).toLowerCase(), l.slice(n + 1).trim()]] : []; })) };
  };
}

/** The words of an answer. A page that shows a form again says why somewhere in the middle of it. */
const words = (a: Answer): string => { const t = (/<\w+[\s>]/.test(a.text) ? a.text.replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ") : a.text).replace(/\s+/g, " ").trim(); return `status ${a.status}${a.headers.location ? `, Location ${a.headers.location}` : ""}${t ? `: ${t.length > 900 ? `${t.slice(0, 900)} …` : t}` : ", and nothing else"}`; };
/** For whoever wrote the tests, and nobody else: this names steps of hidden tests. */
function repair(broken: { s: Scenario; r: Result; said: Answer | null }[]): string {
  const one = ({ s, r, said }: (typeof broken)[number]) => `- ${s.id} ("${s.title}") fails at ${r.detail}. ${r.silent ? "The product gave no answer at all" : s.new_from === null ? 'Its "new_from" is null, so all of it must pass on the product as it is today' : `Its "new_from" is ${s.new_from}, so this step is preparation and must work on the product as it is today`}.${said && !r.silent ? ` The product answered with ${words(said)}` : ""}`;
  return `${broken.length === 1 ? "This hidden test is" : "These hidden tests are"} broken. They fail on the product as it is today for another reason than the missing feature, so they would fail after any build:\n${broken.slice(0, 8).map(one).join("\n")}${broken.length > 8 ? `\n- and ${broken.length - 8} more` : ""}\nStart the product, send exactly the requests of these tests yourself, and repair them. Only if that step really needs what is asked for, "new_from" is wrong.`;
}

/** What an agent may be told: which approved requirement is not met, and never how that was found out. */
const told = (criteria: Criterion[], unmet: string[]) =>
  `The product runs, but it does not meet ${unmet.length === 1 ? "this approved requirement" : "these approved requirements"} yet:\n${criteria.filter((c) => unmet.includes(c.id)).map((c) => `- ${c.id}: ${c.text}`).join("\n")}\nHow this was tested is hidden on purpose. Read the requirement again, use the running product as a person would, and repair what it does. Add a test of your own.`;

/**
 * Runs the approved hidden tests against the started product, in a new sandbox without any network. After a build they
 * decide. Right after they were written they run on the product as it is today: a broken one goes back to the agent that wrote
 * it, and a person sees what the others notice.
 * The details go into the remarks and the evidence, which only a person sees. The detail of a failure goes to the agent.
 */
export const hiddenTests = (p: Parts): Check => async (g) => {
  const before = g.stage.output === "requirements", source = before ? g.artifact : g.requirements;
  if (!source) throw new AskPerson("there are no approved requirements in this run");
  if (before && g.failed.length) return { pass: false, skipped: true, detail: "Not tried, because the requirements go back anyway" };
  const ids = Object.keys(g.product.components), id = ids[0]!, c: Component = g.product.components[id]!, rule = c.start;
  if (ids.length > 1) throw new AskPerson("testing several components together needs the shared test environment, which comes later");
  if (!rule) throw new AskPerson(`the product file does not say how to start ${id}`);
  const wanted = source.body as unknown as { acceptance: Criterion[]; hidden: { scenarios: Scenario[] } }, { scenarios } = wanted.hidden;
  const { base, patch } = before ? { base: await p.repos.head(c), patch: null } : (g.artifact.body as { base: string; patch: string });
  const label = labelOf(`hidden ${g.key}`);
  await (await p.sandboxes.find(label))?.close();
  let packages;
  try { packages = await installed(p, id, c, base, patch); } catch (e) { if (e instanceof PackageError) return { pass: false, detail: `not run, because the packages cannot be installed. ${e.message}` }; throw e; }
  // No host at all, not even one that other sandboxes may reach: the product could send the requests there.
  const box = await p.sandboxes.create(label, { image: c.image || HARNESS["claude-code"]!.image, seconds: 2100, gateway: null, hosts: [] });
  try {
    await place(box, p.repos, id, c, base, patch, packages);
    const env = sandboxEnv(c), at = folder(id, c);
    if (c.commands.setup) { const s = await box.run(`cd ${quote(at)} && ${within(600, c.commands.setup)}`, { env, seconds: 660 }); if (s.code !== 0) return { pass: false, detail: `setup ${ended(s.code, 600)}: ${s.output.slice(-1500)}` }; }
    // Up to here no request was sent, so the product's own words hold nothing hidden.
    const trouble = await startProduct(box, at, rule, env);
    if (trouble) { const detail = `the product does not start. ${trouble}`; if (before) throw new AskPerson(`${detail}\nThis is the main branch, so the product file or the product itself needs a repair`); return { pass: false, detail }; }

    const results: Result[] = [];
    // A request that the product does not answer counts against the product. One that never reached it, because the sandbox is gone, does not.
    let gone: Fault | null = null, last: Answer | null = null;
    const answers = new Map<string, Answer | null>(), watched = () => { const send = sender(box, rule.port); last = null; return (q: Request) => send(q).then((a) => (last = a), (e) => { if (e instanceof Fault) gone = e; throw e; }); };
    try { for (const s of scenarios) { results.push(await runScenario(watched(), s, rule.values)); answers.set(s.id, last); if (gone) throw gone; } }
    // The message of such an error can quote a request, and the agent reads it.
    catch (e) { console.error(`hidden tests of ${g.key}: ${(e as Error).message}`); throw new Fault("the hidden tests could not be finished", gone !== null); }
    const { criteria } = judge(wanted.acceptance, results) as { criteria: { id: string; text: string; state: string }[] }, unmet = criteria.filter((x) => x.state === "unmet").map((x) => x.id), tested = criteria.filter((x) => x.state !== "manual").length;
    const log = (await box.read("/tmp/product.log").catch(() => null)) ?? "", evidence = [p.home.save(g.key, "hidden-tests.json", JSON.stringify({ version: g.artifact.body.version ?? null, base, criteria, results, tests: scenarios }, null, 2)), ...(log ? [p.home.save(g.key, "product.log", log.slice(-200_000))] : [])];
    const test = (r: Result) => scenarios.find((s) => s.id === r.id)!, name = (r: Result) => `${r.id}: ${test(r).title}`;
    if (before) {
      const all = results.map((r) => ({ r, s: test(r), is: today(test(r), r) as "notices" | "passes" | "stays" | "broken" })), of = (is: string) => all.filter((x) => x.is === is), noticed = of("notices"), broken = of("broken");
      const ready = (s: Scenario) => (typeof s.new_from !== "number" ? "" : s.new_from === 1 ? " Has no preparation that could be tried." : ` Preparation works (${s.new_from === 2 ? "step 1" : `steps 1 to ${s.new_from - 1}`}).`);
      const remarks: Remark[] = [{ title: `Tried on the product as it is today: ${noticed.length} of ${results.length} hidden tests ${noticed.length === 1 ? "fails" : "fail"}${broken.length ? `, and ${broken.length} ${broken.length === 1 ? "is" : "are"} broken` : ""}`, text: [
        ...broken.map(({ r }) => `${name(r)}. Broken: it fails at ${r.detail}. That says nothing about what is missing.`), ...noticed.map(({ r, s }) => `${name(r)}.${ready(s)} Fails now at ${r.detail}.`),
        ...of("passes").map(({ r, s }) => `${name(r)}.${ready(s)} Passes already.`), ...of("stays").map(({ r }) => `${name(r)}. Passes already, and has to stay so.`)].join("\n\n") }];
      if (broken.length) return { pass: false, detail: repair(broken.map(({ r, s }) => ({ r, s, said: answers.get(r.id) ?? null }))), remarks, evidence };
      if (results.length && !noticed.length) return { pass: false, detail: "Every hidden test passes on the product as it is today, so none of them would notice if nothing were built. Write at least one that fails now and passes once the request is done", remarks, evidence };
      return { pass: true, detail: `${noticed.length} of ${results.length} hidden tests ${noticed.length === 1 ? "fails" : "fail"} on the product as it is today`, remarks, evidence };
    }
    const manual: Remark[] = wanted.acceptance.filter((a) => criteria.find((x) => x.id === a.id)!.state === "manual").map((a) => ({ title: `Please check ${a.id} yourself`, text: `${a.text}\n\n${a.manual ?? ""}` }));
    if (!unmet.length) return { pass: true, detail: `${tested} of ${tested} tested requirements are met, with ${results.length} hidden ${results.length === 1 ? "test" : "tests"}`, remarks: manual, evidence };
    const remarks: Remark[] = [...results.filter((r) => !r.passed).map((r) => ({ title: `Hidden test ${name(r)}`, text: `Failed at ${r.detail}. ${neededNothingNew(test(r), r) ? "This step needs nothing new. So the change broke something that worked, or the test is wrong. " : ""}The agent was only told that ${r.covers.join(" and ")} is not met. If this test is wrong, accept the change anyway. Do not repeat the test in a hint.` })), ...manual];
    // The parts of a plan are merged one by one, and only the last one has to complete the requirements.
    const phases = readPlan(g.product, g.earlier.plan!).phases.length, now = Number(g.key.match(/@(\d+)/)?.[1] ?? 1);
    if (now < phases) return { pass: false, warn: true, detail: `This is phase ${now} of ${phases}. Not met yet: ${unmet.join(", ")}`, remarks, evidence };
    return { pass: false, detail: told(wanted.acceptance, unmet), remarks, evidence };
  } finally { await box.close(); }
};
