import { writeFileSync } from "node:fs";
import path from "node:path";
import type { Definition, ToolServer } from "./engine/types.ts";
import { FactoryError } from "./quality/util.mjs";
import type { Home } from "./runner/home.ts";
import { LOCK, readApproved, type Approved } from "./runner/litellm.ts";

type Tool = Approved[string][string];
/** Asks an MCP server which tools it offers. */
export async function offered(name: string, t: ToolServer, token?: string): Promise<Record<string, Tool>> {
  let session: string | null = null, version: string | null = null, id = 0;
  const ask = async (method: string, params?: object, note = false): Promise<any> => {
    const r: Response = await fetch(t.url, { method: "POST", signal: AbortSignal.timeout(30_000), headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(token ? { authorization: `Bearer ${token}` } : {}), ...(session ? { "mcp-session-id": session } : {}), ...(version ? { "mcp-protocol-version": version } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", ...(note ? {} : { id: ++id }), method, ...(params ? { params } : {}) }) })
      .catch((e) => { throw new FactoryError(`${name} does not answer: ${e.cause?.message ?? e.message}`); });
    session = r.headers.get("mcp-session-id") ?? session;
    const text = await r.text();
    if (!r.ok) throw new FactoryError(`${name} answered ${r.status}. ${r.status === 401 || r.status === 403 ? `Is the value of ${t.secret ?? "its key"} right?` : text.slice(0, 200)}`);
    if (note) return null;
    const lines = (r.headers.get("content-type") ?? "").includes("event-stream") ? text.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5)) : [text];
    const answer = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((x) => x?.id === id);
    if (!answer || answer.error) throw new FactoryError(`${name} did not understand ${method}: ${answer?.error?.message ?? text.slice(0, 200)}`);
    return answer.result;
  };
  version = (await ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "factory", version: "1" } })).protocolVersion;
  await ask("notifications/initialized", undefined, true);
  const found: Record<string, Tool> = {};
  for (let cursor: string | undefined, page = 0; page < 50; page++) {
    const r = await ask("tools/list", cursor ? { cursor } : {});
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
    if (t.secret && !have[t.secret]) { say(`${name}: ${t.secret} has no value, so it cannot be asked.`); open++; if (known[name]) next[name] = known[name]; continue; }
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
