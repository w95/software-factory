import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { readPlan } from "../engine/checks.ts";
import { AskPerson, type AgentInput, type Body, type Check, type Component, type Evidence, type Remark } from "../engine/types.ts";
import { FILE, LIMITS, statesOf } from "../quality/design.mjs";
import { sandboxEnv } from "./checks.ts";
import { HARNESS } from "./harness.ts";
import { startProduct } from "./hidden.ts";
import type { Home } from "./home.ts";
import { installed, PackageError } from "./packages.ts";
import { folder, labelOf, place, quote, type Parts } from "./runner.ts";
import { ended, within, type Box } from "./sandbox.ts";

type Files = Record<string, string>;
interface State { id: string; title: string; screen: string; when: string; covers?: string[]; size?: string; prototype: string; shows: string[]; product: { steps?: object[]; manual?: string }; }
interface Seen { id: string; problem?: string | null; missing?: string[]; errors?: string[]; outside?: string[]; lost?: string[]; address?: string; text?: string; axe?: { id: string; impact: string; help: string; places: number }[]; }
/** What the factory adds to a design, so that its hash covers the exact files. They are one file of evidence, because the page reads whole logs. */
export type Prototype = { sha256: string; path: string; files: { name: string; sha256: string }[]; /** What was there and could not be taken. */ left_out?: string[] };

/** Read here and put into each sandbox, so it always fits this engine. The image only holds the browser. */
const SCRIPT = readFileSync(path.join(import.meta.dirname, "browser.mjs"), "utf8"), PICTURES = "/tmp/pictures";
const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex"), states = (d: Body) => statesOf(d) as State[];

/** Takes the files that the designer left. What cannot be taken is named, and the check "design-valid" sends it back. */
export async function collectPrototype(box: Box, home: Home, key: string, hide: string[]): Promise<{ prototype: Prototype; evidence: Evidence }> {
  await box.write({ "/task/browser.mjs": SCRIPT });
  const r = await box.run("node /task/browser.mjs collect /task/out/prototype /task/prototype.json", { seconds: 120 }); if (r.code !== 0) throw new Error(`the files of the prototype could not be read: ${r.output.slice(0, 300)}`);
  const found = JSON.parse((await box.read("/task/prototype.json"))!) as { files: Files; other: string[]; large: boolean }, left_out = found.other.map((n) => `${n} is not a text file with the ending .html, .css, .js, .svg or .json. Put pictures into the files as data: addresses`), taken: Files = {};
  for (const [n, text] of Object.entries(found.files)) if (FILE.test(n) && n.length <= 200) taken[n] = text; else left_out.push(`${n} is not a usable name. Use letters, numbers, dots, hyphens and folders`);
  if (Object.keys(taken).length > LIMITS.files) left_out.push(`there are ${Object.keys(taken).length} files, and ${LIMITS.files} are allowed`);
  if (found.large || Object.values(taken).reduce((a, t) => a + Buffer.byteLength(t), 0) > LIMITS.bytes) { left_out.push(`the files are larger than ${LIMITS.bytes / 1024 / 1024} MB together`); for (const n of Object.keys(taken)) delete taken[n]; }
  // A key in a file would be blanked while it is saved, so the fingerprints are those of what was really kept.
  const text = home.blank(JSON.stringify(taken), hide), evidence = home.save(key, "prototype.json", text), kept = JSON.parse(text) as Files;
  return { evidence, prototype: { sha256: evidence.sha256, path: evidence.path, files: Object.entries(kept).map(([name, t]) => ({ name, sha256: sha(t) })), ...(left_out.length ? { left_out: left_out.slice(0, 20) } : {}) } };
}
/** The files behind a design, exactly those that its hash covers. Anything else is an error, and an error is never a pass. */
export function prototypeFiles(home: Home, design: Body): Files {
  const p = design.prototype as Prototype | undefined, no = (why: string) => new AskPerson(`the files of the prototype ${why}, so nobody can say what was approved`);
  if (!p || typeof p.path !== "string") throw no("are not named");
  const file = home.at(p.path); if (!file.startsWith(home.at("evidence") + path.sep) || !existsSync(file)) throw no("are missing");
  const text = readFileSync(file, "utf8"); if (sha(text) !== p.sha256) throw no("were changed");
  const files = JSON.parse(text) as Files; if (Object.keys(files).length !== p.files.length || !p.files.every((f) => FILE.test(f.name) && typeof files[f.name] === "string" && sha(files[f.name]!) === f.sha256)) throw no("do not fit the design");
  return files;
}
export async function writeFiles(box: Box, dir: string, files: Files) {
  const dirs = [...new Set([dir, ...Object.keys(files).map((n) => path.posix.dirname(`${dir}/${n}`))])];
  const r = await box.run(`mkdir -p ${dirs.map(quote).join(" ")}`); if (r.code !== 0) throw new Error(`could not make the folders of the prototype: ${r.output.slice(0, 300)}`);
  if (Object.keys(files).length) await box.write(Object.fromEntries(Object.entries(files).map(([n, t]) => [`${dir}/${n}`, t])));
}
/** Serves the files of a prototype for a preview. A few lines of the same script, so the harness's image is enough. */
export async function servePrototype(box: Box, files: Files, port: number) {
  await writeFiles(box, "/task/prototype", files); await box.write({ "/task/browser.mjs": SCRIPT });
  await box.start(`node /task/browser.mjs serve /task/prototype ${port} 0.0.0.0`, {});
}

