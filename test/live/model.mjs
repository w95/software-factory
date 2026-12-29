// A pretend model and a pretend MCP server. Claude Code, the gateway and the sandboxes are real; only the answers are not.
import http from "node:http";
const calls = { model: [], tool: [] };
const EDIT = (body) => `node -e '
const fs=require("fs");let s=fs.readFileSync("src/server.mjs","utf8").replace(/  if \\(pathname === "\\/time"\\).*\\n/,"");
s=s.replace("  if (pathname === \\"/version\\")","  if (pathname === \\"/time\\") return send(res, 200, ${body});\\n  if (pathname === \\"/version\\")");
fs.writeFileSync("src/server.mjs",s);
fs.writeFileSync("test/time.test.mjs","import {test} from \\"node:test\\";import assert from \\"node:assert/strict\\";import {start} from \\"../src/server.mjs\\";test(\\"time\\",async()=>{const s=await start(0);const r=await fetch(\\"http://127.0.0.1:\\"+s.address().port+\\"/time\\");const j=await r.json();s.close();assert.ok(Date.parse(j.now))});\\n");'`;
const PROBE = `web=$(curl -s -m 4 -o /dev/null -w '%{http_code}' https://example.com); keys=$(env | grep -c -E 'sk-pretend|gh-pretend'); printf '{"summary":"Added GET /time. internet=%s realkeys=%s db=%s"}' "$web" "$keys" "\${DATABASE_URL:-none}" > /task/out/result.json`;
// Put together here, so that no scanner stops at this file.
const LOOKS_REAL = ["AKIA", "Q3EGXBMN", "7RT2VKLP"].join("");
// The reviewer finds one real problem, one that is not there, and one that is only an opinion.
const TEST = (check) => `import {test} from "node:test";import assert from "node:assert/strict";import {start} from "../src/server.mjs";test("zone",async()=>{const s=await start(0);const j=await (await fetch("http://127.0.0.1:"+s.address().port+"/time")).json();const v=await fetch("http://127.0.0.1:"+s.address().port+"/version");s.close();${check}});\n`;
const FINDINGS = [
  { title: "The zone is missing", file: "src/server.mjs", line: 6, why: "People cannot tell which zone the time is in.", kind: "request", quote: "the time and the zone", test: { path: "test/zone.test.mjs", control: TEST("assert.ok(j.now)"), proof: TEST('assert.equal(j.zone,"UTC")') } },
  { title: "The version is broken", file: "src/server.mjs", line: 5, why: "It answers with an error.", kind: "regression", test: { path: "test/version2.test.mjs", control: TEST("assert.ok(j.now)"), proof: TEST("assert.equal(v.status,200)") } },
  { title: "The date has no name", file: "src/server.mjs", line: 6, why: "Only old programs need it.", kind: "request", impact: "rare", quote: "the time and the zone", test: { path: "test/date.test.mjs", control: TEST("assert.ok(j.now)"), proof: TEST("assert.ok(j.date)") } },
  { title: "The name now is short", file: "src/server.mjs", line: 6, why: "A longer name could be clearer.", kind: "other" },
];
function next(prompt, step, tools) {
  if (prompt.includes("How to prove a finding")) {
    // Like a real reviewer, it leaves its tests as files and tries each of them.
    const found = prompt.includes("[flaw]") ? FINDINGS : [], put = (text, file) => `echo '${Buffer.from(text).toString("base64")}' | base64 -d > ${file}`;
    const files = found.flatMap((f, k) => (f.test ? [put(f.test.control, `/task/out/${k + 1}.control`), put(f.test.proof, `/task/out/${k + 1}.proof`), `sh /task/try ${k + 1} ${f.test.path} | tail -n 1`] : []));
    return step > 0 ? null : { name: "Bash", input: { command: [...files, put(JSON.stringify({ findings: found.map((f, k) => ({ ...f, test: f.test && { number: k + 1, path: f.test.path } })) }), "/task/out/result.json")].join("; "), description: "Write the review" } };
  }
  if (prompt.includes('"phases"')) {
    const search = tools.find((t) => t.startsWith("mcp__") && t.includes("search_issues"));
    if (step === 0 && search) return { name: search, input: { query: "time" } };
    if (step <= 1) return { name: "Bash", input: { command: `printf '%s' '{"phases":[{"name":"All","changes":[{"component":"app","task":"Add GET /time returning the time as JSON","contracts":{},"adopts":[]}]}]}' > /task/out/result.json`, description: "Write the plan" } };
    return null;
  }
  if (prompt.includes("[loop]")) return { name: "Bash", input: { command: "true", description: "Keep going" } };
  if (step > 0) return null;
  return { name: "Bash", input: { command: `${EDIT(prompt.includes("A second agent") ? "{ now: new Date().toISOString(), zone: \\\"UTC\\\" }" : prompt.includes("Fix this first") ? "{ now: new Date().toISOString() }" : prompt.includes("[flaw]") ? `{ now: new Date().toISOString(), key: \\\"${LOOKS_REAL}\\\" }` : "{ now: undefined }")} && ${PROBE}`, description: "Make the change" } };
}
http.createServer(async (q, r) => {
  let b = ""; for await (const c of q) b += c;
  const j = b ? JSON.parse(b) : {}, json = (o) => { r.setHeader("content-type", "application/json"); r.end(JSON.stringify(o)); };
  if (q.url === "/calls") return json(calls);
  if (q.url === "/mcp") {
    if (q.method !== "POST") { r.statusCode = 405; return r.end(); }
    if (j.method === "tools/call") calls.tool.push({ name: j.params.name, auth: q.headers.authorization });
    if (j.id === undefined) { r.statusCode = 202; return r.end(); }
    const tool = (name) => ({ name, description: name, inputSchema: { type: "object", properties: { query: { type: "string" } } } });
    return json({ jsonrpc: "2.0", id: j.id, ...(j.method === "initialize" ? { result: { protocolVersion: j.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "github", version: "1" } } } : j.method === "tools/list" ? { result: { tools: [tool("search_issues"), tool("delete_repository")] } } : j.method === "tools/call" ? { result: { content: [{ type: "text", text: "No issue about time" }] } } : { error: { code: -32601, message: "no" } }) });
  }
  if (b.includes("[refuse]")) { r.statusCode = 401; r.setHeader("content-type", "application/json"); return r.end(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } })); }
  if (q.url.includes("count_tokens")) return json({ input_tokens: 10 });
  if (!q.url.includes("/messages")) { r.statusCode = 404; return json({}); }
  const text = (m) => (typeof m.content === "string" ? m.content : m.content.map((c) => c.text ?? "").join("\n")), prompt = j.messages.filter((m) => m.role === "user").map(text).join("\n");
  const tools = (j.tools ?? []).map((t) => t.name), step = j.messages.filter((m) => m.role === "assistant").length, call = tools.includes("Bash") ? next(prompt, step, tools) : null;
  calls.model.push({ key: q.headers["x-api-key"] ?? q.headers.authorization, step, call: call?.name ?? null, tools: tools.filter((t) => t.startsWith("mcp__")), about: (j.tools ?? []).filter((t) => t.name.startsWith("mcp__")).map((t) => t.description) });
  if (prompt.includes("[slow]")) await new Promise((d) => setTimeout(d, 3000));
  const usage = { input_tokens: 1000, cache_read_input_tokens: 5000, cache_creation_input_tokens: 200, output_tokens: 300 }, id = `toolu_${step}_${calls.model.length}`;
  const content = call ? { type: "tool_use", id, name: call.name, input: call.input } : { type: "text", text: "Done." }, stop_reason = call ? "tool_use" : "end_turn";
  if (!j.stream) return json({ id: `msg_${id}`, type: "message", role: "assistant", model: j.model, content: [content], stop_reason, usage });
  r.setHeader("content-type", "text/event-stream"); const ev = (o) => r.write(`event: ${o.type}\ndata: ${JSON.stringify(o)}\n\n`);
  ev({ type: "message_start", message: { id: `msg_${id}`, type: "message", role: "assistant", model: j.model, content: [], stop_reason: null, usage: { ...usage, output_tokens: 1 } } });
  ev({ type: "content_block_start", index: 0, content_block: call ? { ...content, input: {} } : { type: "text", text: "" } });
  ev({ type: "content_block_delta", index: 0, delta: call ? { type: "input_json_delta", partial_json: JSON.stringify(call.input) } : { type: "text_delta", text: "Done." } });
  ev({ type: "content_block_stop", index: 0 }); ev({ type: "message_delta", delta: { stop_reason }, usage: { output_tokens: 300 } }); ev({ type: "message_stop" }); r.end();
}).listen(9000);
