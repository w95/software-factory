import type { Component } from "../engine/types.ts";
import { ranNothing } from "./checks.ts";
import { folder, quote } from "./runner.ts";
import type { Box } from "./sandbox.ts";

/** At least one test in the file works, so its preparation does too. */
const SOME_PASS = /\b[1-9]\d* (?:passed|passing)\b|^(?:#|ℹ) pass [1-9]/m;
/** A test that cannot even start says nothing about the code. */
const BROKEN = /SyntaxError|IndentationError|ModuleNotFoundError|ImportError|ERR_MODULE_NOT_FOUND|Cannot find module|fixture '[^']+' not found|errors? during collection|no tests ran|collected 0 items/;
/** The single tests that failed, where the output names them. */
export const failing = (output: string) => [...new Set([...output.matchAll(/^FAILED (\S+)/gm)].map((m) => m[1]!))];
/** A new file below the folder of the component. */
export const usablePath = (p: string) => /^[\w][\w./-]*$/.test(p) && !p.split("/").includes("..");

export interface Ran { outcome: "pass" | "fail" | "broken"; output: string; }
/** Writes one test file into the placed code and runs it alone, with the "proof" command of the product file. "looked_for" is an exception that belongs there, even if it looks like a test that cannot start. */
export async function runTest(box: Box, id: string, c: Component, env: Record<string, string>, test: { path: string; text: string }, looked_for = ""): Promise<Ran & { code: number }> {
  const at = folder(id, c); await box.write({ [`${at}/${test.path}`]: test.text });
  const r = await box.run(`cd ${quote(at)} && ${c.commands.proof!.replaceAll("{file}", quote(test.path))}`, { env, seconds: 300 }).catch((e: Error) => ({ code: -1, output: e.message }));
  const words = looked_for ? r.output.replaceAll(looked_for, "") : r.output;
  return { code: r.code, output: r.output, outcome: r.code === 0 ? (/no tests ran|collected 0 items/.test(r.output) || ranNothing(r.output) ? "broken" : "pass") : r.code < 0 || r.code > 100 || BROKEN.test(words) ? "broken" : "fail" };
}
/**
 * Two tests with the same preparation. The control must pass, which shows that the preparation works. The proof must fail, twice.
 * "strict" wants every test of the control to pass. Otherwise a control that also holds the failing test still shows that the rest works.
 */
export async function controlAndProof(run: (text: "control" | "proof") => Promise<Ran>, strict = false): Promise<{ shown: true; outputs: string[] } | { shown: false; why: string }> {
  const control = await run("control"), outputs: string[] = [];
  if (control.outcome === "broken" || (control.outcome === "fail" && (strict || !SOME_PASS.test(control.output)))) return { shown: false, why: "its test does not work: the control fails too" };
  for (let k = 0; k < 2; k++) { const r = await run("proof"); if (r.outcome !== "fail") return { shown: false, why: r.outcome === "pass" ? "its test passes, so the problem does not show" : "its test does not work" }; outputs.push(r.output); }
  return { shown: true, outputs };
}
