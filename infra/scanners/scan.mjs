// Scans the files of a change before and after it, and reports only what the change adds.
// /scan/old and /scan/new hold the touched files. The result goes to /scan/result.json, without any secret in it.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const locks = JSON.parse(readFileSync("/scan/locks.json", "utf8"));
function tool(name, args, good) {
  const r = spawnSync(name, args, { cwd: "/scan", encoding: "utf8", maxBuffer: 256 * 1024 * 1024, timeout: 600_000 });
  if (r.error || !good.includes(r.status)) throw new Error(`${name} stopped with ${r.status ?? r.error?.message}: ${String(r.stderr).trim().slice(-600)}`);
  return r.stdout;
}
const line = (side, file, n) => { try { return readFileSync(path.join("/scan", side, file), "utf8").split("\n")[n - 1]?.trim() ?? ""; } catch { return ""; } };
const hash = (s) => createHash("sha256").update(s).digest("hex");
/** Takes away what was there before. A moved or renamed line is not new, and a second copy is. */
function added(before, after) {
  const seen = new Map(); for (const f of before) seen.set(f.key, (seen.get(f.key) ?? 0) + 1);
  return after.filter((f) => { const n = seen.get(f.key) ?? 0; seen.set(f.key, n - 1); return n <= 0; }).map(({ key, ...f }) => f);
}

function secrets(side) {
  const out = `/scan/leaks-${side}.json`;
  tool("gitleaks", ["dir", `/scan/${side}`, "--config", "/opt/scan/gitleaks.toml", "--gitleaks-ignore-path", "/nowhere", "--ignore-gitleaks-allow", "--report-format", "json", "--report-path", out, "--no-banner", "--exit-code", "0"], [0]);
  const found = JSON.parse(readFileSync(out, "utf8") || "[]"); rmSync(out);
  return found.map((f) => ({ key: `${f.RuleID} ${hash(f.Secret)}`, rule: f.RuleID, what: f.Description, file: path.relative(`/scan/${side}`, f.File), line: f.StartLine }));
}
function code(side) {
  const r = JSON.parse(tool("opengrep", ["scan", "--json", "--quiet", "--disable-nosem", "--no-git-ignore", "--semgrepignore-filename", ".no-such-file", "--timeout", "20", "--config", "/opt/scan/rules", `/scan/${side}`], [0, 1]));
  return r.results.filter((f) => f.extra.metadata?.category === "security" && f.extra.severity !== "INFO").map((f) => {
    const file = path.relative(`/scan/${side}`, f.path), rule = f.check_id.split(".").at(-1), n = f.start.line, sure = f.extra.metadata.confidence;
    return { key: `${rule} ${line(side, file, n)}`, rule, what: String(f.extra.message).replace(/\s+/g, " ").slice(0, 500), file, line: n, serious: sure === "HIGH" || sure === "MEDIUM" };
  });
}
function packages(side) {
  const all = locks.filter((f) => existsSync(path.join("/scan", side, f)));
  if (!all.length) return [];
  // 1 means that something was found, 128 that the files name no package.
  const r = tool("osv-scanner", ["scan", "source", "--format", "json", "--config", "/opt/scan/osv.toml", "--no-resolve", ...all.flatMap((f) => ["--lockfile", path.join("/scan", side, f)])], [0, 1, 128]);
  return (r.trim() ? JSON.parse(r).results ?? [] : []).flatMap((s) => s.packages.flatMap((p) => (p.groups ?? []).map((g) => {
    const known = (p.vulnerabilities ?? []).find((v) => g.ids.includes(v.id)), fixed = (known?.affected ?? []).filter((a) => a.package?.name === p.package.name).flatMap((a) => (a.ranges ?? []).filter((x) => x.type !== "GIT").flatMap((x) => (x.events ?? []).flatMap((e) => e.fixed ?? [])));
    const score = Number(g.max_severity || 0);
    return { key: `${p.package.ecosystem} ${p.package.name} ${g.ids.slice().sort()[0]}`, rule: g.ids[0], what: `${p.package.name} ${p.package.version}: ${known?.summary || String(known?.details ?? "known problem").replace(/\s+/g, " ").slice(0, 160)}${score ? ` (severity ${score} of 10)` : ""}${fixed.length ? `. Repaired in ${[...new Set(fixed)].slice(0, 4).join(", ")}` : ""}`, file: path.relative(`/scan/${side}`, s.source.path), line: 0, serious: score >= 7 || g.ids.some((i) => i.startsWith("MAL-")) };
  })));
}
writeFileSync("/scan/result.json", JSON.stringify({ secrets: added(secrets("old"), secrets("new")), code: added(code("old"), code("new")), packages: added(packages("old"), packages("new")) }));