/** The settings that differ when people look at the product: with them it has its scripts and styles. */
const forEyes = (c: Component) => Object.fromEntries(Object.entries(c.preview?.env ?? {}).map(([k, v]) => [k, v.replaceAll("{address}", `http://127.0.0.1:${c.start!.port}`)]));
/** Tools for an agent that designs or builds screens: it starts the product as the factory does, and looks at it as the checks do. */
export function lookingTools(i: AgentInput, component: string | null, home: Home): { files: Files; folders: Record<string, Files> } {
  const design = i.earlier.design?.body, c = component ? i.product.components[component]! : null, drawing = i.output === "design"; if (!drawing && !design) return { files: {}, folders: {} };
  const files: Files = {}, folders: Record<string, Files> = design ? { "/task/design": prototypeFiles(home, design) } : {};
  if (drawing && i.previous?.body.prototype) folders["/task/out/prototype"] = prototypeFiles(home, i.previous.body);
  if (!drawing && !component) return { files, folders };
  if (design) files["/task/design.json"] = JSON.stringify(design, null, 2);
  files["/task/browser.mjs"] = SCRIPT; files["/task/values.json"] = JSON.stringify(c?.start?.values ?? {});
  files["/task/look"] = `case "$1" in
  prototype) exec node /task/browser.mjs prototype /task/out/result.json /task/out/prototype ${PICTURES} ;;
${c?.start ? `  product) shift; exec node /task/browser.mjs product ${drawing ? "/task/out/result.json" : "/task/design.json"} http://127.0.0.1:${c.start.port} /task/values.json ${PICTURES} "$@" ;;\n` : ""}  *) exec node /task/browser.mjs look "$@" ;;
esac
`;
  // A copy, so that nothing the running product writes gets into the change, and each start begins with nothing.
  if (c?.start) files["/task/start"] = `[ ! -e /tmp/product.pid ] || kill -- "-$(cat /tmp/product.pid)" 2>/dev/null; sleep 0.5
rm -rf /tmp/product; cp -a /work/${component} /tmp/product && cd ${quote(`/tmp/product${c.path === "." ? "" : `/${c.path}`}`)} || exit 1
${Object.entries(forEyes(c)).map(([k, v]) => `export ${k}=${quote(v)}\n`).join("")}cat > /tmp/product.sh <<'THE_END_OF_IT'
set -e
${c.start.command}
THE_END_OF_IT
setsid sh /tmp/product.sh > /tmp/product.log 2>&1 & echo $! > /tmp/product.pid
end=$(( $(date +%s) + ${c.start.seconds} ))
while [ "$(date +%s)" -lt "$end" ]; do
  [ "$(curl -s --noproxy '*' -o /dev/null -m 5 -w '%{http_code}' ${quote(`http://127.0.0.1:${c.start.port}${c.start.ready}`)})" = 200 ] && { echo "The product runs at http://127.0.0.1:${c.start.port}"; exit 0; }
  sleep 0.5
