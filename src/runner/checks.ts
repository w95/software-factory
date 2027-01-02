import { keysIn } from "../engine/checks.ts";
import type { Check, Component } from "../engine/types.ts";
import { readPatch } from "../web/diff.ts";
import { apart, colourless } from "./prefix.ts";

/** These files decide what runs with your CI system's secrets. */
export const PIPELINE = [/^\.github\/(workflows|actions)\//, /^\.gitlab-ci\.yml$/, /^\.gitlab\//, /^bitbucket-pipelines\.yml$/, /(^|\/)Jenkinsfile$/, /^\.circleci\//, /^azure-pipelines\.yml$/];
/** Set by the system or the test tools, so nobody needs to declare them. */
const KNOWN = new Set(["NODE_ENV", "CI", "HOME", "PATH", "TZ", "PWD", "USER", "LANG", "TMPDIR"]);
const READS = [/process\.env\.([A-Z][A-Z0-9_]*)/g, /process\.env\[\s*["'`]([A-Z][A-Z0-9_]*)/g, /import\.meta\.env\.([A-Z][A-Z0-9_]*)/g, /os\.(?:environ\.get\(|environ\[|getenv\()\s*["']([A-Z][A-Z0-9_]*)/g, /os\.(?:Getenv|LookupEnv)\("([A-Z][A-Z0-9_]*)/g, /ENV(?:\.fetch\(|\[)\s*["']([A-Z][A-Z0-9_]*)/g, /System\.getenv\("([A-Z][A-Z0-9_]*)/g];

/** What a component's code gets in a sandbox: settings, and test values for secrets. Never a production value. */
export const sandboxEnv = (c: Component): Record<string, string> => Object.fromEntries(Object.entries(c.env).map(([k, v]) => [k, v.test ?? v.value] as const).filter((e): e is [string, string] => e[1] !== null));

/** The names of settings that a code file reads and that somebody has to declare. */
export const readsOf = (text: string): string[] => [...new Set(READS.flatMap((r) => [...text.matchAll(r)].map((m) => m[1]!)))].filter((n) => !KNOWN.has(n));

/** Files that hold tests, by their name. */
export const TESTS = /(^|\/)(tests?|__tests__|specs?|e2e)\/|(^|\/)test_[^/]+$|[._-](test|spec)s?\.\w+$/i;
const NAMED = [/^\s*(?:async\s+)?def\s+(test\w*)/, /\b(?:it|test|scenario)(?:\.\w+)*\s*\(\s*(["'`].+?["'`])/, /^func\s+(Test\w+)/, /^\s*(?:public\s+)?void\s+(\w+)\s*\(/, /^\s*(?:async\s+)?fn\s+(\w+)\s*\(\)/, /^\s*(?:it|test|specify)\s+(["'].+?["'])\s+do/];
const SKIPS = /@(?:unittest\.)?(?:skip|skipIf|skipUnless|expectedFailure)\b|@pytest\.mark\.(?:skip|skipif|xfail)|\bpytest\.skip\(|\.skipTest\(|\b(?:it|test|describe)\.(?:skip|only|todo|fixme)\b|\bx(?:it|describe|test)\(|\bt\.Skip|@Disabled\b|@Ignore\b|#\[ignore/;
const EXPECTS = /\bassert\w*\b|\bexpect\s*\(|\.should\b|\bt\.(?:Error|Fatal)/;
const count = (n: number, one: string, many: string) => (n === 1 ? `one ${one}` : `${n} ${many}`);

/** What test programs say when there was nothing to run. Some of them call that a success. */
const NOTHING = [/^(?:#|ℹ) tests 0$/m, /\bcollected 0 items\b|\bno tests ran\b/, /^No tests? (?:files? )?(?:found|were found)/im, /^Ran 0 tests? in /m, /\brunning 0 tests\b/, /\[no test files\]|testing: warning: no tests to run/, /^\s*0 passing\b/m, /^Tests:\s+0 total/m, /^0 examples, 0 failures/m];
const SOMETHING = /^(?:#|ℹ) tests [1-9]|\b[1-9]\d* (?:passed|passing)\b|^Ran [1-9]\d* tests? in |\brunning [1-9]\d* tests?\b|^ok\s+\S+\s+[\d.(].*(?<!\[no tests to run\])$|^Tests:.*\b[1-9]\d* total|^[1-9]\d* examples?/m;
/** Several programs may run in one command, so one test somewhere is enough. What stands behind the names of packages is read without them. */
export const ranNothing = (output: string) => {
  const { rest, parts } = apart(colourless(output).split(/\r?\n/)), says = parts.length ? [...rest, ...parts.flatMap((p) => p.lines)].join("\n") : output;
  return NOTHING.some((r) => r.test(says)) && !SOMETHING.test(says);
};

/** Finds what makes tests weaker: tests that are gone or switched off, and expectations that were there before and are not any more. */
export function weakened(patch: string): string[] {
  const files = readPatch(patch).filter((f) => TESTS.test(f.name) || TESTS.test(f.note)), named = (l: string) => { for (const r of NAMED) { const m = l.match(r); if (m) return m[1]!; } return null; };
  const lines = (kind: "add" | "del") => files.flatMap((f) => f.lines.filter((l) => l.kind === kind).map((l) => ({ file: f.name, text: l.text.trim(), raw: l.text }))), added = lines("add"), gone = lines("del"), out: string[] = [];
  const there = new Set(added.map((l) => named(l.raw)).filter(Boolean)), lost = gone.flatMap((l) => { const n = named(l.raw); return n && !there.has(n) ? [n] : []; });
  if (lost.length) out.push(`${count(lost.length, "test is", "tests are")} gone or renamed: ${lost.slice(0, 6).join(", ")}${lost.length > 6 ? " and others" : ""}`);
  const was = new Set(gone.map((l) => l.text)), off = added.filter((l) => SKIPS.test(l.text) && !was.has(l.text));
  if (off.length) out.push(`${count(off.length, "place switches", "places switch")} tests off: ${off.slice(0, 4).map((l) => `${l.file}: ${l.text.slice(0, 100)}`).join("; ")}`);
  const kept = new Map<string, number>(); for (const l of added) kept.set(l.text, (kept.get(l.text) ?? 0) + 1);
  const less = new Map<string, number>(); for (const l of gone) if (EXPECTS.test(l.text)) { const n = kept.get(l.text) ?? 0; if (n > 0) kept.set(l.text, n - 1); else less.set(l.file, (less.get(l.file) ?? 0) + 1); }
  for (const [file, n] of less) out.push(`${count(n, "expectation is", "expectations are")} changed or gone in ${file}`);
  return out;
}

/** Checks that only read the change, so they need no sandbox. */
export const changeChecks: Record<string, Check> = {
  "env-declared": async ({ artifact, component, product, earlier }) => {
    const added = String(artifact.body.patch ?? "").split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")).join("\n");
    // The variable of a test key was approved with the plan. The running product still needs a value of its own.
    const undeclared = readsOf(added).filter((n) => !(n in product.components[component!]!.env)).sort(), approved = new Set((earlier?.plan ? keysIn(product, earlier.plan, component!) : []).map((k) => k.variable)), missing = undeclared.filter((n) => !approved.has(n)), later = undeclared.filter((n) => approved.has(n));
    const remarks = later.map((n) => ({ title: `The running product needs ${n}`, text: `The plan allows this variable for a test key. Before this goes live, declare ${n} under env for ${component} in the product file and give the real product its own key. The factory does neither.` }));
    return { ...(remarks.length ? { remarks } : {}), pass: missing.length === 0, detail: missing.length ? `the code reads ${missing.join(", ")}, which ${missing.length > 1 ? "are" : "is"} not declared under env for ${component} in the product file. Do without, or ask a person to declare it` : "" };
  },
  "tests-kept": async ({ artifact }) => {
    const found = weakened(String(artifact.body.patch ?? ""));
    return { pass: !found.length, detail: found.length ? `This change touches tests that were there before. Look whether that is meant: ${found.join(". ")}` : "" };
  },
  "pipeline-files": async ({ artifact }) => {
    const files = ((artifact.body.files ?? []) as string[]).filter((f) => PIPELINE.some((r) => r.test(f)));
    return { pass: files.length === 0, detail: files.length ? `changes ${files.join(", ")}. These files run with the CI system's secrets, so a person must agree` : "" };
  },
};
