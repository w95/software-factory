import { mappedProduct, wrongIn } from "../engine/mapped.ts";
import { AgentError, STOPPED, type Check, type Component, type Evidence, type Remark } from "../engine/types.ts";
import { facts, placeIn } from "../quality/map.mjs";
import { PIPELINE, readsOf, sandboxEnv } from "./checks.ts";
import { HARNESS } from "./harness.ts";
import { installed, LISTS, LOCKS, PackageError, unpack } from "./packages.ts";
import { folder, labelOf, place, quote, type Parts } from "./runner.ts";
import { tally } from "./tally.ts";

/** Spaces and line breaks do not count, everything else does. */
const plain = (t: unknown) => String(t ?? "").replace(/\s+/g, " ").trim();
/** What says how a part of a product is built or started, besides the lists of packages. */
const BUILDS = [/(^|\/)([\w.-]+\.)?(Dockerfile|Containerfile)([.-][\w.-]+)?$/i, /(^|\/)(docker-)?compose[\w.-]*\.ya?ml$/i, /(^|\/)(go\.work|Procfile|Chart\.yaml|serverless\.ya?ml|pnpm-workspace\.yaml|deno\.jsonc?|Package\.swift|Podfile|build\.sbt|[\w.-]+\.(?:sln|fsproj|vbproj))$/];
const isManifest = (f: string) => LOCKS.test(f) || LISTS.test(f) || BUILDS.some((r) => r.test(f)) || PIPELINE.some((r) => r.test(f));
/** Texts for people can name a setting without reading it. */
const WORDS = /\.(mdx?|rst|txt|adoc|svg|map|csv|lock|po|ipynb)$|\.min\.\w+$|(^|\/)(node_modules|vendor)\//i;
const LARGE = 1_000_000, MINUTES = 15;
/** So much of what a command says is read. In a workspace the first packages say their counts long before the end. */
const READ = 8_000_000;
const within = (at: string, file: string) => at === "." || file === at || file.startsWith(`${at}/`);
const few = (list: string[], n = 12) => `${list.slice(0, n).join(", ")}${list.length > n ? ` and ${list.length - n} more` : ""}`;
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/**
 * Compares a map with the code that the agent saw, without the agent. The files are only read as text here. The product's own
 * commands run in sandboxes: the packages with a way to the registry and nothing but the lists, the tests with the code and no way out.
 * Tests that fail today are no fault of the map. They are what a person agrees to start from.
 */
