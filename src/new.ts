import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { DefinitionError, loadDefinition } from "./engine/definition.ts";
import { FactoryError } from "./quality/util.mjs";

const top = path.resolve(import.meta.dirname, ".."), STARTERS = path.join(top, "starters");
/** It also names a namespace, a Deployment and a user on the server (ID-deploy, at most 32 characters). */
const ID = /^(?=.{1,25}$)[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
/** YAML reads these as something else than a word, and a starter need not put quotes around a name. */
const WORDS = new Set(["true", "false", "null", "yes", "no", "on", "off", "y", "n"]);
const OWNER = /^(?=.{1,39}$)[A-Za-z0-9]+(-[A-Za-z0-9]+)*$/;
/** What GitHub takes, and what an image can be called too. */
const NAME = /^(?=.{1,100}$)[A-Za-z0-9]+((\.|__?|-+)[A-Za-z0-9]+)*$/;
/** Line breaks of every kind, control characters, and halves of a character. */
const ODD = /[\p{Cc}\p{Zl}\p{Zp}\p{Cs}]/u;
const TITLE = "__TITLE__";

/** For Markdown, which can hold HTML. */
const plain = (s: string) => s.replace(/[\\`*_{}[\]#|~$!]/g, "\\$&").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/**
 * Fills in one file of a starter, in one pass, so that words of a title are never filled in again. The other values are made only of
 * letters, digits and -_./ so they are harmless everywhere. A title is free text, so it may stand in two kinds of places only.
 */
function fill(file: string, text: string, values: Record<string, string>, title: string): string {
  return text.replace(/"__TITLE__"|__[A-Z]+__/g, (word) => {
    if (word === `"${TITLE}"` && file === "product.yaml") return JSON.stringify(title);
    if (word.includes(TITLE)) { if (!file.endsWith(".md")) throw new FactoryError(`The starter is wrong: ${file} may not hold ${TITLE} there`); return word.replace(TITLE, () => plain(title)); }
    if (!Object.hasOwn(values, word)) throw new FactoryError(`The starter is wrong: nobody knows what ${word} in ${file} means`);
    return values[word]!;
  });
}

/** Every file below a folder. A link could bring in something that nobody reviewed. */
function filesIn(dir: string, at = ""): string[] {
  return readdirSync(path.join(dir, at), { withFileTypes: true }).flatMap((e) => {
    const f = path.posix.join(at, e.name);
    if (e.isDirectory()) return filesIn(dir, f);
    if (!e.isFile()) throw new FactoryError(`The starter is wrong: ${f} is not a plain file`);
    return [f];
  });
}
const gitAbove = (dir: string): string | null => { for (let d = dir; ; d = path.dirname(d)) { if (existsSync(path.join(d, ".git"))) return d; if (d === path.dirname(d)) return null; } };
/** What the files are called on the screen, safe to paste into a shell. */
const quote = (s: string) => (/^[\w./-]+$/.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`);

export interface Wanted { root: string; id: string; title: string; repository: string; starter?: string; into?: string; }

/**
 * Makes the product file and the first code of a new product from a starter. It looks at everything before it writes, and sends nothing
 * anywhere. Returns what a person does next.
 */
export function newProduct(w: Wanted): string {
  const { root, id, title, repository } = w, starter = w.starter ?? "web-node", [owner = "", name = "", ...more] = repository.split("/");
  if (!ID.test(id) || WORDS.has(id)) throw new FactoryError(`"${id}" cannot be the id of a product. Use lowercase words joined by hyphens, such as team-notes, beginning with a letter and with at most 25 characters`);
  if (title !== title.trim() || !title || title.length > 100 || ODD.test(title)) throw new FactoryError("--title must be one line with at most 100 characters, without spaces around it");
  if (!OWNER.test(owner) || !NAME.test(name) || more.length || /\.git$/i.test(name)) throw new FactoryError(`"${repository}" is not a name like owner/repository that also an image can have: letters and digits, with single dots, hyphens or underscores between them`);

  const all = existsSync(STARTERS) ? readdirSync(STARTERS).sort() : [], from = path.join(STARTERS, starter);
  if (!all.includes(starter)) throw new FactoryError(`There is no starter "${starter}". Use one of: ${all.join(", ") || "none, the folder starters/ is not here"}`);
  const about = parse(readFileSync(path.join(from, "starter.yaml"), "utf8")) as { title: string; needs: string[] };
  const values = { __ID__: id, __REPOSITORY__: repository, __IMAGE__: `ghcr.io/${repository.toLowerCase()}` }, read = (f: string) => readFileSync(path.join(from, f), "utf8");

  const into = path.resolve(w.into ?? path.join(top, "..", name)), parent = path.dirname(into), file = `products/${id}.yaml`, target = path.join(root, file);
  for (const f of [target, path.join(root, `products/${id}.yml`)]) if (existsSync(f)) throw new FactoryError(`${f} exists already. Nothing was written`);
  const empty = existsSync(into); if (empty && !(statSync(into).isDirectory() && !readdirSync(into).length)) throw new FactoryError(`${into} exists already and is not an empty folder. Name another one with --into. Nothing was written`);
  if (!existsSync(parent)) throw new FactoryError(`There is no folder ${parent}. Nothing was written`);
  const inside = gitAbove(parent); if (inside) throw new FactoryError(`${into} is inside of ${inside}, which is another repository. Name a folder outside of it with --into. Nothing was written`);

  const code = filesIn(path.join(from, "files")).map((f) => ({ f, text: fill(f, read(`files/${f}`), values, title), mode: statSync(path.join(from, "files", f)).mode & 0o111 ? 0o755 : 0o644 }));
  const bare = fill("product.yaml", read("product.yaml"), values, title);
  // A path that looks for problems asks every product what it may read. Other folders do not want to hear about it.
  const texts = [bare, `${bare}# This factory has a path that looks for what to do next. Name here the repositories where people report problems.\nresearch: { repositories: [${repository}], web: false }\n`];
  let loaded, text = bare;
  for (text of texts) try { loaded = loadDefinition(root, { [file]: text }).definition; break; } catch (e) { if (!(e instanceof DefinitionError)) throw e; if (text === texts.at(-1)) throw new FactoryError(`This factory folder does not accept the product yet, so nothing was written. What is missing:\n${e.message}`); }
  const d = loaded!;
  if (d.products[id]?.title !== title) throw new FactoryError("The title does not come out of the product file as it went in. Nothing was written");
  if (d.github !== "https://github.com") throw new FactoryError(`This factory works with ${d.github}, and the starters are made for github.com. Nothing was written`);

  // The code is written beside its place and moved there as a whole. The product file comes last, and never replaces one.
  let made = "", moved = false;
  try {
    made = mkdtempSync(path.join(parent, `.${id}-`));
    for (const { f, text, mode } of code) { const to = path.join(made, f); mkdirSync(path.dirname(to), { recursive: true, mode: 0o755 }); writeFileSync(to, text); chmodSync(to, mode); }
    chmodSync(made, 0o755);
    renameSync(made, into); moved = true;
    mkdirSync(path.dirname(target), { recursive: true });
    try { writeFileSync(target, text, { flag: "wx" }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") rmSync(target, { force: true }); throw e; }
  } catch (e) {
    if (made) rmSync(moved ? into : made, { recursive: true, force: true }); if (moved && empty) mkdirSync(into);
    throw new FactoryError(`Nothing was written: ${(e as Error).message}`);
  }

  const at = quote(into), live = d.products[id]!, secrets = [...new Set(Object.values(live.components).flatMap((c) => Object.values(c.live?.values ?? {})))], deploys = d.pipelines.bootstrap?.some((s) => d.stages[s]?.deploys);
  const steps = [
    `Read ${target} and ${into}. Commit the first one to your factory folder.`,
    `Make the repository ${repository} on GitHub, empty: without a README, a licence or a .gitignore.`,
    `Send the first code. The factory cannot do this, because it only works on code that is there:\n       cd ${at} && git init -q -b main && git add -A && git commit -q -m "Start" && git push https://github.com/${repository}.git main`,
    `Let the factory's GitHub app work on ${repository}: factory github-app --root ${quote(root)}`,
    `Set up its place on the server, as ${path.join(into, "deploy/README.md")} says. Without that, nothing goes live.`,
    secrets.length ? `Set the values in the vault, for each of ${secrets.join(", ")}: factory keys set NAME` : "The vault: this product needs no value yet.",
    `${deploys ? "" : `This factory folder has no path "bootstrap" that puts something live. Copy it first, see "Start a new product" in the README.\n     `}Use "up" or "cluster up" again, then start the first run:\n       factory start bootstrap --root ${quote(root)} --product ${id} --request "One screen that shows ..."`,
  ];
  return `Wrote ${target}\nand ${code.length} files in ${into}, from the starter ${starter}: ${about.title}. Nothing was sent anywhere.\n\nIt needs:\n${about.needs.map((n) => `  - ${n}`).join("\n")}\n\nWhat you do next:\n${steps.map((s, n) => `  ${n + 1}. ${s}`).join("\n")}`;
}