done
echo "It does not answer:"; tail -c 1500 /tmp/product.log; exit 1
`;
  return { files, folders };
}

async function needBrowser(box: Box, image: string) {
  if ((await box.run("[ -e /opt/browser/node_modules/playwright-core ] && [ -x /usr/bin/chromium ]")).code !== 0) throw new AskPerson(`the image ${image} has no browser, so no screen could be looked at. Build it again on ${HARNESS["claude-code"]!.image}`);
}
/** Runs the script and takes the pictures. "hung" says why it was ended: each step in it gives up after seconds, so only what it looks at can hold it up. If it broke in another way, nothing was checked. */
async function look(box: Box, home: Home, key: string, command: string, all: State[], name: string, seconds: number): Promise<{ states: Seen[]; flows: Seen[]; evidence: Evidence[]; hung?: string }> {
  const r = await box.run(within(seconds, `node /task/browser.mjs ${command}`), { seconds: seconds + 60, env: { HOME: "/tmp" } });
  if (r.code === 124 || r.code === 137) return { states: [], flows: [], evidence: [], hung: ended(r.code, seconds) };
  const text = await box.read(`${PICTURES}/result.json`);
  if (r.code !== 0 || !text) throw new Error(`the screens could not be looked at: ${r.output.slice(-600)}`);
  const found = JSON.parse(text) as { states: Seen[]; flows?: Seen[] }, evidence: Evidence[] = [];
  for (const s of all) {
    const png = await box.bytes(`${PICTURES}/${s.id}.png`); if (!png) continue;
    if (png.length > 1024 * 1024 || png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") throw new Error(`the picture of ${s.id} is not a picture of at most 1 MB`);
    evidence.push(home.save(key, `${name}-${s.id}.png`, png));
  }
  evidence.push(home.save(key, "screens.json", JSON.stringify(found, null, 2)));
  return { states: found.states, flows: found.flows ?? [], evidence };
}
const said = (words: string[]) => words.map((w) => `"${w}"`).join(", ");

/** Opens the prototype in a sandbox without any network: each state by its address, and each way through it. */
export const prototypeCheck = (p: Parts): Check => async (g) => {
  if (g.failed.length) return { pass: false, skipped: true, detail: "Not tried, because the design goes back anyway" };
  const all = states(g.artifact.body), files = prototypeFiles(p.home, g.artifact.body); if (!all.length) return { pass: true, detail: "This design has no screen" };
  const label = labelOf(`prototype ${g.key}`), image = HARNESS["claude-code"]!.image; await (await p.sandboxes.find(label))?.close();
  const box = await p.sandboxes.create(label, { image, seconds: 1800, gateway: null, hosts: [] });
  try {
    await needBrowser(box, image); await writeFiles(box, "/task/prototype", files); await box.write({ "/task/browser.mjs": SCRIPT, "/task/design.json": JSON.stringify(g.artifact.body) });
    const { states: found, flows, evidence, hung } = await look(box, p.home, g.key, `prototype /task/design.json /task/prototype ${PICTURES}`, all, "approved", 1200), wrong: string[] = [];
    if (hung) return { pass: false, detail: `Opening the states of the prototype ${hung}. Look for a script in it that never ends` };
    for (const s of [...all, ...((g.artifact.body.flows ?? []) as { id: string; title: string }[])]) {
      const r = [...found, ...flows].find((x) => x.id === s.id); if (!r) throw new Error(`nobody looked at ${s.id}`);
      const bad = [r.problem, r.missing?.length ? `these words are not visible: ${said(r.missing)}` : "", r.errors?.length ? `its script failed: ${r.errors.join("; ")}` : "", r.outside?.length ? `it asks for another address: ${r.outside.join(", ")}` : "", r.lost?.length ? `these files are missing: ${r.lost.join(", ")}` : ""].filter(Boolean);
      if (bad.length) wrong.push(`- ${s.id} (${s.title}): ${bad.join(". ")}`);
      if (!wrong.length && "shows" in s && !evidence.some((e) => e.name === `approved-${s.id}.png`)) throw new Error(`there is no picture of ${s.id}`);
    }
    const axe = new Map<string, { text: string; at: string[] }>(); for (const s of found) for (const a of s.axe ?? []) { const x = axe.get(a.id) ?? { text: `${a.help} (${a.impact})`, at: [] }; x.at.push(`${s.id}${a.places > 1 ? `, ${a.places} places` : ""}`); axe.set(a.id, x); }
    const remarks: Remark[] = axe.size ? [{ title: `Accessibility: a program found ${axe.size === 1 ? "one thing" : `${axe.size} things`} in the prototype`, text: `The product may have the same already.\n\n${[...axe.values()].map((x) => `${x.text}. In: ${x.at.join("; ")}.`).join("\n\n")}` }] : [];
    if (wrong.length) return { pass: false, detail: `The prototype does not do what the design says:\n${wrong.join("\n").slice(0, 5000)}\nTry it with "sh /task/look prototype" before you finish.`, remarks, evidence };
    return { pass: true, detail: `${all.length} ${all.length === 1 ? "state opens" : "states open"} and ${flows.length} ${flows.length === 1 ? "way through them works" : "ways through them work"}. A program cannot judge how it looks`, remarks, evidence };
  } finally { await box.close(); }
};

/**
 * Goes to each approved state in the changed product, as a person would, and takes the same pictures. It can say that a state cannot be
 * reached or lacks its words. Whether it looks as approved is for a person, who sees both pictures side by side. Nothing in a design is hidden.
 */
export const designMatch = (p: Parts): Check => async (g) => {
  const design = g.earlier.design?.body; if (!design) return { pass: true, skipped: true, detail: "There is no approved design in this run" };
  const all = states(design), able = all.filter((s) => s.product.steps), id = g.component!, c = g.product.components[id]!, rule = c.start, image = c.image || HARNESS["claude-code"]!.image;
  prototypeFiles(p.home, design);
  const manual: Remark[] = all.filter((s) => s.product.manual).map((s) => ({ title: `Please check "${s.title}" yourself`, text: `${s.screen}. When: ${s.when}.\n\n${s.product.manual}`, state: s.id }));
  if (!able.length) return { pass: true, detail: all.length ? "No program can get to the states of this design" : "This design has no screen", remarks: manual };
  if (Object.keys(g.product.components).length > 1) throw new AskPerson("looking at several components together needs the shared test environment, which comes later");
  if (!rule) throw new AskPerson(`the product file does not say how to start ${id}`);
  const { base, patch } = g.artifact.body as { base: string; patch: string }, label = labelOf(`design ${g.key}`); await (await p.sandboxes.find(label))?.close();
  let packages; try { packages = await installed(p, id, c, base, patch); } catch (e) { if (e instanceof PackageError) return { pass: false, detail: `not run, because the packages cannot be installed. ${e.message}` }; throw e; }
  const box = await p.sandboxes.create(label, { image, seconds: 1800, gateway: null, hosts: [] });
  try {
    await needBrowser(box, image); await place(box, p.repos, id, c, base, patch, packages);
    const env = { ...sandboxEnv(c), ...forEyes(c) }, at = folder(id, c);
    if (c.commands.setup) { const s = await box.run(`cd ${quote(at)} && ${within(600, c.commands.setup)}`, { env, seconds: 660 }); if (s.code !== 0) return { pass: false, detail: `setup ${ended(s.code, 600)}: ${s.output.slice(-1500)}` }; }
    const trouble = await startProduct(box, at, rule, env); if (trouble) return { pass: false, detail: `the product does not start. ${trouble}` };
    await box.write({ "/task/browser.mjs": SCRIPT, "/task/design.json": JSON.stringify(design), "/task/values.json": JSON.stringify(rule.values) });
    const { states: found, evidence, hung } = await look(box, p.home, g.key, `product /task/design.json http://127.0.0.1:${rule.port} /task/values.json ${PICTURES}`, able, "built", 1200), wrong: string[] = [], remarks: Remark[] = [];
    if (hung) return { pass: false, detail: `Looking at the approved states in the product ${hung}. Look for a page or a script that never ends`, remarks: manual };
    for (const s of able) {
      const r = found.find((x) => x.id === s.id); if (!r) throw new Error(`nobody looked at ${s.id}`);
      const bad = r.problem ? `not reached. ${r.problem}` : r.missing?.length ? `reached, but these words are not visible: ${said(r.missing)}` : "", there = bad && r.text !== undefined ? `. The page ${r.address} showed: ${r.text || "nothing"}` : "";
      if (bad) { wrong.push(`- ${s.id} (${s.screen}: ${s.title}): ${bad}${there}`); remarks.push({ title: `"${s.title}" is not as approved`, text: `${bad}${there}`, state: s.id }); }
      else if (!evidence.some((e) => e.name === `built-${s.id}.png`)) throw new Error(`there is no picture of ${s.id}`);
      if (r.errors?.length) remarks.push({ title: `A script failed on "${s.title}"`, text: r.errors.join("\n"), state: s.id });
    }
    remarks.push(...manual); const count = `${able.length - wrong.length} of ${able.length} approved states`;
    if (!wrong.length) return { pass: true, detail: `${count} were reached and show their words. A program cannot judge how they look, so please compare the pictures`, remarks, evidence };
    const phases = g.earlier.plan ? readPlan(g.product, g.earlier.plan).phases.length : 1, now = Number(g.key.match(/@(\d+)/)?.[1] ?? 1);
    if (now < phases) return { pass: false, warn: true, detail: `This is phase ${now} of ${phases}. Only ${count} are there`, remarks, evidence };
    return { pass: false, detail: `The product does not have every approved state yet:\n${wrong.join("\n").slice(0, 5000)}\nThe design is in /task/design/, and "sh /task/start" and "sh /task/look product" show you the same.`, remarks, evidence };
  } finally { await box.close(); }
};
