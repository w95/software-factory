// Every test file imports this first. All temporary folders of its tests, and of the programs that they start, then lie in one folder, which goes when the file has passed.
// After a failure it stays, because its files help to find the cause. So does the folder of a run that was killed. The next test file that starts later than KEEP removes them.
import { mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const KEEP = 2 * 3_600_000, NAME = /^factory-tests-(\d+)-\d+$/;
const gone = (dir: string) => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* something in it belongs to somebody else, or is still being written */ } };
/** Another user's process cannot be asked, but it is there. */
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code !== "ESRCH"; } };

/** Removes what dead runs left. What a living one uses stays, however old it is. */
export function sweep(base: string, now = Date.now()) {
  for (const f of readdirSync(base)) {
    const pid = Number(f.match(NAME)?.[1]); if (!pid || alive(pid)) continue;
    try { if (now - statSync(path.join(base, f)).mtimeMs > KEEP) gone(path.join(base, f)); } catch { /* another test file was faster */ }
  }
}

// A program that a test started inherits the folder, and must not remove it.
if (!process.env.FACTORY_TESTS_IN) {
  const base = tmpdir(), dir = path.join(base, `factory-tests-${process.pid}-${Date.now()}`);
  sweep(base); mkdirSync(dir); process.env.TMPDIR = process.env.FACTORY_TESTS_IN = dir;
  process.on("exit", (code) => { if (code) console.error(`The files of these tests stay in ${dir} for now`); else gone(dir); });
}
