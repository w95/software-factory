import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { readPlan } from "../engine/checks.ts";
import { hashOf } from "../engine/hash.ts";
import { NotYet, type Check, type Component, type Remark } from "../engine/types.ts";
import { HARNESS } from "./harness.ts";
import { folder, labelOf, quote, type Parts } from "./runner.ts";
import type { Box } from "./sandbox.ts";

/** The packages do not fit together, or do not exist. Another try with the same input cannot help, so this is never remembered as done. */
export class PackageError extends Error {}
/** What has to be put on top of the image, so that the packages of one version are there. */
export interface Installed { archive: Buffer | null; removed: string[]; }
type Texts = Record<string, string | null>;

export const LOCKS = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|uv\.lock|poetry\.lock|Pipfile\.lock|pdm\.lock|Cargo\.lock|go\.(?:mod|sum)|Gemfile\.lock|composer\.lock|gradle\.lockfile|packages\.lock\.json|mix\.lock|pubspec\.lock)$/;
export const LISTS = /(^|\/)(package\.json|pyproject\.toml|setup\.(?:py|cfg)|requirements[\w.-]*\.(?:txt|in)|Pipfile|environment\.ya?ml|Cargo\.toml|Gemfile|[\w.-]+\.gemspec|composer\.json|pom\.xml|build\.gradle(?:\.kts)?|[\w.-]+\.csproj|mix\.exs|pubspec\.yaml)$/;
/** Trouble on the way to the registry passes. An unknown name does not. */
const PASSES = /timed? ?out|temporary failure|could not resolve host|dns error|EAI_AGAIN|ETIMEDOUT|ECONNRE(?:SET|FUSED)|connection (?:reset|refused|closed)|error sending request|failed to connect|network is unreachable|(?:status|error|code|http)[^\n]{0,24}\b(?:429|50[0234])\b/i;
const KEEP_DAYS = 60;

const inside = (c: Component, file: string) => (c.path === "." ? file : `${c.path.replace(/\/+$/, "")}/${file}`);
const image = (c: Component) => c.image || HARNESS["claude-code"]!.image;

/** One at a time for the same question, so that several components or runs do not ask the registry for the same thing. */
const asking = new Map<string, Promise<unknown>>();
function once<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const going = asking.get(key) as Promise<T> | undefined; if (going) return going;
  const mine = fn().finally(() => asking.delete(key)); asking.set(key, mine); return mine;
}

/** Results are kept next to the evidence. What nobody used for a long time goes. */
function shelf(p: Parts) {
  const dir = p.home.at("packages"); mkdirSync(dir, { recursive: true, mode: 0o700 });
  const at = (key: string, ext: string) => p.home.at("packages", `${key}.${ext}`);
  return {
    get<T>(key: string): T | null { if (!existsSync(at(key, "json"))) return null; const now = new Date(); for (const e of ["json", "tgz"]) if (existsSync(at(key, e))) utimesSync(at(key, e), now, now); return JSON.parse(readFileSync(at(key, "json"), "utf8")); },
    archive: (key: string) => (existsSync(at(key, "tgz")) ? readFileSync(at(key, "tgz")) : null),
    put(key: string, value: object, archive: Buffer | null = null) {
      const old = Date.now() - KEEP_DAYS * 86_400_000; for (const f of readdirSync(dir)) if (statSync(p.home.at("packages", f)).mtimeMs < old) rmSync(p.home.at("packages", f), { force: true });
      // The description comes last: without it, a half-written archive does not count.
      if (archive) { writeFileSync(`${at(key, "tgz")}.new`, archive, { mode: 0o600 }); renameSync(`${at(key, "tgz")}.new`, at(key, "tgz")); }
      writeFileSync(`${at(key, "json")}.new`, JSON.stringify(value), { mode: 0o600 }); renameSync(`${at(key, "json")}.new`, at(key, "json"));
    },
  };
}

/**
 * Opens a sandbox that may reach the package registry and nothing else. It holds only the lists of packages:
 * no code of the product, no key, and no agent ever works in it.
 */
