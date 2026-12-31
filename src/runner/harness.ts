import type { Role } from "../engine/types.ts";

export interface Job { role: Role; models: string; tools: string; key: string; pass: string | null; }
/** One coding agent program. To add another: write one of these and its image in infra/. */
export interface Harness {
  image: string;
  files(job: Job): Record<string, string>;
  env(job: Job): Record<string, string>;
  /** Reads its instructions from /task/prompt.md and writes its conversation to standard output. */
  command(job: Job): string;
}
const quote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;

const claudeCode: Harness = {
  image: "factory/claude-code:2",
  files: (j) => ({ "/task/mcp.json": JSON.stringify({ mcpServers: j.pass ? { factory: { type: "http", url: j.tools, headers: { Authorization: "Bearer ${FACTORY_PASS}" } } } : {} }) }),
  env: (j) => ({
    ANTHROPIC_BASE_URL: j.models, ANTHROPIC_AUTH_TOKEN: j.key, ANTHROPIC_MODEL: j.role.model,
    // Its small helper calls must use a model this attempt may use.
    ANTHROPIC_DEFAULT_HAIKU_MODEL: j.role.model, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", ENABLE_TOOL_SEARCH: "false",
    ...(j.pass ? { FACTORY_PASS: j.pass } : {}),
  }),
  // Its own permission questions are off: nobody is there to answer, and the sandbox is the limit.
  command: (j) => `claude -p --model ${quote(j.role.model)} --mcp-config /task/mcp.json --strict-mcp-config --permission-mode bypassPermissions --output-format stream-json --verbose < /task/prompt.md`,
};
export const HARNESS: Record<string, Harness> = { "claude-code": claudeCode };
