import { apart, colourless } from "./prefix.ts";

/**
 * What a test program says at its end. "broken" are files or tests that could not even begin, and parts of a workspace that did not get to their end.
 * "silent" are parts of a workspace whose tests ended without a word about how many there were. It is only there if there are some.
 */
export interface Tally { passed: number; failed: number; broken: number; names: string[]; silent?: string[]; }
type Counted = Pick<Tally, "passed" | "failed" | "broken">;
type Count = Counted | null;

/** How Vitest names a file that could not be loaded: "FAIL  a.test.js [ a.test.js ]". */
const LOST = /^\s*FAIL\s{1,2}(\S.*?) \[ .+ \]$/;
const num = (v: string | undefined) => Number(v ?? 0) || 0;
/** The number before a word, such as 3 in "3 failed, 10 passed". */
const before = (line: string, word: string) => num(line.match(new RegExp(`\\b(\\d+) ${word}`))?.[1]);
const after = (line: string, word: string) => num(line.match(new RegExp(`\\b${word}:\\s*(\\d+)`))?.[1]);
/** The sum over all lines that match. Several programs, or several packages, may run in one command. */
function sum(lines: string[], test: RegExp, read: (line: string, m: RegExpMatchArray) => Counted): Count {
  let out: Count = null;
  for (const l of lines) { const m = l.match(test); if (!m) continue; const x = read(l, m); out = out ? { passed: out.passed + x.passed, failed: out.failed + x.failed, broken: out.broken + x.broken } : x; }
  return out;
}
/**
 * Jest and Vitest say two lines: how many files failed, and then how many tests. A file that could not be loaded has no tests, so only the first line knows of it.
 * If tests failed too, the files that are named as not loaded are counted, because the others failed by their tests. A first line without the second was cut off.
 */
