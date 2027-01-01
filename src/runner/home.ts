import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { Evidence } from "../engine/types.ts";
import { vaultKind } from "./vault.ts";

const PICTURE = 1024 * 1024;
/** Everything private to this machine: keys, copies of repositories, evidence. Never inside a factory folder. */
export class Home {
  readonly dir: string;
  constructor(dir = process.env.FACTORY_HOME ?? path.join(homedir(), ".software-factory")) { this.dir = path.resolve(dir); }
  at = (...p: string[]) => path.join(this.dir, ...p);
  /** Where a key file is. In a cluster the keys come from a secret, in a folder of their own that cannot be written. */
  key = (name: string) => (existsSync(this.at("keys", name)) ? this.at("keys", name) : this.at(name));

  /** The keys read from the vault, once it is opened. */
  opened: Record<string, string> | null = null;
  /** Names and values of the keys: from the vault if this factory uses one, else from secrets.env. */
  secrets(): Record<string, string> {
    if (this.opened) return this.opened;
    // Falling back to the file would quietly use an old key.
    if (vaultKind(this) === "openbao") throw new Error("the keys are in the vault, and it was not opened yet");
    return this.fromFile();
  }
  fromFile(): Record<string, string> {
    const file = this.key("secrets.env");
    if (!existsSync(file)) return {};
    return Object.fromEntries(readFileSync(file, "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#") && l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim().replace(/^(['"])(.*)\1$/, "$2")] as const).filter(([, v]) => v));
  }
  /** Makes the keys the factory uses for itself, once. */
  prepare() {
    // The gateway runs as another user and must read this folder. It holds only names.
    mkdirSync(this.at("gateway"), { recursive: true, mode: 0o755 });
    for (const d of ["evidence", "repos", "attempts"]) mkdirSync(this.at(d), { recursive: true, mode: 0o700 });
    if (!existsSync(this.key("attempt.key"))) writeFileSync(this.at("attempt.key"), randomBytes(32).toString("hex"), { mode: 0o600 });
    // LiteLLM's own key. With it everything in the gateway can be changed, so no sandbox ever sees it.
    if (!existsSync(this.key("gateway.key"))) writeFileSync(this.at("gateway.key"), `sk-${randomBytes(32).toString("hex")}`, { mode: 0o600 });
    if (!existsSync(this.key("litellm-db.key"))) writeFileSync(this.at("litellm-db.key"), randomBytes(32).toString("hex"), { mode: 0o600 });
  }

  /** What the engine must remember about an attempt, kept where no agent can change it. */
  recall<T>(label: string): T | null { const f = this.at("attempts", `${label}.json`); return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null; }
  remember(label: string, value: object) { const f = this.at("attempts", `${label}.json`); writeFileSync(`${f}.new`, JSON.stringify(value), { mode: 0o600 }); renameSync(`${f}.new`, f); }

  /** Removes known secret values from a text. */
  blank(text: string, more: string[] = []): string { for (const value of [...Object.values(this.fromFile()), ...Object.values(this.opened ?? {}), ...more]) if (value.length >= 8) text = text.replaceAll(value, "[hidden]"); return text; }

  /** Saves a file as evidence. Known secret values are blanked first. A picture is kept as it is, so it may only come from a sandbox that has no key. */
  save(key: string, name: string, content: string | Buffer, hide: string[] = []): Evidence {
    if (typeof content !== "string" && content.length > PICTURE) throw new Error(`${name} is larger than 1 MB`);
    const text = typeof content === "string" ? this.blank(content, hide) : content;
    const file = path.join("evidence", key.replace(/[^a-zA-Z0-9/_-]/g, "_"), name);
    mkdirSync(path.dirname(this.at(file)), { recursive: true });
    writeFileSync(this.at(file), text);
    return { name, path: file, sha256: createHash("sha256").update(text).digest("hex") };
  }
}
