import { checkKeys, isText } from "./util.mjs";

/** What a person wants to know about every component. What is missing must be named under "unknown". */
export const ASKED = ["test", "start", "packages", "deploys", "version", "migrations"];
const SHORTEST = 8, LONGEST = 400, NAME = /^[A-Z][A-Z0-9_]*$/, ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Files that hold values of secrets, and samples of them, because nobody can tell a sample from a real one. */
const PRIVATE = [/(^|\/)[^/]*\.env(\.[^/]*)?$/i, /\.(pem|key|p12|pfx|jks|keystore|ppk|kdbx|tfvars|tfstate)$/i, /(^|\/)id_(rsa|dsa|ecdsa|ed25519)[^/]*$/, /(^|\/)\.(npmrc|pypirc|netrc|pgpass|htpasswd|git-credentials|dockercfg|envrc)$/, /(^|\/)\.docker\/config\.json$/, /(^|\/)\.aws\//, /(^|\/)(credentials|secrets?|service-?account[^/]*)(\.(json|ya?ml|toml|ini|txt))?$/i];
export const isPrivate = (file) => PRIVATE.some((r) => r.test(file));

const KEYS = [/\b(sk|pk|rk)[-_](live|test|ant|proj|or)[-_][\w-]{10,}/i, /\bsk-[\w-]{20,}/, /\bgh[pousr]_\w{20,}/, /\bgithub_pat_\w{20,}/, /\bglpat-[\w-]{16,}/, /\b(AKIA|ASIA)[A-Z0-9]{16}\b/, /\bAIza[\w-]{30,}/, /\bxox[abprs]-[\w-]{10,}/, /-----BEGIN [A-Z ]*PRIVATE KEY/, /\beyJ[\w-]{10,}\.[\w-]{10,}\./, /:\/\/[^\s/:@"'${}<>]+:(?![${<%*])[^\s/@"']+@/];
const SECRET = /SECRET|TOKEN|PASSW(?:OR)?D|PASSPHRASE|API_?KEY|PRIVATE_?KEY|ACCESS_?KEY|CREDENTIAL/i;
const GIVEN = new RegExp(`\\b[\\w.-]*(?:${SECRET.source})[\\w-]*["']?\\]?\\s*(?::=|=|:)\\s*(?:"([^"\\n]*)"|'([^'\\n]*)'|([^\\s,;"'&|)]+))`, "gi");
/** Words that stand where a secret would be: a reference, a number, or something that says itself that it is no secret. */
const HARMLESS = /^$|^[$<{%*[(]|[({[]|^\w+\.\w|^(?:\d+|true|false|yes|no|null|none|nil|undefined|string|str|optional|required|inherit)$|test|example|dummy|change-?_?me|placeholder|your[-_ ]/i;
/** Does this text show a secret? It never says which one, and no message may repeat the text. */
export const showsSecret = (text) => KEYS.some((r) => r.test(text)) || [...text.matchAll(GIVEN)].some((m) => !HARMLESS.test((m[1] ?? m[2] ?? m[3] ?? "").trim()));
const plain = (v) => /^(\d+([.,]\d+)*|true|false|yes|no)?$/i.test(v);

/**
 * Reads /work/ID/path. ID stands for one repository of the survey.
 * @returns {{ repository: string, file: string } | null}
 */
export function placeIn(file) {
  const m = typeof file === "string" && !/[\u0000-\u001f\u007f]/.test(file) && file.match(/^\/work\/([a-z0-9-]+)\/(.+)$/);
  return m && m[1] && m[2] && isPath(m[2]) ? { repository: m[1], file: m[2] } : null;
}
const isPath = (v) => !/[\u0000-\u001f\u007f\\]/.test(v) && !v.split("/").some((x) => x === "" || x === "." || x === "..");
const within = (folder, file) => folder === "." || file === folder || file.startsWith(`${folder}/`);

/**
 * Reads the map that an agent made of an existing product. It only looks at the form, and whether the parts fit together.
 * "places" says which repository is at /work/ID. Whether the facts are true is another check, which opens the files.
 */
export function mapErrors(map, places) {
  // A key can also stand where a name should be, and a message may quote that.
  return formErrors(map, places).map((e) => KEYS.reduce((t, r) => t.replace(new RegExp(r.source, `${r.flags}g`), "…"), e));
}
function formErrors(map, places) {
  const errors = [], bad = (at, text) => { errors.push(`${at}: ${text}`); };
  if (!checkKeys(map, ["components", "left_out", "unknown", "code"], "result", errors)) return errors;
  const each = (v, at, most, fn) => { if (!Array.isArray(v)) bad(at, "must be a list, which may be empty"); else if (v.length > most) bad(at, `at most ${most}`); else v.forEach((x, i) => fn(x, `${at}[${i}]`)); };
  // Every text of the answer is looked at, also the ones in fields that do not belong there.
  const walk = (v, at) => { if (typeof v === "string") { if (showsSecret(v)) bad(at, "this looks like the value of a secret. Give only its name, and quote a line that does not show a value"); } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${at}[${i}]`)); else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, `${at}.${/^[\w-]{1,40}$/.test(k) ? k : "?"}`); };
  for (const k of ["components", "left_out", "unknown"]) walk(map[k], k);
  const names = Object.keys(places), first = names[0] ?? "app";
  const place = (v, at) => {
    const p = placeIn(v);
    if (!p) bad(at, `use the full path as you see it, such as /work/${first}/README.md`);
    else if (!names.includes(p.repository)) bad(at, `there is no /work/${p.repository}. There is ${names.map((n) => `/work/${n}`).join(", ")}`);
    else return p;
    return null;
  };
  const proof = (x, at, repository, name) => {
    const p = place(x.file, `${at}.file`);
    if (p && isPrivate(p.file)) bad(`${at}.file`, "files like this one can hold secrets, so nothing may be quoted from it. Quote the code that reads the value");
    if (p && repository && places[p.repository] !== repository) bad(`${at}.file`, "is in another repository than the component");
    if (!isText(x.quote)) bad(`${at}.quote`, "copy the exact words from the file");
    else if (x.quote.trim().length < SHORTEST || x.quote.length > LONGEST) bad(`${at}.quote`, `use ${SHORTEST} to ${LONGEST} characters, exactly as they stand in the file`);
    else if (name && !x.quote.includes(name)) bad(`${at}.quote`, `the words must hold the name ${name}`);
  };
  const text = (v, at, most = 600) => { if (!isText(v)) bad(at, "required"); else if (v.length > most) bad(at, `at most ${most} characters`); };

  const seen = new Set(), provided = new Map(), used = [], listed = new Set(), folders = [], lacks = [];
  if (!Array.isArray(map.components) || !map.components.length) bad("components", "list at least one");
  else each(map.components, "components", 40, (c, at) => {
    if (!checkKeys(c, ["id", "kind", "about", "file", "quote", "repository", "path", "files", "provides", "uses", "commands", "start", "packages", "settings", "secrets", "running"], at, errors)) return;
    if (typeof c.id !== "string" || !ID.test(c.id)) bad(`${at}.id`, "use lowercase words joined by hyphens"); else if (seen.has(c.id)) bad(`${at}.id`, `${c.id} is used twice`); else seen.add(c.id);
    const repository = Object.values(places).includes(c.repository) ? c.repository : null;
    if (!repository) bad(`${at}.repository`, `use one of ${[...new Set(Object.values(places))].join(", ")}`);
    text(c.kind, `${at}.kind`); text(c.about, `${at}.about`); proof(c, at, repository);
    const path = typeof c.path === "string" && (c.path === "." || isPath(c.path)) ? c.path : null;
    if (!path) bad(`${at}.path`, 'the folder of the component from the top of its repository, or "."'); else if (repository) folders.push({ at, repository, path });
    each(c.files, `${at}.files`, 400, (f, here) => { const p = place(f, here); if (!p) return; if (repository && places[p.repository] !== repository) bad(here, "is in another repository than the component"); listed.add(`${p.repository}/${p.file}`); });
    each(c.provides, `${at}.provides`, 60, (x, here) => {
      if (!checkKeys(x, ["name", "file", "quote"], here, errors)) return; proof(x, here, repository);
      if (typeof x.name !== "string" || !ID.test(x.name)) bad(`${here}.name`, "use lowercase words joined by hyphens"); else if (provided.has(x.name)) bad(`${here}.name`, `${x.name} is provided twice`); else provided.set(x.name, c.id);
    });
    each(c.uses, `${at}.uses`, 60, (x, here) => {
      if (!checkKeys(x, ["name", "outside", "file", "quote"], here, errors)) return; proof(x, here, repository);
      if (x.outside !== undefined && typeof x.outside !== "boolean") bad(`${here}.outside`, "use true or false");
      if (typeof x.name !== "string" || !ID.test(x.name)) bad(`${here}.name`, "use lowercase words joined by hyphens"); else used.push({ here, name: x.name, outside: x.outside === true });
    });
    if (checkKeys(c.commands, Object.keys(c.commands ?? {}), `${at}.commands`, errors)) for (const [name, x] of Object.entries(c.commands)) {
      const here = `${at}.commands.${ID.test(name) ? name : "?"}`;
      if (!ID.test(name)) bad(here, "use names like setup, test and lint"); if (!checkKeys(x, ["run", "file", "quote"], here, errors)) continue;
      text(x.run, `${here}.run`, 2000); proof(x, here, repository);
    }
    if (c.start !== null && checkKeys(c.start, ["command", "port", "ready", "about", "file", "quote"], `${at}.start`, errors)) { text(c.start.command, `${at}.start.command`, 4000); proof(c.start, `${at}.start`, repository); }
    if (c.packages !== null && checkKeys(c.packages, ["files", "lock", "add", "install", "folder", "file", "quote"], `${at}.packages`, errors)) proof(c.packages, `${at}.packages`, repository);
    const vars = new Set(), variable = (x, here) => { if (typeof x.name !== "string" || !NAME.test(x.name)) { bad(`${here}.name`, "use the name as the code reads it, in capitals"); return; } if (vars.has(x.name)) bad(`${here}.name`, `${x.name} is there twice`); vars.add(x.name); proof(x, here, repository, x.name); };
    each(c.settings, `${at}.settings`, 400, (x, here) => {
      if (!checkKeys(x, ["name", "value", "file", "quote"], here, errors)) return; variable(x, here);
      if (x.value !== null && typeof x.value !== "string") bad(`${here}.value`, "use a text that is right for a sandbox, or null if it can stay away");
      else if (x.value !== null && SECRET.test(String(x.name)) && !plain(x.value)) bad(`${here}.value`, "this name is one of a secret. Put it under secrets, without its value");
    });
    each(c.secrets, `${at}.secrets`, 200, (x, here) => {
      if (!checkKeys(x, ["name", "test", "file", "quote"], here, errors)) return; variable(x, here);
      if (x.test !== undefined && (!isText(x.test) || !/test/i.test(x.test))) bad(`${here}.test`, 'only an invented value with the word "test" in it, or leave it out');
    });
    if (checkKeys(c.running, ["deploys", "version", "migrations"], `${at}.running`, errors)) {
      for (const k of ["deploys", "version"]) if (c.running[k] !== null && checkKeys(c.running[k], ["file", "quote"], `${at}.running.${k}`, errors)) proof(c.running[k], `${at}.running.${k}`, repository);
      each(c.running.migrations, `${at}.running.migrations`, 60, (x, here) => { if (!checkKeys(x, ["folder", "file", "quote"], here, errors)) return; proof(x, here, repository); const d = place(x.folder, `${here}.folder`), f = placeIn(x.file); if (d && f && !(d.repository === f.repository && within(d.file, f.file))) bad(`${here}.file`, "must be a file in that folder"); });
    }
    const has = { test: isText(c.commands?.test?.run), start: c.start !== null, packages: c.packages !== null, deploys: !!c.running?.deploys, version: !!c.running?.version, migrations: !!c.running?.migrations?.length };
    for (const k of ASKED) if (!has[k]) lacks.push({ id: c.id, at, about: k });
  });
  for (const u of used) {
    if (u.outside && provided.has(u.name)) bad(u.here, `${u.name} is provided by ${provided.get(u.name)}, so it is not outside`);
    if (!u.outside && !provided.has(u.name)) bad(u.here, `no component provides ${u.name}. If it comes from outside of this product, say "outside": true`);
  }
  each(map.left_out, "left_out", 400, (x, at) => {
    if (!checkKeys(x, ["path", "why"], at, errors)) return; text(x.why, `${at}.why`);
    const p = place(x.path, `${at}.path`); if (!p) return;
    for (const f of folders) if (places[p.repository] === f.repository && f.path !== "." && within(p.file, f.path)) bad(`${at}.path`, `holds ${f.at}, so it cannot be left out`);
    if ([...listed].some((f) => f.startsWith(`${p.repository}/`) && within(p.file, f.slice(p.repository.length + 1)))) bad(`${at}.path`, "holds a file that a component lists");
  });
  const open = new Set();
  each(map.unknown, "unknown", 200, (x, at) => {
    if (!checkKeys(x, ["component", "about", "why"], at, errors)) return; text(x.about, `${at}.about`, 200); text(x.why, `${at}.why`);
    if (x.component !== undefined && !seen.has(x.component)) bad(`${at}.component`, "there is no such component"); else if (x.component !== undefined) open.add(`${x.component} ${x.about}`);
  });
  for (const l of lacks) if (!open.has(`${l.id} ${l.about}`)) bad(l.at, `it has no "${l.about}". Say so openly with { "component": "${ID.test(String(l.id)) ? l.id : "ID"}", "about": "${l.about}", "why": "where you looked, or why it has none" } under unknown`);
  return errors;
}

/** Every fact of a map with its proof. Only for a map without errors. */
export function facts(map) {
  const out = [], add = (at, x) => { if (x) out.push({ at, file: x.file, quote: x.quote }); };
  for (const c of map.components) {
    add(`${c.id}: what it is`, c);
    for (const x of c.provides) add(`${c.id}: provides ${x.name}`, x); for (const x of c.uses) add(`${c.id}: uses ${x.name}`, x);
    for (const [k, x] of Object.entries(c.commands)) add(`${c.id}: command ${k}`, x);
    add(`${c.id}: start`, c.start); add(`${c.id}: packages`, c.packages);
    for (const x of [...c.settings, ...c.secrets]) add(`${c.id}: ${x.name}`, x);
    add(`${c.id}: deploys`, c.running.deploys); add(`${c.id}: version`, c.running.version); for (const x of c.running.migrations) add(`${c.id}: migrations in ${x.folder}`, x);
  }
  return out;
}

const flat = (v) => String(v).replace(/\s+/g, " ").trim();
/** One component as plain lines. Words from the repository never start a line of their own. */
function lines(c) {
  const says = (x) => `    ${flat(x.file)} says: "${flat(x.quote)}"`, named = (title, list) => (list.length ? [`  ${title}:`, ...list] : []);
  return [
    `${c.id} (${flat(c.kind)}): ${flat(c.about)}`, says(c), `  Code: ${flat(c.repository)}, folder ${flat(c.path)}`,
    ...named("Provides", c.provides.flatMap((x) => [`    ${x.name}`, says(x)])), ...named("Uses", c.uses.flatMap((x) => [`    ${x.name}${x.outside ? " (from outside of the product)" : ""}`, says(x)])),
    ...named("Commands", Object.entries(c.commands).flatMap(([k, x]) => [`    ${k}: ${flat(x.run)}`, says(x)])),
    ...(c.start ? [`  Starts with: ${flat(c.start.command)}`, `    port ${flat(c.start.port)}, ready at ${flat(c.start.ready)}`, says(c.start)] : []),
    ...(c.packages ? [`  Packages: ${c.packages.files.map(flat).join(", ")}, installed with ${flat(c.packages.install)}`, says(c.packages)] : []),
    ...named("Settings", c.settings.flatMap((x) => [`    ${x.name}${x.value === null ? "" : ` = ${flat(x.value)}`}`, says(x)])), ...named("Secrets, only their names", c.secrets.flatMap((x) => [`    ${x.name}`, says(x)])),
    ...(c.running.deploys ? ["  A workflow runs on a deployment:", says(c.running.deploys)] : []), ...(c.running.version ? ["  The running product tells its version:", says(c.running.version)] : []),
    ...named("Migrations", c.running.migrations.flatMap((x) => [`    ${flat(x.folder)}`, says(x)])),
  ];
}
/**
 * The whole map, for the terminal of the person who decides. An answer that failed its check can have any shape.
 * "about" is what a person told the surveyor, so that whoever decides can compare it with the map.
 */
export function mapInWords(map, about = "") {
  const told = about ? [["The surveyor was told:", ...about.split("\n").map((l) => `  ${l}`)].join("\n")] : [];
  try {
    return [...told, ...map.components.map((c) => lines(c).join("\n")),
      ...(map.unknown.length ? [["Not known:", ...map.unknown.map((x) => `  ${x.component ? `${x.component}: ` : ""}${flat(x.about)}: ${flat(x.why)}`)].join("\n")] : []),
      ...(map.left_out.length ? [["Left out:", ...map.left_out.map((x) => `  ${flat(x.path)}: ${flat(x.why)}`)].join("\n")] : [])].join("\n\n");
  } catch { return [...told, JSON.stringify(map, null, 2)].join("\n\n"); }
}
