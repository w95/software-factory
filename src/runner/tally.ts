/** What a test program says at its end. "broken" are files or tests that could not even begin. */
export interface Tally { passed: number; failed: number; broken: number; names: string[]; }
type Count = Omit<Tally, "names"> | null;

const num = (v: string | undefined) => Number(v ?? 0) || 0;
/** The number before a word, such as 3 in "3 failed, 10 passed". */
const before = (line: string, word: string) => num(line.match(new RegExp(`\\b(\\d+) ${word}`))?.[1]);
const after = (line: string, word: string) => num(line.match(new RegExp(`\\b${word}:\\s*(\\d+)`))?.[1]);
/** The sum over all lines that match. Several programs, or several packages, may run in one command. */
function sum(lines: string[], test: RegExp, read: (line: string, m: RegExpMatchArray) => Omit<Tally, "names">): Count {
  let out: Count = null;
  for (const l of lines) { const m = l.match(test); if (!m) continue; const x = read(l, m); out = out ? { passed: out.passed + x.passed, failed: out.failed + x.failed, broken: out.broken + x.broken } : x; }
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
  (l) => sum(l, /^Tests:\s+.*\b\d+ total/, (x) => ({ passed: before(x, "passed"), failed: before(x, "failed"), broken: 0 })),
  // Vitest: "Tests  1 failed | 5 passed (6)"
  (l) => sum(l, /^\s*Tests\s{2,}.*\(\d+\)/, (x) => ({ passed: before(x, "passed"), failed: before(x, "failed"), broken: 0 })),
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
/** The names of tests that failed, as the program writes them. */
const FAILED = [/^(?:FAILED|ERROR) (\S+::\S.*?)(?: - .*)?$/, /^(?:FAIL|ERROR): (.+)$/, /^not ok \d+ - (.+?)(?: #.*)?$/, /^✖ (.+?)(?: \([\d.]+ms\))?$/, /^\s+● (.+ › .+)$/, /^\s*(?:FAIL|×)\s{1,2}(\S.* > .+)$/, /^test (\S+) \.\.\. FAILED$/, /^--- FAIL: (\S+)/, /^rspec (\S+)/, /^\[ERROR\]\s+(\S+).*<<< (?:FAILURE|ERROR)!/, /^\d+\) (\w[\w\\]*::\w+)/];

/** Reads how many tests ran. Null means that no known program said it, and that is never taken for a success. */
export function tally(output: string): Tally | null {
  const lines = output.replace(/\u001b\[[\d;]*[A-Za-z]/g, "").split(/\r?\n/).map((l) => l.slice(0, 500));
  const found = READERS.map((r) => r(lines)).filter((x) => x !== null);
  if (!found.length) return null;
  const all = found.reduce((a, b) => ({ passed: a.passed + b.passed, failed: a.failed + b.failed, broken: a.broken + b.broken }));
  const names = new Set<string>(); for (const l of lines) for (const r of FAILED) { const m = l.match(r); if (m) { names.add(m[1]!.trim()); break; } }
  return { ...all, names: [...names] };
}
