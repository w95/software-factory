import { typeOf } from "../faults/clean.ts";
import { readPlan } from "../engine/checks.ts";
import { AskPerson, type AgentInput, type Artifact, type Body, type Check, type Component, type GateInput, type Product, type Remark } from "../engine/types.ts";
import { sandboxEnv, TESTS } from "./checks.ts";
import { HARNESS } from "./harness.ts";
import { installed, PackageError } from "./packages.ts";
import { controlAndProof, runTest, usablePath } from "./proof.ts";
import { folder, labelOf, place, quote, type Parts } from "./runner.ts";
import { ended, orNull, within, type Box } from "./sandbox.ts";

export interface FaultTest { path: string; control: string; proof: string; }
export interface Diagnosis { cause: string; where: { component: string; file: string; quote: string }; who: string; test: FaultTest; }

/** The agent that gets the report of a live fault and plans its repair. */
export const looksForFault = (i: Pick<AgentInput, "output" | "feature">) => i.output === "plan" && !!(i.feature as any).fault;
/** The test of a diagnosis, if it has one. */
export const testOf = (a: Artifact | null | undefined): FaultTest | null => { const t = (a?.body as any)?.diagnosis?.test; return t && [t.path, t.control, t.proof].every((x) => typeof x === "string") ? { path: t.path, control: t.control, proof: t.proof } : null; };
/** The agent leaves its tests as files, so what it tried is what the factory gets. */
export async function attachDiagnosis(body: Body, box: Pick<Box, "read">) {
  const d = body.diagnosis as any; if (!d || typeof d !== "object" || Array.isArray(d)) return;
  const read = async (what: string) => (await box.read(`/task/out/1.${what}`).catch(orNull)) ?? "";
  d.test = { path: String(d.test?.path ?? ""), control: await read("control"), proof: await read("proof") };
}

