import type { Check, Remark } from "../engine/types.ts";
import { labelOf, type Parts } from "./runner.ts";

/** Holds the scanners and their rules, and nothing of the product. Made from infra/scanners. */
export const SCANNERS = "factory/scanners:1";
const LOCKS = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lock|uv\.lock|poetry\.lock|Pipfile\.lock|pdm\.lock|requirements[\w.-]*\.txt|Cargo\.lock|go\.mod|Gemfile\.lock|composer\.lock|pom\.xml|gradle\.lockfile|packages\.lock\.json|mix\.lock|pubspec\.lock)$/;
interface Found { rule: string; what: string; file: string; line: number; serious?: boolean; }
const at = (f: Found) => `${f.file}${f.line ? `:${f.line}` : ""}`;

/**
 * Looks for keys, unsafe packages and risky code, before and after the change. Only what the change
 * adds counts. The scanners read files and run nothing of the product, and get no key. They have no
 * network, except when a list of packages changed: then they may ask api.osv.dev, and nobody else.
 */
export const securityScan = (p: Parts): Check => async (g) => {
  const c = g.product.components[g.component!]!, { base, patch } = g.artifact.body as { base: string; patch: string };
  const files = [...new Set([...await p.repos.touched(patch), ...[...patch.matchAll(/^(?:rename|copy) from (.+)$/gm)].map((m) => m[1]!)])], locks = files.filter((f) => LOCKS.test(f)), label = labelOf(`check ${g.key}`);
  const [old, now] = [await p.repos.files(c, base), await p.repos.files(c, base, patch)];
  await (await p.sandboxes.find(label))?.close();
  const box = await p.sandboxes.create(label, { image: SCANNERS, seconds: 1800, gateway: null, hosts: locks.length ? ["api.osv.dev"] : [] });
  try {
    await box.write({ "/scan/old.tgz": old, "/scan/new.tgz": now, "/scan/files.txt": files.map((f) => `./${f}`).join("\n") + "\n", "/scan/locks.json": JSON.stringify(locks) });
    // A new file is not in the old version, and a deleted one is not in the new version.
    const r = await box.run("cd /scan; for s in old new; do mkdir -p $s; tar -xzf $s.tgz -C $s --no-wildcards --verbatim-files-from -T files.txt 2> tar.txt || grep -qi 'not found in archive' tar.txt || { cat tar.txt; exit 3; }; done; find old new -type l -delete; node /opt/scan/scan.mjs", { seconds: 1200 });
    if (r.code !== 0) throw new Error(`the scan stopped: ${r.output.slice(-800)}`);
    const text = (await box.read("/scan/result.json"))!, { secrets, code: lines, packages } = JSON.parse(text) as Record<"secrets" | "code" | "packages", Found[]>;
    // Several rules often mean the same line. The most serious one says enough.
    const code = [...new Map([...lines].sort((a, b) => Number(a.serious) - Number(b.serious)).map((f) => [at(f), f])).values()];
    const bad = [
      ...secrets.map((f) => `${at(f)} contains what looks like a real key (${f.rule}). Take it out. A key belongs in the secrets of the factory, and a test needs a value that is plainly invented`),
      ...packages.filter((f) => f.serious).map((f) => `${at(f)} adds ${f.what} (${f.rule})`),
      ...code.filter((f) => f.serious).map((f) => `${at(f)}: ${f.what} (${f.rule})`),
    ];
    const remarks: Remark[] = [...packages, ...code].filter((f) => !f.serious).slice(0, 8).map((f) => ({ title: `${at(f)}, ${f.rule}`, text: f.what }));
    return { pass: !bad.length, detail: bad.length ? `The change adds ${bad.length === 1 ? "a security problem" : `${bad.length} security problems`}:\n${bad.slice(0, 12).map((b) => `- ${b}`).join("\n")}` : `No new key${locks.length ? ", unsafe package" : ""} or risky code`, remarks, evidence: [p.home.save(g.key, "security.json", text)] };
  } finally { await box.close(); }
};
