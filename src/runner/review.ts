import { AgentError, AskPerson, Fault, NotYet, STOPPED, type Agent, type AgentInput, type Body, type Check, type Component, type Evidence, type Product, type Remark, type Role } from "../engine/types.ts";
import { hashOf } from "../engine/hash.ts";
import { inWords } from "../quality/requirements.mjs";
import { sandboxEnv } from "./checks.ts";
import { HARNESS } from "./harness.ts";
import { installed } from "./packages.ts";
import { changedFiles, writePrompt } from "./prompt.ts";
import { folder, labelOf, place, quote, type Parts } from "./runner.ts";
import { ended, within } from "./sandbox.ts";

export interface Finding { title: string; file: string; line: number; why: string; kind: "regression" | "request" | "security" | "other"; /** Does it happen in normal use? The reviewer says so. */ impact: "normal" | "rare"; quote: string; test: { path: string; proof: string; control: string } | null; }
export type Verdict = { proved: true; how: string; /** The single tests that failed, where the output names them. */ failed: string[] } | { proved: false; why: string };
export interface Case { key: string; product: Product; component: string; base: string; patch: string; request: string; task: string; hosts: string[]; /** Asks whether a person stopped the run. */ stopped?: () => Promise<boolean>; }

const words = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
/** The reviewer's answer comes from a model, so nothing in it is taken for granted. */
export function readFindings(body: unknown): Finding[] {
  const list = (body as { findings?: unknown })?.findings;
  if (!Array.isArray(list)) throw new Error('the reviewer did not write a list named "findings"');
  return list.slice(0, 8).flatMap((f: any): Finding[] => {
    const title = words(f?.title, 200), t = f?.test, proof = typeof t?.proof === "string" ? t.proof : "", control = typeof t?.control === "string" ? t.control : "";
    if (!title) return [];
    return [{ title, file: words(f.file, 300), line: Number.isInteger(f.line) ? f.line : 0, why: words(f.why, 2000), kind: ["regression", "request", "security"].includes(f.kind) ? f.kind : "other", impact: f.impact === "rare" ? "rare" : "normal", quote: words(f.quote, 600), test: proof && control && proof.length + control.length < 60_000 ? { path: words(t.path, 300), proof, control } : null }];
  });
}
const plain = (s: string) => s.toLowerCase().replace(/[“”„"'`‘’]/g, "").replace(/\s+/g, " ").trim();
/**
 * What may stop the work: a proven problem that happens in normal use, breaks what worked before, or touches the
 * data of others. A proven problem that is rare goes to the person who decides. Without a word on it, it is not rare.
 */
export const stops = (f: Finding, v: Verdict) => v.proved && (f.impact !== "rare" || f.kind === "security" || f.kind === "regression");
/** At least one test in the file works, so its preparation does too. */
const SOME_PASS = /\b[1-9]\d* (?:passed|passing)\b|^(?:#|ℹ) pass [1-9]/m;
const failing = (output: string) => [...new Set([...output.matchAll(/^FAILED (\S+)/gm)].map((m) => m[1]!))];

/**
 * The reviewer leaves its tests as files, so what it tried is what the factory gets. "sh /task/try 1 PATH" runs
 * them as the factory will, and says what is wrong with them while the reviewer can still repair it.
 */
export const tryScript = (at: string, c: Component) => `[ $# = 2 ] || { echo "use: sh /task/try NUMBER PATH"; exit 2; }
cd ${quote(at)} || exit 2; c="/task/out/$1.control"; p="/task/out/$1.proof"
for f in "$c" "$p"; do [ -s "$f" ] || { echo "NOT READY: $f is missing"; exit 1; }; done
[ ! -e "$2" ] || { echo "NOT READY: $2 exists already, choose a new name"; exit 1; }
mkdir -p "$(dirname "$2")"
file="$2"; status() { cp "$1" "$file"; ( ${(c.commands.proof ?? "false").replaceAll("{file}", '"$file"')} ) > /tmp/try.txt 2>&1; code=$?; tail -n 60 /tmp/try.txt; }
echo "=== the control"; status "$c"; control=$code; echo "=== the proof"; status "$p"; proof=$code; rm -f "$file"; echo "==="
[ $control = 0 ] || echo "NOT READY: the control fails. Leave out of it what the change breaks."
[ $proof != 0 ] || echo "NOT READY: the proof passes, so it shows nothing."
if [ $control = 0 ] && [ $proof != 0 ]; then echo "READY, if the proof failed for the reason that you describe. Read its output above."; fi
`;
/** Puts the tests that the reviewer left as files into its answer. */
export async function attachTests(body: Record<string, unknown>, box: { read(path: string): Promise<string | null> }) {
  for (const f of Array.isArray(body.findings) ? body.findings : []) {
    const n = String(f?.test?.number ?? ""); if (!/^\d{1,2}$/.test(n)) continue;
    f.test = { ...f.test, control: await box.read(`/task/out/${n}.control`).catch(() => null) ?? "", proof: await box.read(`/task/out/${n}.proof`).catch(() => null) ?? "" };
  }
}
/** A test that cannot even start says nothing about the change. */
const BROKEN = /SyntaxError|IndentationError|ModuleNotFoundError|ImportError|ERR_MODULE_NOT_FOUND|Cannot find module|fixture '[^']+' not found|errors? during collection|no tests ran|collected 0 items/;

/**
 * Decides which findings are proven, in a new sandbox that no agent has touched. The reviewer writes two
 * tests with the same preparation. The control must pass, which shows that the test itself works. The proof
 * must fail, twice. A regression must also pass on the code from before the change, and a finding about the
 * request must quote words that really are in it. "again" only asks whether the proof fails here too.
 */
export async function prove(p: Parts, i: Case, findings: Finding[], again = false): Promise<{ verdicts: Verdict[]; log: string }> {
  const c = i.product.components[i.component]!, command = c.commands.proof, verdicts = findings.map((f): Verdict | null => {
    if (f.kind === "other") return { proved: false, why: "an opinion" };
    if (!f.test) return { proved: false, why: "no test" };
    if (!command) return { proved: false, why: 'the product file has no "proof" command, so no test can prove it' };
    if (!/^[\w][\w./-]*$/.test(f.test.path) || f.test.path.split("/").includes("..")) return { proved: false, why: "the test has no usable file name" };
    if (f.kind === "request" && !(plain(f.quote).length >= 12 && plain(`${i.request}\n${i.task}`).includes(plain(f.quote)))) return { proved: false, why: "it does not quote what was asked for" };
    return null;
  });
  let log = "", last = "";
  if (verdicts.every(Boolean)) return { verdicts: verdicts as Verdict[], log };
  const label = labelOf(`proof ${i.key}`);
  await (await p.sandboxes.find(label))?.close();
  const packages = await installed(p, i.component, c, i.base, i.patch);
  const box = await p.sandboxes.create(label, { image: c.image || HARNESS["claude-code"]!.image, seconds: 3600, gateway: null, hosts: i.hosts });
  try {
    const env = sandboxEnv(c), before = `${i.component}-before`;
    const ready = async (id: string, patch: string | null) => {
      await place(box, p.repos, id, c, i.base, patch, packages);
      if (c.commands.setup) { const s = await box.run(`cd ${quote(folder(id, c))} && ${within(600, c.commands.setup)}`, { env, seconds: 660 }); if (s.code !== 0) throw new AgentError(`setup ${ended(s.code, 600)}: ${s.output.slice(-600)}`); }
    };
    await ready(i.component, i.patch);
    if (!again && findings.some((f, n) => !verdicts[n] && f.kind === "regression")) await ready(before, null);
    for (const [n, f] of findings.entries()) {
      if (verdicts[n]) continue;
      const file = f.test!.path;
      const test = async (id: string, text: string, what: string): Promise<"pass" | "fail" | "broken"> => {
        const at = folder(id, c); await box.write({ [`${at}/${file}`]: text });
        const r = await box.run(`cd ${quote(at)} && ${within(300, command!.replaceAll("{file}", quote(file)))}`, { env, seconds: 360 }).catch((e: Error) => { if (e instanceof Fault) throw e; return { code: -1, output: e.message }; });
        last = r.output; log += `\n=== ${f.title}\n=== ${what}: exit ${r.code}\n${r.output.slice(-6000)}\n`;
        return r.code === 0 ? (/no tests ran|collected 0 items/.test(r.output) ? "broken" : "pass") : r.code < 0 || r.code > 100 || BROKEN.test(r.output) ? "broken" : "fail";
      };
      const there = await box.run(`cd ${quote(folder(i.component, c))} && test -e ${quote(file)}`);
      verdicts[n] = await (async (): Promise<Verdict> => {
        if (there.code === 0) return { proved: false, why: "its test would replace a file of the product" };
        if (again) { const r = await test(i.component, f.test!.proof, "the proof, once more"); return r === "fail" ? { proved: true, how: "It fails here too", failed: failing(last) } : { proved: false, why: r === "pass" ? "its test passes here" : "its test does not work here" }; }
        // A control that also holds the failing test still shows that the rest works.
        const control = await test(i.component, f.test!.control, "the control, on the change");
        if (control === "broken" || (control === "fail" && !SOME_PASS.test(last))) return { proved: false, why: "its test does not work: the control fails too" };
        for (let k = 0; k < 2; k++) { const r = await test(i.component, f.test!.proof, "the proof, on the change"); if (r !== "fail") return { proved: false, why: r === "pass" ? "its test passes, so the problem does not show" : "its test does not work" }; }
        const failed = failing(last);
        if (f.kind !== "regression") return { proved: true, failed, how: f.kind === "request" ? `The request says: "${f.quote}"` : "The test shows it" };
        return (await test(before, f.test!.proof, "the proof, before the change")) === "pass" ? { proved: true, failed, how: "This worked before the change" } : { proved: false, why: "it was the same before the change" };
      })();
      await box.run(`rm -f ${[i.component, ...(f.kind === "regression" && !again ? [before] : [])].map((id) => quote(`${folder(id, c)}/${file}`)).join(" ")}`);
    }
  } finally { await box.close(); }
  return { verdicts: verdicts as Verdict[], log };
}

const input = (i: Case, run: string, role: string, settings: Role): AgentInput => ({
  run, key: i.key, stage: "review", output: "review", role, settings, allow_hosts: i.hosts, product: i.product, component: i.component, feature: { title: i.request },
  phase: { name: "", changes: [{ component: i.component, task: i.task, contracts: {}, adopts: [] }] }, earlier: {}, previous: null, feedback: null, context: { notes: [], left_out: [], hash: "" }, review: { base: i.base, patch: i.patch }, stopped: i.stopped,
});
/** Everything the reviewer is told. If it changes, an earlier answer does not count for it. */
export const toldOf = (i: Case, settings: Role) => writePrompt(input(i, "", "", settings));
export interface Reviewed { findings: Finding[]; cost_usd: number; evidence: Evidence[]; /** Why the runner stopped it. Empty if it ended by itself. */ cut: string; /** Why it does not count as a whole review, and what is missing. Empty for a finished one. */ open: string; }
/** The reviewer has a key and limits of its own, and what the builder spent does not count there. The words must say whose limit it was. */
const ownLimit = (why: string) => why.replace(/^the budget of (\$[\d.]+) for one attempt is used up/, "the reviewer used up its own budget of $1").replace(/^the agent did not finish in ([\d.]+) minutes/, "the reviewer used up its own $1 minutes");
const some = (files: string[]) => `${files.slice(0, 40).join(", ")}${files.length > 40 ? ` and ${files.length - 40} more` : ""}`;
/** What a review did not cover. The changed files come from the patch. Which of them were read is only the reviewer's word. */
export function openOf(body: Body, i: Case): { left: string[]; text: string } {
  const files = changedFiles(i.patch), path = i.product.components[i.component]!.path, said = new Set((Array.isArray(body.read) ? body.read : []).filter((x) => typeof x === "string").flatMap((x) => { const short = x.trim().replace(/^\/work\/[^/]+\//, "").replace(/^\.\//, ""); return [short, `${path}/${short}`]; }));
  const read = files.filter((f) => said.has(f)), left = files.filter((f) => !said.has(f)), why = ownLimit(String(body.cut || "")) || (body.finished !== true ? "the reviewer did not say that it was done" : left.length ? "the reviewer left changed files out" : "");
  return { left, text: why && `${why.slice(0, 600).replace(/\.$/, "")}. By its own word it read ${read.length} of ${files.length} changed files${read.length ? `: ${some(read)}` : ""}. ${left.length ? `Not read: ${some(left)}` : "None is left, but it may have wanted to look further"}.` };
}
/** A second agent reads the finished change in a sandbox of its own. It sees the request and the plan, and nothing that the first agent said. */
export async function readChange(agent: Agent, i: Case, run: string, role: string, settings: Role): Promise<Reviewed> {
  const r = await agent.work(input(i, run, role, settings));
  try {
    const cut = String(r.body.cut ?? ""), findings = readFindings(r.body), read = changedFiles(i.patch).length - openOf(r.body, i).left.length;
    if (cut && !findings.length && !read) throw new Error(cut);
    return { findings, cost_usd: r.cost_usd, evidence: r.evidence ?? [], cut, open: openOf(r.body, i).text };
  } catch (e) { throw new AgentError((e as Error).message, r.cost_usd, r.evidence); }
}

/** The page and the costs know an unfinished review by these words. */
export const UNFINISHED = "The independent review is not finished";
const where = (f: Finding) => (f.file ? `${f.file}${f.line ? `:${f.line}` : ""}` : "");
/** The same lines on a newer main branch are the same change. */
const lines = (patch: string) => patch.split("\n").filter((l) => !/^(index |@@ )/.test(l)).join("\n");

export const reviewCheck = (p: Parts, agent: Agent): Check => async (g) => {
  if (g.failed.length) return { pass: false, skipped: true, detail: `Not done yet, because the change goes back anyway: ${g.failed.join(", ")}` };
  const { base, patch } = g.artifact.body as { base: string; patch: string }, { id: role, settings } = g.reviewer!, run = g.key.split("/")[0]!, feature = g.feature as any;
  const request = [feature.title ?? "", ...(feature.acceptance ?? []).map((a: any) => a.text), ...(g.earlier.requirements ? ["", inWords(g.earlier.requirements.body)] : [])].join("\n");
  // The same change is read once in a run. After a failure, the next attempt asks again.
  const same = hashOf([run, g.component, lines(patch), request, g.task, settings]).slice(0, 24), memory = p.home.recall<{ by: string; n: number; failed: boolean }>(`review-${same}`);
  const n = !memory ? 1 : memory.failed && memory.by !== g.key ? memory.n + 1 : memory.n, first = !memory || n !== memory.n ? g.key : memory.by;
  const i: Case = { key: `${run}/review/${g.component}/${same}/${n}`, product: g.product, component: g.component!, base, patch, request, task: g.task, hosts: g.allow_hosts, stopped: g.stopped };
  const paid = (usd: number) => (first === g.key ? usd : 0), remember = (failed: boolean) => p.home.remember(`review-${same}`, { by: first, n, failed });
  let r: Reviewed;
  for (;;) {
    try { r = await readChange(agent, i, run, role, settings); /* An unfinished review stays one. The next attempt with the same change asks again, as after a failure. */ remember(!!r.open); break; }
    catch (e) {
      if (e instanceof NotYet) throw e;
      // Nothing was read yet, so the factory first tries to get the reviewer started. That must not hold up the work for ever.
      const known = e instanceof AgentError; if (!known && !(e instanceof AskPerson) && !g.last) throw e;
      remember(true);
      // Nobody is blocked by a reviewer that is away, and nobody is told that it looked.
      // One that used up its limits did run. It only saved nothing that can be used.
      const said = (e as Error).message, own = ownLimit(said);
      return { pass: false, warn: true, detail: own === said ? `The independent review did not happen: ${said}` : `The independent review brought no result: it was started, but ${own}, and it had saved nothing that can be used`, cost_usd: paid(known ? e.cost_usd : 0), evidence: known ? e.evidence : [] };
    }
  }
  p.crash?.(`review read ${g.key}`);
  // Nobody will repair anything now. What the reviewer found is kept as it is, and a sandbox that an earlier try left is closed.
  const halt = await g.stopped?.(); if (halt) { await (await p.sandboxes.find(labelOf(`proof ${g.key}`)))?.close(); r.open ||= `${STOPPED}. What the reviewer found was not tried.`; }
  const { verdicts, log } = halt ? { verdicts: r.findings.map((): Verdict => ({ proved: false, why: STOPPED })), log: "" } : await prove(p, { ...i, key: g.key }, r.findings);
  const evidence = [...r.evidence, p.home.save(g.key, "review.json", JSON.stringify({ model: settings.model, ...(r.open ? { unfinished: r.open } : {}), findings: r.findings.map((f, k) => ({ ...f, verdict: verdicts[k], stops: stops(f, verdicts[k]!) })) }, null, 2)), ...(log ? [p.home.save(g.key, "proofs.txt", log)] : [])];
  const proved = r.findings.flatMap((f, k) => { const v = verdicts[k]!; return v.proved && stops(f, v) ? [{ f, how: v.how }] : []; });
  const remarks: Remark[] = r.findings.flatMap((f, k) => { const v = verdicts[k]!; const at = `${where(f) ? `${where(f)}. ` : ""}${f.why}`;
    return stops(f, v) ? [] : [v.proved ? { title: f.title, text: `${at} ${v.how}.`, proven: true } : { title: f.title, text: `${at} Not proven: ${v.why}.` }]; }).sort((a, b) => Number(b.proven ?? false) - Number(a.proven ?? false));
  const rare = remarks.filter((r) => r.proven).length, found = remarks.length ? `${remarks.length === 1 ? "One remark" : `${remarks.length} remarks`}, ${rare ? `${rare === remarks.length ? "all" : rare} proven but rare` : "nothing proven"}` : "It found nothing";
  const detail = proved.length
    ? `A second agent read the change and proved ${proved.length === 1 ? "a problem" : `${proved.length} problems`} with a test that fails. Repair the change and add a test for it. If part of a test below passes today and describes the mistake, leave that part out.\n${proved.map(({ f, how }, k) => `\n${k + 1}. ${f.title}${where(f) ? ` (${where(f)})` : ""}\n${f.why}\n${how}.\nThe test, for example in ${f.test!.path}:\n${f.test!.proof}`).join("\n")}`
    : r.open ? `${UNFINISHED}: ${r.open} ${remarks.length ? `So far: ${found}` : "So far it found nothing"}` : `Read by ${settings.model}. ${found}`;
  // Without a proven problem it is a warning, never a pass. With one, the builder gets only the problem, and a person also sees what is missing.
  if (r.open && proved.length) remarks.push({ title: UNFINISHED, text: `It stopped early: ${r.open}` });
  return { pass: !proved.length && !r.open, ...(proved.length || !r.open ? {} : { warn: true }), detail, remarks, cost_usd: paid(r.cost_usd), evidence };
};