async function withRegistry<T>(p: Parts, key: string, id: string, c: Component, texts: Texts, fn: (run: (command: string, what: string) => Promise<string>, box: Box) => Promise<T>): Promise<T> {
  const label = labelOf(`packages ${key}`);
  await (await p.sandboxes.find(label))?.close();
  const box = await p.sandboxes.create(label, { image: image(c), seconds: 1200, gateway: null, hosts: c.packages!.hosts, inner: true });
  try {
    p.crash?.(`packages open ${key}`);
    const at = folder(id, c), there = Object.entries(texts).filter((e): e is [string, string] => e[1] !== null);
    const made = await box.run(`mkdir -p ${[...new Set([at, ...there.map(([f]) => `${at}/${f}`.replace(/\/[^/]*$/, ""))])].map(quote).join(" ")}`);
    if (made.code !== 0) throw new Error(`could not prepare the sandbox for packages: ${made.output.slice(0, 300)}`);
    await box.write(Object.fromEntries(there.map(([f, t]) => [`${at}/${f}`, t])));
    return await fn(async (command, what) => {
      const r = await box.run(`cd ${quote(at)} && ${command}`, { seconds: 900 });
      if (r.code === 0) return r.output;
      if (PASSES.test(r.output)) throw new NotYet(`the package registry does not answer: ${r.output.trim().split("\n").at(-1)!.slice(0, 200)}`);
      // The cause comes first with some installers and last with others.
      const said = r.output.replace(/\n\s*\n+/g, "\n").trim();
      throw new PackageError(`${what}: ${said.length > 1400 ? `${said.slice(0, 700)}\n…\n${said.slice(-600)}` : said}`);
    }, box);
  } finally { await box.close(); }
}

const textsOf = async (p: Parts, c: Component, commit: string, patch: string | null): Promise<Texts> => Object.fromEntries(Object.entries(await p.repos.read(c, commit, patch, c.packages!.files.map((f) => inside(c, f)))).map(([, t], n) => [c.packages!.files[n]!, t]));

/**
 * Adds packages to the product's own lists, as they are in one commit. The versions are chosen once for a run, so what
 * a person saw next to the plan is what the agent gets. They are chosen again only if the main branch changed the lists.
 */
export async function addPackages(p: Parts, run: string, id: string, c: Component, commit: string, names: string[]): Promise<Texts> {
  const rule = c.packages!, before = await textsOf(p, c, commit, null);
  if (!names.length) return before;
  const key = hashOf(["add", run, id, image(c), rule as object as never, before, [...names].sort()]).slice(0, 32);
  return once(key, async () => {
    const kept = shelf(p).get<{ texts: Texts }>(key); if (kept) return kept.texts;
    const texts = await withRegistry(p, key, id, c, before, async (go, box) => {
      await go(rule.add.replaceAll("{names}", () => names.map(quote).join(" ")), `the registry cannot add ${names.join(", ")}`);
      return Object.fromEntries(await Promise.all(rule.files.map(async (f) => [f, await box.read(`${folder(id, c)}/${f}`)] as const)));
    });
    p.crash?.(`packages chosen ${key}`);
    shelf(p).put(key, { texts }); return texts;
  });
}

/** Installs what the lists of one version say, and keeps the difference to the image. The same lists are installed once. */
export async function installed(p: Parts, id: string, c: Component, commit: string, patch: string | null): Promise<Installed | null> {
  const rule = c.packages; if (!rule) return null;
  const texts = await textsOf(p, c, commit, patch), key = hashOf(["install", id, c.path, image(c), rule as object as never, texts]).slice(0, 32);
  return once(key, async () => {
    const kept = shelf(p).get<{ removed: string[]; archive: boolean }>(key), archive = kept?.archive ? shelf(p).archive(key) : null;
    if (kept && kept.archive === (archive !== null)) return { removed: kept.removed, archive };
    const made = await withRegistry(p, key, id, c, texts, async (go, box): Promise<Installed> => {
      const at = quote(rule.folder), here = folder(id, c);
      // The lists come from the product. If they lie in the folder of the packages, as in a workspace, an installer that writes them anew must not change them.
      const own = rule.files.flatMap((f) => [`./${f}`, f, `${here}/${f}`]).map((f) => ` ! -path ${quote(f)}`).join(""), what = `\\( -type f -o -type l \\)${own}`;
      // The time of the last change of a file's entry cannot be set by an installer, unlike its date.
      const list = `{ find ${at} ${what} 2>/dev/null || true; } | LC_ALL=C sort`;
      await go(`${list} > /tmp/before.txt; touch /tmp/mark; sleep 1`, "the sandbox could not look at its packages");
      await go(rule.install, `the list of packages and ${rule.lock} cannot be installed together`);
      await go(`${list} > /tmp/after.txt; LC_ALL=C comm -23 /tmp/before.txt /tmp/after.txt > /tmp/removed.txt; { find ${at} ${what} -cnewer /tmp/mark -print0 2>/dev/null || true; } > /tmp/new.txt; if [ -s /tmp/new.txt ]; then tar -czPf /tmp/new.tgz --null -T /tmp/new.txt; fi`, "the sandbox could not collect the packages");
      return { removed: ((await box.read("/tmp/removed.txt")) ?? "").split("\n").filter(Boolean), archive: await box.bytes("/tmp/new.tgz") };
    });
    shelf(p).put(key, { removed: made.removed, archive: made.archive !== null }, made.archive); p.crash?.(`packages kept ${key}`); return made;
  });
}
/** Puts installed packages into a sandbox. It needs no network for that. */
export async function unpack(box: Box, at: string, i: Installed | null) {
  if (!i || (!i.archive && !i.removed.length)) return;
  await box.write({ "/task/removed.txt": i.removed.join("\0"), ...(i.archive ? { "/task/packages.tgz": i.archive } : {}) });
  const r = await box.run(`cd ${quote(at)} && xargs -0r rm -f -- < /task/removed.txt && ${i.archive ? "tar -xzPf /task/packages.tgz --no-same-owner && " : ""}rm -f /task/removed.txt /task/packages.tgz`, { seconds: 300 });
  if (r.code !== 0) throw new Error(`could not put the packages in place: ${r.output.slice(0, 400)}`);
}

