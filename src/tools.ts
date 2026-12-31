import { writeFileSync } from "node:fs";
import path from "node:path";
import type { Definition, ToolServer } from "./engine/types.ts";
import { FactoryError } from "./quality/util.mjs";
import type { Home } from "./runner/home.ts";
import { inUse } from "./runner/gateway.ts";
import { connect, McpError } from "./runner/mcp.ts";
import { LOCK, readApproved, type Approved } from "./runner/litellm.ts";

type Tool = Approved[string][string];
/** Asks an MCP server which tools it offers. */
export async function offered(name: string, t: ToolServer, token?: string): Promise<Record<string, Tool>> {
  const told = (e: unknown): never => { if (!(e instanceof McpError)) throw e; throw new FactoryError(e.status >= 400 ? `${name} answered ${e.status}. ${e.status === 401 || e.status === 403 ? `Is the value of ${t.secret ?? "its key"} right?` : e.message}` : `${name} ${e.message}`); };
  const ask = await connect(t.url, token).catch(told);
  const found: Record<string, Tool> = {};
  for (let cursor: string | undefined, page = 0; page < 50; page++) {
    const r = await ask("tools/list", cursor ? { cursor } : {}).catch(told);
    for (const x of r.tools) found[x.name] = { description: x.description ?? "", input_schema: x.inputSchema ?? {} };
    if (!(cursor = r.nextCursor)) break;
  }
  return found;
}

/** Shows what is new or changed since a person approved the tools, and saves it when asked to. True when nothing is open. */
export async function approveTools(home: Home, d: Definition, root: string, approve: boolean, say: (line: string) => void): Promise<boolean> {
  const known = readApproved(root), next: Approved = {}, have = home.secrets(); let open = 0;
  if (!Object.keys(d.tools).length) { say("This factory has no tools.yaml, so there is nothing to approve."); return true; }
  for (const [name, t] of Object.entries(d.tools)) {
    if (!inUse(d, t)) { say(`${name}: no product searches the web, so it was not asked.`); if (known[name]) next[name] = known[name]; continue; }
    if (t.secret && !t.optional && !have[t.secret]) { say(`${name}: ${t.secret} has no value, so it cannot be asked.`); open++; if (known[name]) next[name] = known[name]; continue; }
    const now = await offered(name, t, t.secret ? have[t.secret] : undefined); next[name] = {};
    for (const x of t.read) {
      const was = known[name]?.[x], is = now[x];
      if (!is) { say(`${name}.${x}: the server does not offer it.`); open++; if (was) next[name][x] = was; continue; }
      next[name][x] = is;
      if (was && JSON.stringify(was) === JSON.stringify(is)) continue;
      open++; say(`\n${name}.${x}: ${was ? "CHANGED since it was approved" : "new"}${was && was.description !== is.description ? `\n  before: ${was.description}` : ""}\n  ${was ? "now:    " : ""}${is.description}\n  parameters: ${Object.keys((is.input_schema as any).properties ?? {}).join(", ") || "none"}${was && JSON.stringify(was.input_schema) !== JSON.stringify(is.input_schema) ? " (changed)" : ""}`);
    }
  }
  if (!open) { say("All tools are as they were approved."); return true; }
  if (!approve) { say(`\nRead the texts above: agents will see them. If they are right, run the same command with --approve.`); return false; }
  writeFileSync(path.join(root, LOCK), `${JSON.stringify(next, null, 2)}\n`);
  say(`\nSaved in ${path.join(root, LOCK)}. Commit this file. Then use "up" again, so that the gateway knows it.`);
  return true;
}
