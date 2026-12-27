// A tiny notes app. "leaky" looks finished but breaks AC-3; "hardcoded" fakes AC-1.
import { createServer } from "node:http";
export const TOKEN = "test-user-token";
export async function startApp({ sha = "a".repeat(40), mode = "good" } = {}) {
  const notes = new Map();
  const state = { sha };
  const server = createServer(async (req, res) => {
    const reply = (code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    let raw = ""; for await (const c of req) raw += c;
    const url = req.url;
    if (url === "/version") return reply(200, { sha: state.sha });
    if (url === "/away") { res.writeHead(302, { location: "http://127.0.0.1:1/steal" }); return res.end(); }
    const signedIn = req.headers.authorization === `Bearer ${TOKEN}`;
    let m;
    if (url === "/notes" && req.method === "POST") {
      if (!signedIn) return reply(401, { error: "sign_in" });
      const id = `n${notes.size + 1}`;
      notes.set(id, { text: JSON.parse(raw).text, shared: false });
      return reply(201, { id });
    }
    if ((m = url.match(/^\/notes\/(\w+)\/share$/)) && signedIn) { notes.get(m[1]).shared = true; return reply(200, { link: `/s/${m[1]}` }); }
    if ((m = url.match(/^\/notes\/(\w+)$/)) && signedIn) return reply(200, { text: mode === "hardcoded" ? "hello world" : notes.get(m[1]).text });
    if ((m = url.match(/^\/s\/([\w-]+)$/))) {
      const n = notes.get(m[1]);
      if (n?.shared) return reply(200, { text: n.text });
      if (n && mode === "leaky") return reply(403, { error: "private" });
      return reply(404, { error: "not_found" });
    }
    reply(404, { error: "not_found" });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${server.address().port}`, state, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}
/** Same method names and result shapes as SuperPlane's sdk.d.ts. */
export function fakeSdk({ description, prs, url, existing = [] }) {
  const calls = { statuses: [], checks: [], artifacts: [], tasks: [] };
  return { calls,
    tasks: { getCurrent: async () => ({ id: "t", key: "SF-1", title: "t", state: "open", url: "u", description, pull_requests: prs }),
      create: async (t) => { const created = !existing.includes(t.origin); if (created) calls.tasks.push(t); return { id: "x", key: "SF-9", created }; } },
    checks: { add: async ({ checks }) => { calls.checks.push(...checks); return { checks }; } },
    artifacts: { list: async () => ({ artifacts: url ? [{ id: "1", key: "preview-environment", type: "link", title: "Preview", created_at: "", url }] : [] }), add: async (a) => { calls.artifacts.push(a); return {}; } },
    github: { publishCommitStatus: async (s) => { calls.statuses.push(s); return {}; } } };
}