function inFiles(lines: string[], files: RegExp, tests: RegExp, lost: RegExp): Count {
  let out: Count = null, bad: number | null = null, named = 0;
  const add = (x: Counted) => { out = out ? { passed: out.passed + x.passed, failed: out.failed + x.failed, broken: out.broken + x.broken } : x; bad = null; named = 0; };
  for (const l of lines) {
    if (lost.test(l)) named++;
    else if (files.test(l)) { if (bad !== null) add({ passed: 0, failed: 0, broken: 1 }); bad = before(l, "failed"); }
    else if (tests.test(l)) { const failed = before(l, "failed"); add({ passed: before(l, "passed"), failed, broken: bad === null ? named : failed ? Math.min(named, bad) : bad }); }
  }
  if (bad !== null) add({ passed: 0, failed: 0, broken: 1 });
  return out;
}
const READERS: ((lines: string[]) => Count)[] = [
  // pytest: "=== 2 failed, 10 passed, 1 error in 0.10s ===", with -q without the signs
  (l) => sum(l, /^(?:=+ )?(?:\d+ [a-z]+(?: [a-z]+)?(?:, )?)+ in [\d.:]+s?\b/, (x) => ({ passed: before(x, "passed") + before(x, "xfailed"), failed: before(x, "failed"), broken: before(x, "errors?") })),
  // unittest and Django: "Ran 5 tests in 0.1s" and then "FAILED (failures=1, errors=1)" or "OK (skipped=1)"
  (l) => { const ran = sum(l, /^Ran (\d+) tests? in /, (_, m) => ({ passed: num(m[1]), failed: 0, broken: 0 })); if (!ran) return null; const end = l.filter((x) => /^(?:FAILED|OK)\b.*\(/.test(x)).join(" "), of = (k: string) => [...end.matchAll(new RegExp(`\\b${k}=(\\d+)`, "g"))].reduce((n, m) => n + num(m[1]), 0), broken = l.filter((x) => /^ERROR: .*_FailedTest/.test(x)).length, failed = of("failures") + of("errors") - broken; return { passed: Math.max(0, ran.passed - of("skipped") - failed - broken), failed, broken }; },
  // Node's own: "# pass 5" and "# fail 1"
  (l) => { const of = (k: string) => l.reduce((n, x) => n + num(x.match(new RegExp(`^(?:#|ℹ) ${k} (\\d+)$`))?.[1]), 0); return l.some((x) => /^(?:#|ℹ) tests \d+$/.test(x)) ? { passed: of("pass"), failed: of("fail") + of("cancelled"), broken: 0 } : null; },
  // Jest: "Tests: 1 failed, 5 passed, 6 total"
  (l) => inFiles(l, /^Test Suites:\s+\S/, /^Tests:\s+.*\b\d+ total/, /^\s+● Test suite failed to run/),
  // Vitest: "Tests  1 failed | 5 passed (6)", or "Tests  no tests" if no file could be loaded
  (l) => inFiles(l, /^\s*Test Files\s{2,}\S/, /^\s*Tests\s{2,}(?:.*\(\d+\)|no tests)/, LOST),
  // Playwright: "  5 passed (3.2s)" and "  1 failed"; Mocha: "  5 passing (10ms)" and "  1 failing"
  (l) => (l.some((x) => /^\s+\d+ (?:passed|passing) \([\d.]+\s?m?s?(?:in)?\)/.test(x)) ? sum(l, /^\s+\d+ (?:passed|failed|passing|failing)\b/, (x) => ({ passed: before(x, "pass(?:ed|ing)"), failed: before(x, "fail(?:ed|ing)"), broken: 0 })) : null),
  // Cargo: "test result: ok. 5 passed; 0 failed; 0 ignored"
  (l) => sum(l, /^test result: /, (x) => ({ passed: before(x, "passed"), failed: before(x, "failed"), broken: 0 })),
  // Go names every test only with -v. Without it, one package is one line, and one that failed names its tests
  (l) => { const v = l.filter((x) => /^--- PASS: /.test(x)).length, bad = l.filter((x) => /^--- FAIL: /.test(x)).length, ok = l.filter((x) => /^ok\s+\S+\s+(?:[\d.]+s|\(cached\))/.test(x) && !/\[no tests to run\]/.test(x)).length, broken = l.filter((x) => /^FAIL\s+\S+ \[(?:build|setup) failed\]/.test(x)).length; return v + bad + ok + broken ? { passed: v || ok, failed: bad, broken } : null; },
  // RSpec: "5 examples, 1 failure"
  (l) => sum(l, /^(\d+) examples?, (\d+) failures?/, (x, m) => ({ passed: num(m[1]) - num(m[2]) - before(x, "pending"), failed: num(m[2]), broken: before(x, "errors? occurred") })),
  // Maven says it for each class and then once for all. Only the last kind has no class behind it
  (l) => sum(l, /^(?:\[\w+\]\s*)?Tests run: (\d+), Failures: (\d+), Errors: (\d+), Skipped: (\d+)\s*$/, (_, m) => ({ passed: num(m[1]) - num(m[2]) - num(m[3]) - num(m[4]), failed: num(m[2]) + num(m[3]), broken: 0 })),
  // PHPUnit: "OK (5 tests, 9 assertions)" or "Tests: 5, Assertions: 9, Errors: 1, Failures: 1."
  (l) => sum(l, /^OK \((\d+) tests?, \d+ assertions?\)|^Tests: \d+, Assertions: \d+/, (x, m) => { const bad = after(x, "Errors") + after(x, "Failures"); return { passed: m[1] ? num(m[1]) : after(x, "Tests") - bad - after(x, "Skipped") - after(x, "Incomplete"), failed: bad, broken: 0 }; }),
  // dotnet: "Passed!  - Failed:     0, Passed:     5, Skipped:     0, Total:     5"
  (l) => sum(l, /^\s*(?:Passed|Failed)!\s+- Failed:/, (x) => ({ passed: after(x, "Passed"), failed: after(x, "Failed"), broken: 0 })),
];
/** How many tests the programs in these lines say they ran. */
function count(lines: string[]): Count {
  const found = READERS.map((r) => r(lines)).filter((x) => x !== null);
  return found.length ? found.reduce((a, b) => ({ passed: a.passed + b.passed, failed: a.failed + b.failed, broken: a.broken + b.broken })) : null;
}
/** The names of tests that failed, as the program writes them. */
const FAILED = [LOST, /^(?:FAILED|ERROR) (\S+::\S.*?)(?: - .*)?$/, /^(?:FAIL|ERROR): (.+)$/, /^not ok \d+ - (.+?)(?: #.*)?$/, /^✖ (.+?)(?: \([\d.]+ms\))?$/, /^\s+● (.+ › .+)$/, /^\s*(?:FAIL|×)\s{1,2}(\S.* > .+)$/, /^test (\S+) \.\.\. FAILED$/, /^--- FAIL: (\S+)/, /^rspec (\S+)/, /^\[ERROR\]\s+(\S+).*<<< (?:FAILURE|ERROR)!/, /^\d+\) (\w[\w\\]*::\w+)/];

function namesIn(lines: string[]): string[] {
  const names = new Set<string>(); let file = "";
  for (const l of lines) {
    // Jest names the file first, and then says that it could not be loaded.
    file = l.match(/^\s*FAIL\s+(\S+)/)?.[1] ?? file; if (file && /^\s+● Test suite failed to run/.test(l)) { names.add(file); continue; }
    for (const r of FAILED) { const m = l.match(r); if (m) { names.add(m[1]!.trim()); break; } }
  }
  return [...names];
}

/** A test program has begun here. Without a count behind it, it never got to its end. */
const BEGUN = /^\s*RUN\s+v\d|^=+ test session starts =+$|^TAP version \d|^(?:✔|✖) .+ \([\d.]+ms\)$|^(?:not )?ok \d+ |^\s*(?:PASS|FAIL)\s+\S+\.\w+|^Running \d+ tests? using /;
/** Program after program in one part, such as Vitest in two folders: the last that begins has to end. */
const BEGINS = /^\s*RUN\s+v\d/, ENDS = /^\s*Tests\s{2,}(?:.*\(\d+\)|no tests)|^No test files found/;
const NONE = /^No tests? (?:files? )?(?:found|were found)|^\s*0 passing\b|^(?:#|ℹ) tests 0$|\bno tests ran\b/i;

/** Reads how many tests ran. Null means that no known program said it, and that is never taken for a success. */
export function tally(output: string): Tally | null {
  const lines = colourless(output).split(/\r?\n/).map((l) => l.slice(0, 500)), { rest, parts } = apart(lines);
  const out: Tally = { passed: 0, failed: 0, broken: 0, names: [] }, names = new Set<string>(namesIn(rest)), silent = new Set<string>();
  const add = (x: Counted) => { out.passed += x.passed; out.failed += x.failed; out.broken += x.broken; };
  const own = count(rest), each = parts.map((p) => ({ ...p, counts: count(p.lines) })), tasks = new Set(each.filter((p) => p.counts).map((p) => p.task));
  let said = own !== null; if (own) add(own);
  for (const p of each) {
    const c = p.counts, tests = c !== null || tasks.has(p.task) || /test/i.test(p.task); if (!tests) continue;
    if (c) { add(c); said = true; for (const n of namesIn(p.lines)) names.add(`${p.name}: ${n}`); }
    // A command that ended well did get there, even if nothing in it is known here.
    const begun = p.end !== "done" && (p.lines.findLastIndex((l) => BEGINS.test(l)) > p.lines.findLastIndex((l) => ENDS.test(l)) || (!c && p.lines.some((l) => BEGUN.test(l)) && !p.lines.some((l) => NONE.test(l))));
    // A part that failed although none of its tests did was not tested to its end either.
    const why = p.end === "cut" || begun ? "did not get to its end" : p.end === "failed" && !c?.failed && !c?.broken ? "its command failed, but no test did" : "";
    if (why) { if (!c?.broken) out.broken++; names.add(`${p.name}: ${why}`); said = true; }
    else if (!c && p.end !== "unknown" && !p.lines.some((l) => NONE.test(l))) silent.add(p.name);
  }
  // What a runner of workspaces left out. pnpm stops at the first failure, and Turborepo counts more tasks than it showed.
  if (parts.length) {
    if (rest.some((l) => /ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL/.test(l))) silent.add("packages that pnpm did not start after the first failure, if there are any");
    const hidden = Math.max(0, ...rest.map((l) => num(l.match(/^\s*Tasks:\s+\d+ successful, (\d+) total/)?.[1]))) - parts.filter((p) => p.end !== "unknown").length;
    if (hidden > 0) silent.add(`${hidden} more ${hidden === 1 ? "task" : "tasks"} of Turborepo`);
  }
  return said ? { ...out, names: [...names], ...(silent.size ? { silent: [...silent] } : {}) } : null;
}