export const mapTried = (p: Parts): Check => async (g) => {
  const body = g.artifact.body as any;
  if (g.failed.includes("map-valid") || wrongIn(g.product, body).length) return { pass: false, skipped: true, detail: "Not looked at, because the map goes back anyway" };
  const bad: string[] = [], remarks: Remark[] = [], evidence: Evidence[] = [], log: string[] = [];

  const places = Object.entries(g.product.components), files = new Map<string, Map<string, { plain: boolean; bytes: number; id: string }>>();
  const commitOf = (id: string) => { const commit = body.code?.[id]; if (typeof commit !== "string") throw new Error(`the commit of ${id} is not known`); return commit; };
  for (const [id, c] of places) files.set(id, new Map((await p.repos.list(c, commitOf(id))).map(({ path, ...f }) => [path, f])));
  const folderThere = (id: string, at: string) => at === "." || [...files.get(id)!.keys()].some((f) => f.startsWith(`${at}/`));

  // The words first. Each file is opened once, whoever quotes it.
  const wanted = facts(body).map((x) => { const at = placeIn(x.file)!; return { ...x, repository: at.repository, path: at.file }; }), texts = new Map<string, Map<string, string>>();
  for (const [id, c] of places) texts.set(id, await p.repos.texts(c, wanted.filter((x) => x.repository === id).flatMap((x) => { const f = files.get(id)!.get(x.path); return f?.plain && f.bytes <= LARGE ? [f.id] : []; })));
  for (const x of wanted) {
    const f = files.get(x.repository)!.get(x.path), text = f && texts.get(x.repository)!.get(f.id), there = text !== undefined && plain(text).includes(plain(x.quote));
    if (!f) bad.push(`${x.at}: there is no file ${x.file}`);
    else if (text === undefined) bad.push(`${x.at}: ${x.file} cannot be read as text. Quote another file`);
    else if (!there) bad.push(`${x.at}: ${x.file} does not say "${plain(x.quote)}". Copy the exact words`);
    log.push(`${there ? "found    " : "not found"}  ${x.at}\n           ${x.file}\n           "${plain(x.quote)}"`);
  }

  // Then what the map names, and what it forgot.
  const of = (id: string) => body.components.filter((c: any) => c.repository === g.product.components[id]!.repository);
  const left = (id: string, f: string) => body.left_out.some((x: any) => { const at = placeIn(x.path)!; return at.repository === id && within(at.file, f); });
  for (const [id] of places) {
    const has = files.get(id)!, listed = new Set<string>();
    for (const c of of(id)) {
      if (!folderThere(id, c.path)) bad.push(`${c.id}: there is no folder ${c.path} in ${c.repository}`);
      for (const f of c.files) { const at = placeIn(f)!.file; listed.add(at); if (!has.has(at)) bad.push(`${c.id}: there is no file ${f}`); }
      for (const f of c.packages?.files ?? []) if (!has.has(c.path === "." ? f : `${c.path}/${f}`)) bad.push(`${c.id}: packages.files names ${f}, and there is no such file in the folder of the component`);
    }
    for (const x of body.left_out) { const at = placeIn(x.path)!; if (at.repository === id && !has.has(at.file) && !folderThere(id, at.file)) bad.push(`left_out: there is no ${x.path}`); }
    const forgotten = [...has.keys()].filter((f) => isManifest(f) && !listed.has(f) && !left(id, f)).sort();
    if (forgotten.length) bad.push(`/work/${id}: ${few(forgotten, 30)} ${forgotten.length > 1 ? "are" : "is"} in no component. Add each to "files" of the component it belongs to, or to "left_out" with the reason`);
  }
  log.push("", `${wanted.length} quotes looked up in ${new Set(wanted.map((x) => x.file)).size} files`);

  // Settings belong to the component with the longest folder that holds the file. Several components can share one folder.
  let skipped = 0;
  for (const [id, c] of places) {
    const code = [...files.get(id)!].filter(([f, x]) => x.plain && !WORDS.test(f) && !left(id, f)), small = code.filter(([, x]) => x.bytes <= LARGE), read = await p.repos.texts(c, small.map(([, x]) => x.id)), missing = new Map<string, Map<string, string>>();
    skipped += code.length - small.length;
    for (const [f, x] of small) {
      const names = readsOf(read.get(x.id) ?? ""); if (!names.length) continue;
      const near = of(id).filter((k: any) => within(k.path, f)), longest = Math.max(...near.map((k: any) => (k.path === "." ? 0 : k.path.length))), owners = near.length ? near.filter((k: any) => (k.path === "." ? 0 : k.path.length) === longest) : of(id);
      const there = new Set(owners.flatMap((k: any) => [...k.settings, ...k.secrets].map((s: any) => s.name))), who = owners.map((k: any) => k.id).join(" or ");
      for (const n of names) if (!there.has(n)) { const m = missing.get(who) ?? new Map<string, string>(); missing.set(who, m); if (!m.has(n)) m.set(n, f); }
    }
    for (const [who, m] of missing) bad.push(`${who}: the code reads ${few([...m].sort(([a], [b]) => (a < b ? -1 : 1)).map(([n, f]) => `${n} (${f})`), 40)}. Add ${m.size > 1 ? "each" : "it"} to settings or secrets`);
  }
  if (skipped) remarks.push({ title: "Files that were not searched for settings", text: `${many(skipped, "file is", "files are")} larger than one megabyte.` });
  evidence.push(p.home.save(g.key, "quotes.txt", `${log.join("\n")}\n`));

  // Last the commands, one component after the other, so that this check never has two sandboxes open.
  const product = mappedProduct(g.product, body);
  for (const [id, c] of Object.entries(product.components)) {
    if (await g.stopped?.()) throw new AgentError(STOPPED, 0, [], "stopped");
    const t = await tryTests(p, `${g.key} ${id}`, id, c, commitOf(places.find(([, x]) => x.repository === c.repository)![0]));
    if (t.log) evidence.push(p.home.save(g.key, `tests-${id}.txt`, t.log));
    if (t.bad) bad.push(`${id}: ${t.bad}`);
    if (t.remark) remarks.push({ title: `${id}: ${t.title}`, text: t.remark });
  }
  const untried = Object.entries(product.components).flatMap(([id, c]) => [...Object.keys(c.commands).filter((k) => k !== "test" && k !== "setup"), ...(c.start ? ["start"] : [])].map((k) => `${k} of ${id}`));
  if (untried.length) remarks.push({ title: "Not tried", text: `The words for ${few(untried, 30)} are in the code. Nobody has run these commands yet.` });
  return { pass: !bad.length, detail: bad.length ? bad.join("\n") : `${many(wanted.length, "quote is", "quotes are")} where the map says. Whether they show what it says is yours to judge.`, remarks, evidence };
};

