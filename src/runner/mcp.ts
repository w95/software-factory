/** One conversation with an MCP server over HTTP. It throws McpError with the status when the server does not answer as it should. */
export class McpError extends Error { status: number; constructor(message: string, status = 0) { super(message); this.status = status; } }

export async function connect(url: string, token?: string): Promise<(method: string, params?: object) => Promise<any>> {
  let session: string | null = null, version: string | null = null, id = 0;
  const ask = async (method: string, params?: object, note = false): Promise<any> => {
    const r: Response = await fetch(url, { method: "POST", signal: AbortSignal.timeout(30_000), headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(token ? { authorization: `Bearer ${token}` } : {}), ...(session ? { "mcp-session-id": session } : {}), ...(version ? { "mcp-protocol-version": version } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", ...(note ? {} : { id: ++id }), method, ...(params ? { params } : {}) }) })
      .catch((e) => { throw new McpError(`does not answer: ${e.cause?.message ?? e.message}`); });
    session = r.headers.get("mcp-session-id") ?? session;
    const text = await r.text();
    if (!r.ok) throw new McpError(text.slice(0, 200), r.status);
    if (note) return null;
    const lines = (r.headers.get("content-type") ?? "").includes("event-stream") ? text.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5)) : [text];
    const answer = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((x) => x?.id === id);
    if (!answer || answer.error) throw new McpError(`did not understand ${method}: ${answer?.error?.message ?? text.slice(0, 200)}`, r.status);
    return answer.result;
  };
  version = (await ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "factory", version: "1" } })).protocolVersion;
  await ask("notifications/initialized", undefined, true);
  return ask;
}
