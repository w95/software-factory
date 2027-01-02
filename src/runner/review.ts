import { AgentError, AskPerson, Fault, NotYet, STOPPED, type Agent, type AgentInput, type Body, type Check, type Component, type Evidence, type Product, type Reading, type Remark, type Role } from "../engine/types.ts";
import { hashOf } from "../engine/hash.ts";
import { inWords } from "../quality/requirements.mjs";
import { sandboxEnv } from "./checks.ts";
import { HARNESS } from "./harness.ts";
import { installed } from "./packages.ts";
import { partsOf, readingOf, type Depth } from "./depth.ts";
import { controlAndProof, failing, runTest, usablePath, works, type Ran } from "./proof.ts";
import { writePrompt } from "./prompt.ts";
import { restOf } from "./label.ts";
import { folder, labelOf, place, quote, type Parts } from "./runner.ts";
import { ended, orNull, within } from "./sandbox.ts";

export interface Finding { title: string; file: string; line: number; why: string; kind: "regression" | "request" | "security" | "other"; /** Does it happen in normal use? The reviewer says so. */ impact: "normal" | "rare"; quote: string; test: { path: string; proof: string; control: string } | null; }
export type Verdict = { proved: true; how: string; /** The single tests that failed, where the output names them. */ failed: string[] } | { proved: false; why: string };
export interface Case { key: string; product: Product; component: string; base: string; patch: string; request: string; task: string; hosts: string[]; /** Without it, everything has to be read. */ reading?: Reading; /** Only in a second round: what the first one found. */ found?: string[]; /** Asks whether a person stopped the run. */ stopped?: () => Promise<boolean>; }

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
[ $control = 0 ] || echo "NOT READY: the control fails. Leave out of it what does not work today."
[ $proof != 0 ] || echo "NOT READY: the proof passes, so it shows nothing."
if [ $control = 0 ] && [ $proof != 0 ]; then echo "READY, if the proof failed for the reason that you describe. Read its output above."; fi
`;
/** Puts the tests that the reviewer left as files into its answer. */
export async function attachTests(body: Record<string, unknown>, box: { read(path: string): Promise<string | null> }) {
  for (const f of Array.isArray(body.findings) ? body.findings : []) {
    const n = String(f?.test?.number ?? ""); if (!/^\d{1,2}$/.test(n)) continue;
    f.test = { ...f.test, control: await box.read(`/task/out/${n}.control`).catch(orNull) ?? "", proof: await box.read(`/task/out/${n}.proof`).catch(orNull) ?? "" };
  }
}
/** The answer to an old proof when the problem is gone. */
const REPAIRED = "its test passes here";

/**
 * Decides which findings are proven, in a new sandbox that no agent has touched. The reviewer writes two
 * tests with the same preparation. The control must pass, which shows that the test itself works. The proof
 * must fail, twice. A regression must also pass on the code from before the change, and a finding about the
 * request must quote words that really are in it. "again" only asks whether the proof fails here too. "old" asks the
 * same about a later version: whoever repaired the change may have taken the test over, so it may replace a file there.
 */
export async function prove(p: Parts, i: Case, findings: Finding[], again: boolean | "old" = false): Promise<{ verdicts: Verdict[]; log: string }> {
  const c = i.product.components[i.component]!, command = c.commands.proof, verdicts = findings.map((f): Verdict | null => {
    if (f.kind === "other") return { proved: false, why: "an opinion" };
    if (!f.test) return { proved: false, why: "no test" };
    if (!command) return { proved: false, why: 'the product file has no "proof" command, so no test can prove it' };
    if (!usablePath(f.test.path)) return { proved: false, why: "the test has no usable file name" };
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
      const test = async (id: string, text: string, what: string): Promise<Ran> => {
        const r = await runTest(box, id, c, env, { path: file, text });
        last = r.output; log += `\n=== ${f.title}\n=== ${what}: exit ${r.code}\n${r.output.slice(-6000)}\n`;
        return r;
      };
      const there = await box.run(`cd ${quote(folder(i.component, c))} && test -e ${quote(file)} && cp -p ${quote(file)} /tmp/kept`);
      verdicts[n] = await (async (): Promise<Verdict> => {
        if (there.code === 0 && again !== "old") return { proved: false, why: "its test would replace a file of the product" };
        if (again === "old") {
          const { outcome: r } = await test(i.component, f.test!.proof, "the old proof"); if (r !== "fail") return { proved: false, why: r === "pass" ? REPAIRED : "its test does not work here" };
          // A repair can change what the test itself needs. Then it fails for another reason.
          if (!works(await test(i.component, f.test!.control, "its control"))) return { proved: false, why: "its test does not work here: the control fails too" };
          return (await test(i.component, f.test!.proof, "the old proof, once more")).outcome === "fail" ? { proved: true, how: "This was proven in an earlier version, and the same test still fails", failed: failing(last) } : { proved: false, why: "its test fails only sometimes" };
        }
        if (again) { const { outcome: r } = await test(i.component, f.test!.proof, "the proof, once more"); return r === "fail" ? { proved: true, how: "It fails here too", failed: failing(last) } : { proved: false, why: r === "pass" ? "its test passes here" : "its test does not work here" }; }
        const shown = await controlAndProof((which) => test(i.component, f.test![which], `the ${which}, on the change`));
        if (!shown.shown) return { proved: false, why: shown.why };
        const failed = failing(last);
        if (f.kind !== "regression") return { proved: true, failed, how: f.kind === "request" ? `The request says: "${f.quote}"` : "The test shows it" };
        return (await test(before, f.test!.proof, "the proof, before the change")).outcome === "pass" ? { proved: true, failed, how: "This worked before the change" } : { proved: false, why: "it was the same before the change" };
      })();
      await box.run(`rm -f ${[i.component, ...(f.kind === "regression" && !again ? [before] : [])].map((id) => quote(`${folder(id, c)}/${file}`)).join(" ")}`);
      if (there.code === 0) await box.run(`mv /tmp/kept ${quote(`${folder(i.component, c)}/${file}`)}`);
    }
  } finally { await box.close(); }
  return { verdicts: verdicts as Verdict[], log };
}

const listOf = (i: Case): Reading => i.reading ?? readingOf(i.patch, i.product.components[i.component]!);
const input = (i: Case, run: string, role: string, settings: Role): AgentInput => ({
  run, key: i.key, stage: "review", output: "review", role, settings, allow_hosts: i.hosts, product: i.product, component: i.component, feature: { title: i.request },
  phase: { name: "", changes: [{ component: i.component, task: i.task, contracts: {}, adopts: [] }] }, earlier: {}, previous: null, feedback: null, context: { notes: [], left_out: [], hash: "" }, review: { base: i.base, patch: i.patch, reading: listOf(i), ...(i.found ? { found: i.found } : {}) }, stopped: i.stopped,
});
/** Everything the reviewer is told. If it changes, an earlier answer does not count for it. */
export const toldOf = (i: Case, settings: Role) => writePrompt(input(i, "", "", settings));
export interface Reviewed { findings: Finding[]; cost_usd: number; evidence: Evidence[]; /** Why the runner stopped it. Empty if it ended by itself. */ cut: string; /** Why it does not count as a whole review, and what is missing. Empty for a finished one. */ open: string; /** What else a person should know about it: files that nobody had to read now. */ notes: string; /** What it read, by its own word. */ read: string[]; /** It said that it was done. */ finished: boolean; }
/** The reviewer has a key and limits of its own, and what the builder spent does not count there. The words must say whose limit it was. */
const ownLimit = (why: string) => why.replace(/^the budget of (\$[\d.]+) for one attempt is used up/, "the reviewer used up its own budget of $1").replace(/^the agent did not finish in ([\d.]+) minutes/, "the reviewer used up its own $1 minutes");
const some = (files: string[]) => `${files.slice(0, 40).join(", ")}${files.length > 40 ? ` and ${files.length - 40} more` : ""}`;
/** Which changed files the reviewer says that it read. Only its word, but only about files that are in the change. */
function saidRead(body: Body, i: Case): (file: string) => boolean {
  const path = i.product.components[i.component]!.path, said = new Set((Array.isArray(body.read) ? body.read : []).filter((x) => typeof x === "string").flatMap((x) => { const short = plainPath(x); return [short, `${path}/${short}`]; }));
  return (file) => said.has(file);
}
const plainPath = (x: string) => x.trim().replace(/^\/work\/[^/]+\//, "").replace(/^\.\//, "");
/** What a review did not cover. Only what had to be read counts. The changed files come from the patch. Which of them were read is only the reviewer's word. */
export function openOf(body: Body, i: Case): { left: string[]; text: string; notes: string } {
  const r = listOf(i), files = [...r.deep, ...r.normal], is = saidRead(body, i), read = files.filter(is), left = files.filter((f) => !is(f)), why = ownLimit(String(body.cut || "")) || (body.finished !== true ? "the reviewer did not say that it was done" : left.length ? "the reviewer left changed files out" : "");
  const light = r.light.filter((f) => !is(f)), notes = [...(r.known.length ? [`Read earlier in this run and the same since then: ${some(r.known)}.`] : []), ...(light.length ? [`Texts and styles that it did not read: ${some(light)}.`] : []), ...(r.none.length ? [`Nobody read these, because a program wrote them or they hold no text: ${some(r.none)}.`] : [])].join(" ");
  return { left, notes, text: why && `${why.slice(0, 600).replace(/\.$/, "")}. By its own word it read ${read.length} of ${files.length} changed files${r.known.length ? " that it had to read" : ""}${read.length ? `: ${some(read)}` : ""}. ${left.length ? `Not read: ${some(left)}` : "None is left, but it may have wanted to look further"}.` };
}
/** A second agent reads the finished change in a sandbox of its own. It sees the request and the plan, and nothing that the first agent said. */
export async function readChange(agent: Agent, i: Case, run: string, role: string, settings: Role): Promise<Reviewed> {
  const r = await agent.work(input(i, run, role, settings));
  try {
    const cut = String(r.body.cut ?? ""), findings = readFindings(r.body), list = listOf(i), read = [...list.deep, ...list.normal, ...list.light].filter(saidRead(r.body, i)), { text, notes } = openOf(r.body, i);
    if (cut && !findings.length && !read.length) throw new Error(cut);
    return { findings, cost_usd: r.cost_usd, evidence: r.evidence ?? [], cut, open: text, notes, read, finished: r.body.finished === true };
  } catch (e) { throw new AgentError((e as Error).message, r.cost_usd, r.evidence); }
}

/** The page and the costs know an unfinished review by these words. */
export const UNFINISHED = "The independent review is not finished";
const fileOf = (f: Finding) => plainPath(f.file);
const where = (f: Finding) => (f.file ? `${f.file}${f.line ? `:${f.line}` : ""}` : "");
/** The same lines on a newer main branch are the same change. */
const lines = (patch: string) => patch.split("\n").filter((l) => !/^(index |@@ )/.test(l)).join("\n");

/**
 * What the reviews of one component found out so far in a run. It is kept with the attempts, where no agent can change it. It only saves work:
 * without it, everything is read again. "told" is what the reviewers were told. When that changes, nothing of this counts any more.
 */
interface Known {
  told: string; /** The change that was reviewed last. */ change: string; files: Record<string, { hash: string; read: boolean }>;
  /** "by" is the check that proved it, "at" the last one that it stopped. */ proofs: { f: Finding; by: string; at: string }[]; remarks: { file: string; remark: Remark }[];
}
/** What was decided before a reviewer began. The same reviewer is asked again after a crash, and by then "Known" already holds its answer. */
interface Begun { reading: Reading; earlier: Known["remarks"]; }
/** Written down before the second round of a review begins, so that it begins at most once and the first one is not proven again. */
interface Rest { reading: Reading; verdicts: Verdict[]; log: string; }
const repairs = (list: { f: Finding; how: string }[]) => `Repair the change and add a test for it. If part of a test below passes today and describes the mistake, leave that part out.\n${list.map(({ f, how }, k) => `\n${k + 1}. ${f.title}${where(f) ? ` (${where(f)})` : ""}\n${f.why}\n${how}.\nThe test, for example in ${f.test!.path}:\n${f.test!.proof}`).join("\n")}`;

export const reviewCheck = (p: Parts, agent: Agent): Check => async (g) => {
  if (g.failed.length) return { pass: false, skipped: true, detail: `Not done yet, because the change goes back anyway: ${g.failed.join(", ")}` };
  const { base, patch } = g.artifact.body as { base: string; patch: string }, { id: role, settings } = g.reviewer!, run = g.key.split("/")[0]!, feature = g.feature as any;
  const request = [feature.title ?? "", ...(feature.acceptance ?? []).map((a: any) => a.text), ...(g.earlier.requirements ? ["", inWords(g.earlier.requirements.body)] : [])].join("\n");
  // The same change is read once in a run. After a failure, the next attempt asks again.
  const change = lines(patch), same = hashOf([run, g.component, change, request, g.task, settings]).slice(0, 24), memory = p.home.recall<{ by: string; n: number; failed: boolean }>(`review-${same}`);
  const n = !memory ? 1 : memory.failed && memory.by !== g.key ? memory.n + 1 : memory.n, first = !memory || n !== memory.n ? g.key : memory.by;
  const i: Case = { key: `${run}/review/${g.component}/${same}/${n}`, product: g.product, component: g.component!, base, patch, request, task: g.task, hosts: g.allow_hosts, stopped: g.stopped };
  const paid = (usd: number) => (first === g.key ? usd : 0), remember = (failed: boolean) => p.home.remember(`review-${same}`, { by: first, n, failed });
  const book = `reviews-${hashOf([run, g.component]).slice(0, 24)}`, told = hashOf([request, g.task, settings, g.key.match(/@\d+/)?.[0] ?? ""]), kept = p.home.recall<Known>(book), known: Known = kept?.told === told ? kept : { told, change: "", files: {}, proofs: [], remarks: [] };
  const restAt = `rest-${hashOf(i.key).slice(0, 24)}`; let rest = p.home.recall<Rest>(restAt);
  const halted = async () => { if (!(await g.stopped?.())) return false; for (const k of [g.key, `${g.key}/old`, ...(rest ? [restOf(g.key)] : [])]) await (await p.sandboxes.find(labelOf(`proof ${k}`)))?.close(); return true; };

  // What was proven before is tried first. That needs no model, and as long as it fails nobody has to read the rest.
  const accepted = (x: Known["proofs"][number]) => !!g.accepted_at?.some((k) => x.at === `${k}/${g.key.split("/").at(-1)}`), old = known.proofs.filter((x) => x.by !== g.key && !accepted(x)), asides: Remark[] = known.proofs.filter((x) => x.by !== g.key && accepted(x)).map(({ f }) => ({ title: f.title, text: `${where(f) ? `${where(f)}. ` : ""}${f.why} A person accepted this in an earlier version, so it was not tried again.` }));
  if (old.length && !(await halted())) {
    const { verdicts, log } = await prove(p, { ...i, key: `${g.key}/old` }, old.map((x) => x.f), "old"), still = old.filter((_, k) => verdicts[k]!.proved);
    if (still.length) {
      for (const x of still) x.at = g.key; p.home.remember(book, known);
      return { pass: false, detail: `${still.length === 1 ? "A problem that was proven in an earlier version is" : `${still.length} problems that were proven in an earlier version are`} still there. ${repairs(still.map((x) => ({ f: x.f, how: (verdicts[old.indexOf(x)] as { how: string }).how })))}`, remarks: [{ title: "No reviewer was asked", text: "Tests from an earlier review already show that the change is not ready. The rest is read after the repair." }], evidence: [p.home.save(g.key, "proofs.txt", log)] };
    }
    for (const [k, x] of old.entries()) { const v = verdicts[k]!; if (!v.proved && v.why !== REPAIRED) asides.push({ title: x.f.title, text: `${where(x.f) ? `${where(x.f)}. ` : ""}${x.f.why} This was proven in an earlier version. Now ${v.why}, so please look yourself whether it is repaired.` }); }
  }

  // A reviewer reads what is new, what changed, and what nobody has read yet. Deep files count as read only for exactly the change that was reviewed.
  const print = (part: string) => hashOf(lines(part)).slice(0, 24), start = `reading-${hashOf(i.key).slice(0, 24)}`;
  let begun = p.home.recall<Begun>(start);
  if (!begun) {
    const c = i.product.components[i.component]!; let reading = readingOf(patch, c, (file: string, part: string, depth: Depth) => { const was = known.files[file]; return !!was?.read && was.hash === print(part) && (depth !== "deep" || known.change === hashOf(change)); });
    // An earlier reviewer read it all and was still not done. So a list with nothing in it must not turn that into a finished review.
    if (!reading.deep.length && !reading.normal.length && (known.change === hashOf(change) || !reading.light.length)) reading = readingOf(patch, c);
    const again = new Set([...reading.deep, ...reading.normal, ...reading.light]); begun = { reading, earlier: known.remarks.filter((x) => !again.has(x.file) && !again.has(`${c.path}/${x.file}`)) }; p.home.remember(start, begun);
  }
  i.reading = begun.reading;
  let r: Reviewed;
  // The last try for a reviewer that began ends it, so that its cost is known and nothing of it stays open.
  const asked = async (i: Case): Promise<Reviewed> => {
    try { return await readChange(agent, i, run, role, settings); }
    catch (e) {
      if (!g.last || e instanceof NotYet || e instanceof AgentError || e instanceof AskPerson) throw e;
      return readChange({ work: async (x) => { const r = await agent.end?.(x, (e as Error).message); if (!r) throw e; return r; } }, i, run, role, settings);
    }
  };
  for (;;) {
    try { r = await asked(i); /* An unfinished review stays one. The next attempt with the same change asks again, as after a failure. */ remember(!!r.open); break; }
    catch (e) {
      if (e instanceof NotYet) throw e;
      // Nothing was read yet, so the factory first tries to get the reviewer started. That must not hold up the work for ever.
      const known = e instanceof AgentError; if (!known && !(e instanceof AskPerson) && !g.last) throw e;
      remember(true);
      // Nobody is blocked by a reviewer that is away, and nobody is told that it looked.
      // One that used up its limits did run. It only saved nothing that can be used.
      const said = (e as Error).message, own = ownLimit(said);
      return { pass: false, warn: true, detail: own === said ? `The independent review did not happen: ${said}` : `The independent review brought no result: it was started, but ${own}, and it had saved nothing that can be used`, cost_usd: paid(known ? e.cost_usd : 0), ...(known && e.unknown && first === g.key ? { cost_unknown: true } : {}), evidence: known ? e.evidence : [] };
    }
  }
  p.crash?.(`review read ${g.key}`);
  // Nobody will repair anything now. What the reviewer found is kept as it is, and a sandbox that an earlier try left is closed.
  let halt = await halted(); if (halt) { r.open ||= `${STOPPED}. What the reviewer found was not tried.`; }
  const tried = async (key: string, findings: Finding[]) => (halt ? { verdicts: findings.map((): Verdict => ({ proved: false, why: STOPPED })), log: "" } : prove(p, { ...i, key }, findings));
  let { verdicts, log } = rest ?? await tried(g.key, r.findings), unknown = false;
  // Its own limit cut it off and files are left. A change that goes back anyway is read after the repair.
  if (!rest && !halt && g.rest && ownLimit(r.cut) !== r.cut && !r.findings.some((f, k) => stops(f, verdicts[k]!))) {
    const was = begun.reading, left = (files: string[]) => files.filter((f) => !r.read.includes(f)), reading: Reading = { deep: left(was.deep), normal: left(was.normal), light: left(was.light), none: was.none, known: [...was.known, ...r.read] };
    if (reading.deep.length + reading.normal.length) { if (g.rest === true) { rest = { reading, verdicts, log }; p.home.remember(restAt, rest); p.crash?.(`rest begun ${g.key}`); } else r.open += ` There was no second round, because ${g.rest}.`; }
  }
  if (rest) {
    // Its money is not set aside any more, for example after a fault in the middle of it. Then it is ended like one that a person stopped, and what it saved counts.
    const over = !halt && g.rest !== true, j: Case = { ...i, key: restOf(i.key), reading: rest.reading, found: r.findings.map((f) => `${f.title}${where(f) ? ` (${where(f)})` : ""}`), ...(over ? { stopped: async () => true } : {}) }, ending = `the second round was ended, because ${g.rest}`;
    let s: Reviewed | null = null;
    try { s = await asked(j); }
    catch (e) {
      const known = e instanceof AgentError; if (!known && (e instanceof NotYet || (!(e instanceof AskPerson) && !g.last))) throw e;
      const said = (e as Error).message, own = ownLimit(said); unknown = known && e.unknown;
      r = { ...r, open: `${r.open} ${over && said.startsWith(STOPPED) ? `${ending[0]!.toUpperCase()}${ending.slice(1)}` : `A second round for the rest ${own === said && !(known && e.cost_usd) ? "did not happen" : "brought no result"}: ${own.slice(0, 600).replace(/\.$/, "")}`}.`, ...(known ? { cost_usd: r.cost_usd + e.cost_usd, evidence: [...r.evidence, ...e.evidence] } : {}) };
    }
    p.crash?.(`rest read ${g.key}`); halt ||= await halted();
    if (s) {
      // A repeat counts only if it brings the proof that the first one lacked.
      const at = (f: Finding) => `${plain(f.title)} ${fileOf(f)}:${f.line}`, twin = (f: Finding) => r.findings.findIndex((x) => at(x) === at(f)), fresh = s.findings.filter((f) => !verdicts[twin(f)]?.proved), more = await tried(restOf(g.key), fresh), findings = [...r.findings];
      verdicts = [...verdicts]; log += more.log;
      for (const [n, f] of fresh.entries()) { const v = more.verdicts[n]!, k = twin(f); if (k < 0) { findings.push(f); verdicts.push(v); } else if (v.proved) { findings[k] = f; verdicts[k] = v; } }
      const read = [...r.read, ...s.read], { text, notes } = openOf({ read, finished: s.finished, cut: over && s.cut.startsWith(STOPPED) ? ending : s.cut }, i);
      r = { ...s, findings, read, notes, open: text && `${text} Two rounds ran, and there is no third.`, cost_usd: r.cost_usd + s.cost_usd, evidence: [...r.evidence, ...s.evidence] };
    }
    remember(!!r.open);
  }
  const evidence = [...r.evidence, p.home.save(g.key, "review.json", JSON.stringify({ model: settings.model, ...(r.open ? { unfinished: r.open } : {}), findings: r.findings.map((f, k) => ({ ...f, verdict: verdicts[k], stops: stops(f, verdicts[k]!) })) }, null, 2)), ...(log ? [p.home.save(g.key, "proofs.txt", log)] : [])];
  const proved = r.findings.flatMap((f, k) => { const v = verdicts[k]!; return v.proved && stops(f, v) ? [{ f, how: v.how }] : []; });
  const noted = r.findings.flatMap((f, k) => { const v = verdicts[k]!; const at = `${where(f) ? `${where(f)}. ` : ""}${f.why}`;
    return stops(f, v) ? [] : [{ file: fileOf(f), remark: (v.proved ? { title: f.title, text: `${at} ${v.how}.`, proven: true } : { title: f.title, text: `${at} Not proven: ${v.why}.` }) as Remark }]; }).sort((a, b) => Number(b.remark.proven ?? false) - Number(a.remark.proven ?? false));
  const remarks = noted.map((x) => x.remark);
  const rare = remarks.filter((r) => r.proven).length, found = remarks.length ? `${remarks.length === 1 ? "One remark" : `${remarks.length} remarks`}, ${rare ? `${rare === remarks.length ? "all" : rare} proven but rare` : "nothing proven"}` : "It found nothing";
  const detail = proved.length
    ? `A second agent read the change and proved ${proved.length === 1 ? "a problem" : `${proved.length} problems`} with a test that fails. ${repairs(proved)}`
    : r.open ? `${UNFINISHED}: ${r.open} ${remarks.length ? `So far: ${found}` : "So far it found nothing"}${r.notes ? `. ${r.notes}` : ""}` : `Read by ${settings.model}${rest ? " in two rounds" : ""}. ${found}${r.notes ? `. ${r.notes}` : ""}`;
  // Without a proven problem it is a warning, never a pass. With one, the builder gets only the problem, and a person also sees what is missing.
  if (r.open && proved.length) remarks.push({ title: UNFINISHED, text: `It stopped early: ${r.open}` });
  // What was read before is not read again, so what was noted about it then must not get lost.
  const earlier = begun.earlier.filter((x) => !noted.some((y) => y.remark.title === x.remark.title)); remarks.push(...asides, ...earlier.map(({ remark }) => ({ ...remark, text: `From the review of an earlier version. ${remark.text}` })));
  if (!halt) {
    const list = begun.reading, before = new Set(list.known), files = Object.fromEntries([...partsOf(patch)].map(([f, { part }]) => [f, { hash: print(part), read: before.has(f) || r.read.includes(f) }]));
    p.home.remember(book, { told, change: hashOf(change), files, proofs: [...known.proofs.filter((x) => x.by !== g.key && !accepted(x)), ...proved.map(({ f }) => ({ f, by: g.key, at: g.key }))], remarks: [...noted, ...earlier] } satisfies Known);
  }
  return { pass: !proved.length && !r.open, ...(proved.length || !r.open ? {} : { warn: true }), detail, remarks, cost_usd: paid(r.cost_usd), ...(unknown && first === g.key ? { cost_unknown: true } : {}), evidence };
};
