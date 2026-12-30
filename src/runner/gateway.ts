import { readFileSync } from "node:fs";
import path from "node:path";
import type { Role } from "../engine/types.ts";

/** LiteLLM answers for models and tools on one port. */
export const PORT = 4000;
export const PRICES = JSON.parse(readFileSync(path.join(import.meta.dirname, "../../infra/prices.json"), "utf8")).providers;
export const OPENROUTER = "https://openrouter.ai/api/v1";
export const PRICED = Object.values(PRICES as Record<string, { models: object }>).flatMap((p) => Object.keys(p.models));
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
/** Who an attempt works for. The gateway keeps this with the key, so its cost can be told apart later. */
export interface For { run: string; product: string; stage: string; role: string; }
/** What one key cost on one day (UTC), as the gateway counted it. "input" includes what was read from or written to the cache. */
export interface Cost extends For { key: string; day: string; model: string; usd: number; input: number; output: number; cache_read: number; cache_write: number; }
/** Where a sandbox finds the gateway. */
export interface Way { models: string; tools: string; ports: number[]; }
/** What the runner needs from a gateway: each attempt gets its own key with a budget, and its cost can be read back. */
export interface ModelGateway {
  way(host: string): Way;
  open(label: string, by: For, role: Role): Promise<Pass>;
  revoke(label: string): Promise<void>;
  spent(label: string): Promise<{ usd: number; calls: number }>;
  trouble(label: string): Promise<string | null>;
  /** Waits until the cost is complete. "answers" are the ids of the model's answers that the agent got; "cut" says that it was stopped in its work. */
  finalSpend(label: string, answers?: string[], cut?: boolean): Promise<number>;
  close(): Promise<void>;
}