/**
 * The lists of packages always come from the factory: from the main branch, plus what was approved. An agent that repairs
 * its work therefore starts with a right lock file again, whatever it did to it before.
 */
export async function withPackages(p: Parts, run: string, id: string, c: Component, head: string, names: string[], work: { patch: string; conflicts: string[] } | null): Promise<{ patch: string | null; conflicts: string[]; note: string }> {
  const rule = c.packages;
  if (!rule) return { patch: work?.patch || null, conflicts: work?.conflicts ?? [], note: "" };
  const texts = await addPackages(p, run, id, c, head, names), names_ = (f: string) => inside(c, f), hurt = rule.files.filter((f) => f !== rule.lock && work?.conflicts.includes(names_(f)));
  const own = work?.patch ? [rule.lock, ...hurt] : rule.files;
  const patch = await p.repos.replace(c, head, work?.patch || null, Object.fromEntries(own.map((f) => [names_(f), texts[f] ?? null])));
  return { patch: patch.trim() ? patch : null, conflicts: (work?.conflicts ?? []).filter((f) => !own.some((o) => names_(o) === f)), note: hurt.length ? `The main branch changed ${hurt.join(", ")} too. The file is as on the main branch${names.length ? ", with the approved packages" : ""}. If you had changed anything else in it, do that again.` : "" };
}