/** Reads the answer strictly. The words of a model are never taken for granted. */
export function readDiagnosis(product: Product, artifact: Artifact): { found: Diagnosis | null; problems: string[] } {
  const d = (artifact.body as any).diagnosis, problems: string[] = [], { phases } = readPlan(product, artifact), ids = Object.keys(product.components);
  if (!d || typeof d !== "object") return { found: null, problems: ['the plan has no "diagnosis"'] };
  const text = (v: unknown, name: string, max: number) => { if (typeof v !== "string" || !v.trim()) problems.push(`diagnosis.${name} is missing`); else if (v.length > max) problems.push(`diagnosis.${name} is longer than ${max} characters`); return String(v ?? "").trim(); };
  const component = d.where?.component ?? (ids.length === 1 ? ids[0] : ""), c = product.components[component];
  const cause = text(d.cause, "cause", 3000), who = text(d.who, "who", 1000), said = text(d.where?.file, "where.file", 300), words = text(d.where?.quote, "where.quote", 600);
  const inside = (p: string) => { const at = c ? folder(component, c) : ""; return p.startsWith(`${at}/`) ? p.slice(at.length + 1) : p.replace(/^\.\//, ""); };
  if (!c) problems.push(`diagnosis.where.component must be one of ${ids.join(", ")}`);
  if (said && !usablePath(inside(said))) problems.push("diagnosis.where.file must be a path from the folder of the component");
  if (words && words.length < 8) problems.push("diagnosis.where.quote must be at least 8 characters long");
  const test = testOf(artifact) ?? { path: "", control: "", proof: "" }, path = inside(test.path);
  if (!usablePath(path) || !TESTS.test(path)) problems.push("diagnosis.test.path must be a new test file, as a path from the folder of the component, in a folder or with a name that tests have");
  for (const k of ["control", "proof"] as const) if (!test[k].trim()) problems.push(`/task/out/1.${k} is missing`); else if (test[k].length > 30_000) problems.push(`/task/out/1.${k} is too long`);
  // A test runs in one component. With several phases the first one would have to pass it before the last one repaired anything.
  if (phases.length > 1) problems.push("the repair of a fault is one phase");
  // Its agent read words of strangers. So it cannot even ask a person to open a way out.
  if (phases.some((x) => x.changes.some((y) => y.hosts?.length))) problems.push("a repair cannot ask for internet addresses");
  if (c && !phases[0]?.changes.some((x) => x.component === component)) problems.push(`the plan does not change ${component}, where the fault is`);
  return { found: problems.length ? null : { cause, who, where: { component, file: inside(said), quote: words }, test: { ...test, path } }, problems };
}

/**
 * Did this exception come out of a test? An expectation that failed has a name of its own, and a source line in the output can hold the
 * name without anything having gone wrong. So only the places count where a test program reports an exception.
 */
export function raised(output: string, type: string): boolean {
  const name = `(?:[\\w$]+(?:\\.|::|\\\\))*${type.split(/\.|::|\\/).at(-1)!.replace(/\$/g, "\\$")}`, is = (p: string) => new RegExp(p, "m").test(output);
  if (is(`^E {2,}${name}(?::|\\s*$)`) || is(`^\\S+:\\d+: ${name}\\s*$`) || is(`^(?:FAILED|ERROR) \\S+ - ${name}(?::|\\s*$)`)) return true;
  // pytest marks its own lines, and everything else there can be source code.
  return !/^E {2,}\S/m.test(output) && (is(`^\\s*${name}(?: \\[[\\w.-]+\\])?(?::|\\s*$)`) || is(`^\\s*name: ['"]${name}['"]`) || is(`^\\s*(?:Caused by:|Uncaught|Unhandled|error:|Exception in thread "[^"]*") ${name}(?::|\\s|$)`));
}

const squeezed = (t: string) => t.replace(/\s+/g, " ").trim();
/**
 * Opens a new sandbox that no agent has touched, without any way out, and puts the code in it. A string says why it is not usable.
 * Without a patch this is the main branch as it is. If that cannot even be prepared, no other plan helps, so a person is asked.
 */
async function fresh<T>(p: Parts, g: GateInput, what: string, id: string, c: Component, base: string, patch: string | null, use: (box: Box, env: Record<string, string>) => Promise<T>): Promise<T | string> {
  const label = labelOf(`${what} ${g.key}`); await (await p.sandboxes.find(label))?.close();
  const unusable = (why: string) => { if (patch === null) throw new AskPerson(`the main branch of ${id} cannot be prepared for a test: ${why}`); return why; };
  let packages; try { packages = await installed(p, id, c, base, patch); } catch (e) { if (e instanceof PackageError) return unusable(`not run, because the packages cannot be installed. ${e.message}`); throw e; }
  const box = await p.sandboxes.create(label, { image: c.image || HARNESS["claude-code"]!.image, seconds: 1800, gateway: null, hosts: g.allow_hosts });
  try {
    await place(box, p.repos, id, c, base, patch, packages); const env = sandboxEnv(c);
    if (c.commands.setup) { const s = await box.run(`cd ${quote(folder(id, c))} && ${within(600, c.commands.setup)}`, { env, seconds: 660 }); if (s.code !== 0) return unusable(`setup ${ended(s.code, 600)}: ${s.output.slice(-1500)}`); }
    return await use(box, env);
  } finally { await box.close(); }
}
const faultOf = (g: GateInput) => { const f = g.feature.fault as any, type = typeOf(f?.type); if (!type) throw new AskPerson("this run does not say which fault it repairs"); return { type }; };

const needsProof = (c: Component, id: string) => { if (!c.commands.proof) throw new AskPerson(`the product file has no "proof" command for ${id}`); };

/** Always the same words, so a second try that ends here asks a person. Nobody builds on a guess. */
export const UNSURE = "No test repeats this fault yet. A repair without one would be a guess";
/**
 * Does the test repeat the live fault on the main branch? The control passes, the proof fails twice, and what comes out is the exception
 * that the live system reported. Only then a person is asked about the repair.
 */
export const repeatsFault = (p: Parts): Check => async (g) => {
  const { type } = faultOf(g), d = (g.artifact.body as any).diagnosis;
  if (g.failed.length) return { pass: false, skipped: true, detail: `Not tried, because the plan goes back anyway: ${g.failed.join(", ")}` };
  if (d && d.sure !== true) return { pass: false, detail: UNSURE, remarks: [{ title: "What the agent found out", text: String(d.cause ?? "").slice(0, 3000) || "Nothing" }] };
  const { found, problems } = readDiagnosis(g.product, g.artifact); if (!found) return { pass: false, detail: problems.join("; ") };
  const { component: id, file, quote: words } = found.where, c = g.product.components[id]!, base = await p.repos.head(c);
  needsProof(c, id);
  let log = `commit ${base}\nexception ${type}\n`;
  const r = await fresh(p, g, "fault", id, c, base, null, async (box, env) => {
    const source = await box.read(`${folder(id, c)}/${file}`).catch(orNull);
    if (source === null) return `${file} does not exist in ${id}`;
    if (!squeezed(source).includes(squeezed(words))) return `${file} does not hold the words that diagnosis.where.quote names`;
    if ((await box.run(`cd ${quote(folder(id, c))} && test -e ${quote(found.test.path)}`)).code === 0) return `${found.test.path} exists already. Choose a new name for the test`;
    const shown = await controlAndProof(async (which) => { const t = await runTest(box, id, c, env, { path: found.test.path, text: found.test[which] }, type); log += `\n=== the ${which}: exit ${t.code}\n${t.output.slice(-6000)}\n`; return t; }, true);
    if (!shown.shown) return `the test does not repeat the fault: ${shown.why}\n${log.slice(-2000)}`;
    return shown.outputs.every((o) => raised(o, type)) ? null : `the test fails, but not with ${type}, which the live system reported. Let the exception come out of the test, and do not turn it into another failure:\n${shown.outputs[0]!.slice(-2000)}`;
  });
  const evidence = [p.home.save(g.key, "fault.txt", log)];
  if (r !== null) return { pass: false, detail: r, evidence };
  const remarks: Remark[] = /(^|\W)(AssertionError|AssertionFailedError|Error|Exception)$/.test(type) ? [{ title: `${type} is a very common name`, text: "Nearly every test that fails ends with it, so it says little here. Read whether the test really shows this fault." }] : [];
  return { pass: true, detail: `On commit ${base.slice(0, 7)} the control passes, and the proof fails twice with ${type}`, evidence, remarks };
};

/** Puts the approved test in place as the factory keeps it, whatever the change made of it, and needs it to pass. */
export const faultGone = (p: Parts): Check => async (g) => {
  const { type } = faultOf(g), { found } = g.earlier.plan ? readDiagnosis(g.product, g.earlier.plan) : { found: null };
  if (!found) throw new AskPerson("there is no approved test that repeats the fault");
  const id = g.component!; if (id !== found.where.component) return { pass: true, detail: `The test of this fault belongs to ${found.where.component}` };
  const c = g.product.components[id]!, { base, patch } = g.artifact.body as { base: string; patch: string }, remarks: Remark[] = []; let log = ""; needsProof(c, id);
  const r = await fresh(p, g, "gone", id, c, base, patch, async (box, env) => {
    const own = await box.read(`${folder(id, c)}/${found.test.path}`).catch(orNull);
    if (own === null) remarks.push({ title: "The approved test is not in the change", text: `It passed here. But ${found.test.path} is missing, so nobody will notice if this fault comes back.` });
    const t = await runTest(box, id, c, env, { path: found.test.path, text: found.test.proof }); log = `version ${g.artifact.body.version}\ncommit ${base}\nexit ${t.code}\n\n${t.output}\n`;
    return t.outcome === "pass" ? null : `${t.outcome === "broken" ? "the approved test does not run with this change, so nothing shows that the fault is gone" : `the fault is still there. The approved test fails${raised(t.output, type) ? ` with ${type}, as before` : ""}`}. Repair the code and not the test, which is ${found.test.path}:\n${t.output.slice(-3000)}`;
  });
  return { pass: r === null, detail: r ?? "The approved test fails without this change and passes with it", remarks, evidence: log ? [p.home.save(g.key, "fault-gone.txt", log)] : [] };
};