interface Tried { title: string; remark?: string; bad?: string; log?: string; }
/** Installs the packages and runs the tests once. Only tests that were seen to run count, whatever the command says about itself. */
async function tryTests(p: Parts, key: string, id: string, c: Component, commit: string): Promise<Tried> {
  const command = c.commands.test, title = "the tests today", where = c.image ? `the image ${c.image}` : "the image of the agent, which has only Node and Python";
  let packages;
  try { packages = await installed(p, id, c, commit, null); } catch (e) { if (!(e instanceof PackageError)) throw e; return { title, bad: `could not check the tests, because the packages cannot be installed in ${where}. ${e.message}` }; }
  if (!command) return { title, remark: `The map has no command for tests, so nothing was run.${c.packages ? " Its packages can be installed." : ""} A change to this component could not be tested.` };
  const label = labelOf(`check ${key}`);
  await (await p.sandboxes.find(label))?.close();
  const box = await p.sandboxes.create(label, { image: c.image || HARNESS["claude-code"]!.image, seconds: 2400, gateway: null, hosts: [] });
  try {
    await place(box, p.repos, id, c, commit, null);
    await unpack(box, folder(id, c), packages);
    const env = sandboxEnv(c);
    // The output goes to a file, because nobody knows yet how much these programs say. Their end matters most, so the start may go.
    const go = async (name: string, what: string, minutes: number) => {
      await box.write({ [`/task/${name}.sh`]: what });
      const r = await box.run(`cd ${quote(folder(id, c))} && S=$(command -v bash || command -v sh) && timeout -k 10 ${minutes * 60} "$S" /task/${name}.sh > /task/${name}.txt 2>&1 < /dev/null; code=$?; tail -c ${READ} /task/${name}.txt > /task/${name}.end; exit $code`, { env, seconds: minutes * 60 + 60 });
      return { code: r.code, output: (await box.read(`/task/${name}.end`)) ?? r.output };
    };
    const log = (r: { code: number; output: string }, what: string) => `commit  ${commit}\nimage   ${c.image || HARNESS["claude-code"]!.image}\ncommand ${what}\nexit    ${r.code}\n\n${r.output}\n`;
    const end = (r: { output: string }) => r.output.trim().slice(-1500);
    if (c.commands.setup) { const s = await go("setup", c.commands.setup, 10); if (s.code !== 0) return { title, bad: `could not check the tests, because the setup command failed with code ${s.code} in ${where}, without a network:\n${end(s)}`, log: log(s, c.commands.setup) }; }
    const r = await go("test", command, MINUTES), t = tally(r.output), out = log(r, command), no = (why: string): Tried => ({ title, bad: `could not check the tests: "${command}" ${why} It ran in ${where}, without a network:\n${end(r)}`, log: out });
    if (r.code === 124 || r.code === 137) return no(`did not finish in ${MINUTES} minutes.`);
    if (r.code === 126 || r.code === 127) return no("is not a command that can run there.");
    if (!t) return no(r.code === 0 ? "ended well, but did not say how many tests ran." : `failed with code ${r.code} and did not say how many tests ran.`);
    if (!t.passed && !t.failed) return no("did not run a single test.");
    if (!t.passed) return no(`ran ${many(t.failed, "test")}, and not one passed. Then something is missing there, or the command is wrong.`);
    const fail = t.failed + t.broken;
    const open = `${t.silent ? ` Nobody knows how many tests ran in ${few(t.silent, 20)}: nothing there said it.` : ""}${Buffer.byteLength(r.output) >= READ ? " The command said so much that only its end was read, so more tests may have run." : ""}`;
    return { title, log: out, remark: `${many(t.passed, "test passes", "tests pass")} and ${fail ? `${many(fail, "fails", "fail")}${t.names.length ? `: ${few(t.names, 20)}` : ""}` : "none fails"}, in ${where}, without a network.${fail ? " This is how the product is today. A change is checked with the same command, so these would stop it until somebody repairs them or leaves them out of the command." : r.code ? ` But the command ends with code ${r.code}, so a change that is checked with it would never pass.` : ""}${open}` };
  } finally { await box.close(); }
}