/** Name and version of every package in a lock file, for the formats whose shape is known. */
export function inLock(file: string, text: string | null): Map<string, string> | null {
  const out = new Map<string, string>(), put = (n: string, v: string) => out.set(n, out.has(n) && out.get(n) !== v ? `${out.get(n)}, ${v}` : v);
  if (/(package-lock|npm-shrinkwrap)\.json$/.test(file)) {
    try { for (const [at, x] of Object.entries((JSON.parse(text ?? "{}") as { packages?: Record<string, { version?: string }> }).packages ?? {})) { const n = at.split("node_modules/").at(-1); if (at.includes("node_modules/") && n && x.version) put(n, x.version); } return out; } catch { return null; }
  }
  if (!/(uv|poetry|pdm|Cargo)\.lock$/.test(file)) return null;
  for (const part of (text ?? "").split(/^\[\[package\]\]\s*$/m).slice(1)) { const own = part.split(/^\[/m)[0]!, n = own.match(/^name = "(.+)"/m)?.[1], v = own.match(/^version = "(.+)"/m)?.[1]; if (n && v) put(n, v); }
  return out;
}
/** What a change does to the packages, in words. Null if this kind of lock file cannot be read. */
export function difference(file: string, before: string | null, after: string | null): string[] | null {
  const a = inLock(file, before), b = inLock(file, after); if (!a || !b) return null;
  return [...[...b].filter(([n]) => !a.has(n)).map(([n, v]) => `adds ${n} ${v}`), ...[...b].filter(([n, v]) => a.has(n) && a.get(n) !== v).map(([n, v]) => `changes ${n} from ${a.get(n)} to ${v}`), ...[...a].filter(([n]) => !b.has(n)).map(([n, v]) => `removes ${n} ${v}`)];
}
const sentence = (title: string, d: string[] | null, lock: string): Remark => ({ title, text: d ? `${lock} ${d.slice(0, 40).join(", ")}${d.length > 40 ? ` and ${d.length - 40} more` : ""}.` : `See ${lock} for the exact versions.` });

/** The parts of a package.json that bring packages in. Anything else in it, such as a script, may change. */
const brings = (text: string | null) => { try { const j = JSON.parse(text ?? "{}"); return hashOf(["dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "bundledDependencies", "bundleDependencies", "overrides", "resolutions", "workspaces"].map((k) => j[k] ?? null) as never); } catch { return `broken ${text}`; } };

/**
 * After the plan: do the packages exist, and what do they bring along? A person reads this before approving.
 * After a build: is every list of packages exactly what was approved? Nothing else may bring in a package.
 */
export const packagesCheck = (p: Parts): Check => async (g) => {
  const run = g.key.split("/")[0]!;
  if (g.stage.output === "plan") {
    const { phases, problems } = readPlan(g.product, g.artifact), wanted = phases.flatMap((x) => x.changes).filter((c) => c.packages?.length), remarks: Remark[] = [];
    // Names that were refused never reach a command.
    if (problems.length) return { pass: false, skipped: true, detail: "Not looked at, because the plan goes back anyway" };
    if (!wanted.length) return { pass: true, skipped: true, detail: "The plan needs no new package" };
    // In a trial every name was approved and looked up for the old run already, and nobody reads what it brings along.
    if (wanted.every((w) => g.product.components[w.component]!.at)) return { pass: true, skipped: true, detail: "Not looked up again: these packages were approved for the old task" };
    for (const w of wanted) {
      const c = g.product.components[w.component]!, names = w.packages!.map((x) => x.name), head = await p.repos.head(c);
      try {
        const before = await textsOf(p, c, head, null), after = await addPackages(p, run, w.component, c, head, names), lock = c.packages!.lock;
        if (before[lock] === after[lock]) return { pass: false, detail: `${w.component}: ${names.join(", ")} ${names.length > 1 ? "are" : "is"} in the product already. Leave out of "packages" what is there` };
        remarks.push(sentence(`New packages in ${w.component}: ${names.join(", ")}`, difference(c.packages!.lock, before[c.packages!.lock]!, after[c.packages!.lock]!), c.packages!.lock));
      } catch (e) { if (e instanceof PackageError) return { pass: false, detail: `${w.component}: ${e.message}` }; throw e; }
    }
    return { pass: true, detail: remarks.map((r) => `${r.title}. ${r.text}`).join("\n"), remarks };
  }
  const id = g.component!, c = g.product.components[id]!, rule = c.packages, { base, patch, packages = [] } = g.artifact.body as unknown as { base: string; patch: string; packages?: string[] };
  const plan = g.earlier.plan ? readPlan(g.product, g.earlier.plan).phases.flatMap((x) => x.changes).filter((x) => x.component === id).flatMap((x) => (x.packages ?? []).map((k) => k.name)) : [];
  const strange = packages.filter((n) => !plan.includes(n));
  if (strange.length) return { pass: false, detail: `${strange.join(", ")} is not in the approved plan` };
  const files = await p.repos.touched(patch), own = new Set((rule?.files ?? []).map((f) => inside(c, f)));
  const others = files.filter((f) => !own.has(f) && (LOCKS.test(f) || LISTS.test(f))), json = others.filter((f) => /(^|\/)package\.json$/.test(f)), was = await p.repos.read(c, base, null, json), now = await p.repos.read(c, base, patch, json);
  const bad = others.filter((f) => !json.includes(f) || brings(was[f]!) !== brings(now[f]!));
  if (bad.length) return { pass: false, detail: `changes ${bad.join(", ")}, where packages are listed. Nobody approved a package there, so put ${bad.length > 1 ? "these files" : "this file"} back as before. If the task cannot be done without, say so in your summary` };
  if (!rule || (!packages.length && !files.some((f) => own.has(f)))) return { pass: true, detail: "" };
  try {
    const right = await addPackages(p, run, id, c, base, packages), mine = await textsOf(p, c, base, patch), before = await textsOf(p, c, base, null);
    if (mine[rule.lock] !== right[rule.lock]) {
      const d = difference(rule.lock, right[rule.lock]!, mine[rule.lock]!);
      return { pass: false, detail: `${rule.lock} is not what the factory made for ${packages.length ? packages.join(", ") : "this change, which has no approved package"}${d?.length ? `: it also ${d.slice(0, 10).join(", ")}` : ""}. Do not change this file. A new package needs a plan that names it` };
    }
    await installed(p, id, c, base, patch);
    return { pass: true, detail: "", ...(packages.length ? { remarks: [sentence(`Brings new packages: ${packages.join(", ")}`, difference(rule.lock, before[rule.lock]!, mine[rule.lock]!), rule.lock)] } : {}) };
  } catch (e) {
    if (e instanceof PackageError) return { pass: false, detail: `${e.message}\nOnly the packages of the approved plan may be listed${packages.length ? `: ${packages.join(", ")}` : ", and it names no new one"}. Take out any other` };
    throw e;
  }
};
