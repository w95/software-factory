import { checkKeys, isText } from "./util.mjs";

/** Where a problem can come from: a page, or a file of the product as agents see it, such as /work/app/docs/faq.md. */
export const LOCAL = /^\/work\/([a-z0-9-]+)\/(.+)$/;
const ONE = ["id", "title", "who", "why", "claims", "today"], SHORTEST = 15, LONGEST = 400;

/** Reads a source without opening it. Null means that nothing here can open it. */
export function placeOf(source) {
  if (typeof source !== "string" || /[\s\u0000-\u001f\u007f]/.test(source)) return null;
  const file = source.match(LOCAL);
  if (file) return file[2].split("/").some((x) => x === "" || x === "." || x === "..") ? null : { component: file[1], file: file[2] };
  if (!URL.canParse(source)) return null;
  const u = new URL(source);
  return u.protocol === "https:" && !u.username && !u.password && !u.port ? { url: u } : null;
}
function quote(v, where, errors) {
  if (!isText(v)) errors.push(`${where}: copy the exact words from the source`);
  else if (v.trim().length < SHORTEST || v.length > LONGEST) errors.push(`${where}: use ${SHORTEST} to ${LONGEST} characters, exactly as they stand in the source`);
}

/** Reads the answer of the agent that does research. It only looks at the form. Whether the sources open is another check. */
export function problemErrors(r, components = []) {
  const errors = [];
  if (!checkKeys(r, ["problems", "code"], "result", errors)) return errors;
  const list = r.problems;
  if (!Array.isArray(list) || list.length < 1 || list.length > 5) return [...errors, "problems: list one to five, the most important first"];
  const seen = new Set();
  for (const [i, p] of list.entries()) {
    const at = `problems[${i}]`;
    if (!checkKeys(p, ONE, at, errors)) continue;
    if (!/^P-\d+$/.test(p.id ?? "")) errors.push(`${at}.id: use P-1, P-2, …`);
    if (seen.has(p.id)) errors.push(`${at}.id: ${p.id} is used twice`);
    seen.add(p.id);
    for (const k of ["title", "who", "why"]) if (!isText(p[k])) errors.push(`${at}.${k}: required`);
    if (!Array.isArray(p.claims) || p.claims.length < 1 || p.claims.length > 6) errors.push(`${at}.claims: list one to six`);
    else for (const [n, c] of p.claims.entries()) {
      const here = `${at}.claims[${n}]`;
      if (!checkKeys(c, ["text", "source", "quote"], here, errors)) continue;
      if (!isText(c.text)) errors.push(`${here}.text: required`);
      const place = placeOf(c.source);
      if (!place) errors.push(`${here}.source: use a full https address, or a file such as /work/${components[0] ?? "app"}/README.md`);
      else if (place.component && !components.includes(place.component)) errors.push(`${here}.source: the product has no component "${place.component}"`);
      quote(c.quote, `${here}.quote`, errors);
    }
    if (!checkKeys(p.today, ["text", "file", "quote"], `${at}.today`, errors)) continue;
    if (!isText(p.today.text)) errors.push(`${at}.today.text: say what the product does now, and why that does not solve it`);
    const place = placeOf(p.today.file);
    if (!place?.component || !components.includes(place.component)) errors.push(`${at}.today.file: name the file of the product that shows it, such as /work/${components[0] ?? "app"}/src/main.py`);
    quote(p.today.quote, `${at}.today.quote`, errors);
  }
  return errors;
}

/** The one problem that a person chose. Null when this version has no such problem. */
export const chosenProblem = (r, id) => { const p = r.problems.find((x) => x.id === id); return p ? { problem: p, code: r.code ?? {} } : null; };

const flat = (v) => String(v).replace(/\s+/g, " ").trim();
/** One problem as plain lines. A text from outside never starts a line of its own, so it cannot look like a heading. */
export function problemLines(p) {
  return [
    `Problem: ${flat(p.title)}`, `Who has it: ${flat(p.who)}`, `Why it matters: ${flat(p.why)}`,
    ...p.claims.flatMap((c) => [`Claim: ${flat(c.text)}`, `  Source: ${flat(c.source)}`, `  It says: "${flat(c.quote)}"`]),
    `The product today: ${flat(p.today.text)}`, `  File: ${flat(p.today.file)}`, `  It says: "${flat(p.today.quote)}"`,
  ];
}
/** All of them, for the terminal of the person who chooses. An answer that failed its check can have any shape. */
export function problemsInWords(r) {
  try { return r.problems.map((p) => `${p.id}\n${problemLines(p).join("\n")}`).join("\n\n"); } catch { return JSON.stringify(r, null, 2); }
}
