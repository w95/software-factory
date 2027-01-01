import { readFileSync } from "node:fs";
import path from "node:path";
import type { Definition, Reach, Role, ToolServer } from "../engine/types.ts";

/** LiteLLM answers for models and tools on one port. */
export const PORT = 4000;
export const PRICES = JSON.parse(readFileSync(path.join(import.meta.dirname, "../../infra/prices.json"), "utf8")).providers;
export const OPENROUTER = "https://openrouter.ai/api/v1";
export const PRICED = Object.values(PRICES as Record<string, { models: object }>).flatMap((p) => Object.keys(p.models));
/**
 * The name to show for a model. In older lines LiteLLM wrote "anthropic/" before every name, also before those of
 * other makers. Stored lines keep what LiteLLM wrote. A name that really begins like this stays: it has a price of its
 * own, or nothing here knows what follows.
 */
export function modelName(written: string): string {
  const rest = written.startsWith("anthropic/") ? written.slice("anthropic/".length) : written;
  return !PRICED.includes(written) && (PRICED.includes(rest) || rest.includes("/")) ? rest : written;
}
/** Refusals that will not get better by asking again. */
export const FINAL: Record<number, string> = { 400: "the request was refused, for example because the account has no credit", 401: "the API key was not accepted", 403: "the API key may not use this model", 404: "the model does not exist" };
/**
 * Where model calls go. Anthropic directly when its key has a value; otherwise OpenRouter, which
 * accepts the same requests, the same model names and the same key header, at the same prices.
 */
export function modelSource(have: Record<string, string>, anthropicUrl?: string): { name: string; secret: string; url?: string } {
  if (anthropicUrl) return { name: "Anthropic", secret: "ANTHROPIC_API_KEY", url: anthropicUrl };
  if (!have.ANTHROPIC_API_KEY && have.OPENROUTER_API_KEY) return { name: "OpenRouter", secret: "OPENROUTER_API_KEY", url: OPENROUTER };
  return { name: "Anthropic", secret: "ANTHROPIC_API_KEY" };
}

/** Where calls go for models that Anthropic does not make. Null without a key for OpenRouter. */
export const otherSource = (have: Record<string, string>, anthropicUrl?: string) => (anthropicUrl ? { secret: "ANTHROPIC_API_KEY", url: anthropicUrl } : have.OPENROUTER_API_KEY ? { secret: "OPENROUTER_API_KEY", url: OPENROUTER } : null);

/** The key for model calls, and the one for tools when this attempt has tools. With LiteLLM both are the same. */
export interface Pass { key: string; tools: string | null; }
export interface Ask { model: string; max_tokens: number; system: string; messages: { role: "user" | "assistant"; content: string }[]; }
/** "id" is the gateway's name for the call. "whole" is false when the answer was cut off at max_tokens. */
export interface Answer { id: string; text: string; whole: boolean; }
/** Who an attempt works for. The gateway keeps this with the key, so its cost can be told apart later. */
export interface For { run: string; product: string; stage: string; role: string; }
/** What one key cost on one day (UTC), as the gateway counted it. "input" includes what was read from or written to the cache. */
export interface Cost extends For { key: string; day: string; model: string; usd: number; input: number; output: number; cache_read: number; cache_write: number; }
/**
 * One call of a model, as the gateway wrote it down. Only names, numbers and times, never a prompt, an answer or the
 * text of an error. "input" includes what was read from or written to the cache, as in Cost.
 */
export interface Call extends For {
  /** The gateway's own name for the call (request_id). */
  id: string;
  /** The label of the attempt, see label.ts. Empty for a key without labels. */
  attempt: string;
  model: string;
  /** Who ran the model, if the answer said so. OpenRouter chooses among several. */
  provider: string | null;
  /** The address that was asked, such as openrouter.ai. */
  via: string | null;
  start: string; ms: number | null; ok: boolean; /** The number of the refusal. */ error: string | null;
  input: number; output: number; cache_read: number; cache_write: number; /** Part of "output", if the provider said it. */ reasoning: number | null;
  /** Counted by LiteLLM: tokens times the list price. */
  usd: number;
  /** LiteLLM's own parts of it. "input" includes both cache parts, "output" includes reasoning. Null when it gave none. */
  parts: { input: number; output: number; cache_read: number; cache_write: number; reasoning: number } | null;
  /** What the provider says that it charged. Null means not known. It never means zero, or the same as counted. */
  charged: number | null;
}
/** Where a sandbox finds the gateway. */
export interface Way { models: string; tools: string; ports: number[]; }
/** The tool answered, and the answer is an error. Not used when nobody answered. */
export class ToolRefused extends Error {}
/** A search of the web is connected only when some product turned it on. */
export const inUse = (d: Pick<Definition, "products">, t: ToolServer) => t.limit !== "web" || Object.values(d.products).some((p) => p.research?.web);
/** What the runner needs from a gateway: each attempt gets its own key with a budget, and its cost can be read back. */
export interface ModelGateway {
  way(host: string): Way;
  /** "reach" is what tools with a limit may read for this key. Without "web" in it, the key has no tools for the web, whatever the role names. */
  open(label: string, by: For, role: Role, reach?: Reach): Promise<Pass>;
  /** Uses one tool in the way an agent does, with the key of open(). Throws ToolRefused when the tool itself says no. */
  tool(pass: Pass, name: string, args: Record<string, unknown>): Promise<string>;
  /** Asks a model once, with the key of open(). For work that needs no sandbox, because the model can do nothing but answer. */
  message(pass: Pass, ask: Ask, signal?: AbortSignal): Promise<Answer>;
  revoke(label: string): Promise<void>;
  spent(label: string): Promise<{ usd: number; calls: number }>;
  trouble(label: string): Promise<string | null>;
  /** Waits until the cost is complete. "answers" are the ids of the model's answers that the agent got; "cut" says that it was stopped in its work. */
  finalSpend(label: string, answers?: string[], cut?: boolean): Promise<number>;
  close(): Promise<void>;
}
