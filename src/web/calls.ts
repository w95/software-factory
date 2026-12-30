import { sumOf, type Attempt, type Ledger, type LedgerRun, type Sum } from "../costs/ledger.ts";
import { modelName, type Call } from "../runner/gateway.ts";
import { html, type Raw } from "./html.ts";
import { cached, many, nameOf, small, STATE, when } from "./pages.ts";
import { gateName } from "./view.ts";

/** Never a dollar sign for a price that nobody told us, and never a partial sum that looks like a whole one. */
const charged = (s: Sum) => (s.charged === null ? "not known" : s.known === s.calls ? small(s.charged) : `${small(s.charged)} for ${s.known} of ${s.calls} calls`);
const exact = (n: number) => `$${n.toFixed(n > 0 && n < 0.00005 ? 7 : 4)}`;
const count = (n: number) => (n === 1 ? "One call" : `${n} calls`);
const unanswered = (s: Sum) => (s.unanswered ? `${s.unanswered === s.calls ? (s.calls === 1 ? "it" : "all of them") : `${s.unanswered} of them`} got no answer` : "");
/** What attempts that did not pass cost. A part whose result nobody knows is named, and never looks like zero. */
function notPassed(r: Pick<LedgerRun, "sum" | "failed" | "unknown" | "undecided">): string {
  const { sum, failed, unknown, undecided } = r, decided = sum.calls > unknown.calls + undecided.calls;
  if (!decided && !undecided.calls) return "not known";
  if (!decided && !unknown.calls) return "not decided yet";
  // Calls that cost nothing, such as those without an answer, cannot change a known amount.
  const rest = [[unknown, "not known"], [undecided, "not decided yet"]] as const;
  return [decided ? small(failed.usd) : "", ...rest.filter(([s]) => s.calls && (s.usd || !decided)).map(([s, word]) => `${word} for ${decided ? "another " : ""}${small(s.usd)}`)].filter(Boolean).join(", ");
}
const RESULT: Record<Attempt["result"], string> = { working: "Working", finished: "Finished", failed: "Failed", "cut off": "Cut off", unknown: "Not known" };
const attemptName = (a: Attempt) => `${a.stage ? `${a.stage}${a.try ? `, ${a.try === 1 ? "first try" : `repair ${a.try - 1}`}` : ""}` : "Before keys had labels"}${a.component ? `, ${a.component}` : ""}`;
function outcome(a: Attempt): string {
  if (!a.try || a.result !== "finished") return RESULT[a.result];
  const bad = a.gates.filter((g) => g.outcome === "fail" || g.outcome === "error").map((g) => gateName(g.id)).join(", ");
  return a.passed ? (bad ? `Passed with a warning: ${bad}` : "Passed") : bad ? `Sent back: ${bad}` : "Finished, not checked yet";
}
const sums = (s: Sum) => html`<td>${s.calls}</td><td>${small(s.usd)}</td><td>${charged(s)}</td><td>${many(s.input)}</td><td>${cached(s)}</td><td>${many(s.output)}</td>`;
const HEAD = html`<th scope="col">Result</th><th scope="col">Calls</th><th scope="col">Counted</th><th scope="col">Charged</th><th scope="col">Tokens read</th><th scope="col">From cache</th><th scope="col">Tokens written</th>`;

/** The month once more, built from every single call. "daily" is LiteLLM's own total, which the numbers above it come from. */
export function ledger(l: Ledger, daily: number, read: Date | null): Raw {
  if (!read) return html`<h2>Every call</h2><p class="quiet">The engine has not read the single calls yet.</p>`;
  const s = l.sum, gap = Math.abs(s.usd - daily) >= 0.005;
  return html`<h2>Every call</h2><p>${count(s.calls)} in ${nameOf(l.month)}${s.unanswered ? `, ${unanswered(s)}` : ""}. LiteLLM counted ${small(s.usd)}. ${s.charged === null ? (s.calls ? "What the providers really charged is not known." : "") : s.known === s.calls ? `The providers charged ${small(s.charged)}.` : `The charged price is known for ${s.known} of them: ${small(s.charged)}, where LiteLLM counted ${small(s.usd_known)}.`}</p>
<p class="quiet">Counted is LiteLLM's number: tokens times the list price. Charged is what the provider says that it took. Where it did not say so, the price is not known, which does not mean that it is the same. Read ${when(read)}.</p>
${gap ? html`<p class="alarm">The single calls add up to ${small(s.usd)}, but LiteLLM's daily totals say ${small(daily)}. One of them is not complete.</p>` : ""}
${l.products.map((p) => html`<h3>${p.title}</h3><div class="scroll"><table class="sums tree"><thead><tr><th scope="col">Run, stage and try</th>${HEAD}</tr></thead>${p.runs.map((r) => html`<tbody><tr><th scope="row"><a href="/costs/runs/${r.id}">${r.title}</a></th><td>${r.merged.length ? "Merged" : STATE[r.state]}</td>${sums(r.sum)}</tr>${r.attempts.map((a) => html`<tr class="part"><th scope="row">${attemptName(a)} <span class="quiet">${a.role}</span></th><td class="words">${outcome(a)}</td>${sums(a.sum)}</tr>`)}</tbody>`)}</table></div>`)}
${l.other.sum.calls ? html`<p><a href="/costs/other/${l.month}">${count(l.other.sum.calls)} outside of runs</a>: counted ${small(l.other.sum.usd)}, charged ${charged(l.other.sum)}.</p>` : ""}
${l.merged.length ? html`<h2>What each merged change cost</h2><p class="quiet">The whole run, with the attempts that did not pass, and with calls from other months. Not known: the log cannot say to which attempt the calls belong, for example because their key had no labels.</p><div class="scroll"><table class="sums"><thead><tr><th scope="col">Merged change</th><th scope="col">Counted</th><th scope="col">Charged</th><th scope="col">Counted for attempts that did not pass</th></tr></thead><tbody>${l.merged.map((x) => html`<tr><th scope="row"><a href="/costs/runs/${x.run}">${x.title}</a></th>${x.sum.calls ? html`<td>${small(x.sum.usd)}</td><td>${charged(x.sum)}</td><td class="words">${notPassed(x)}</td>` : html`<td>not known</td><td>not known</td><td>not known</td>`}</tr>`)}</tbody></table></div>` : ""}`;
}

const plain = (n: number) => n.toLocaleString("en");
const row = (c: Call) => html`<tr><th scope="row"><time datetime="${c.start}">${c.start.slice(0, 19).replace("T", " ")}</time><span class="quiet">${c.id}</span></th><td>${exact(c.usd)}<span class="quiet">${c.parts ? `${exact(c.parts.input)} read, ${exact(c.parts.output)} written` : ""}</span></td><td>${c.charged === null ? "not known" : exact(c.charged)}</td>
<td>${modelName(c.model)}<span class="quiet">${c.provider ? `run by ${c.provider}` : c.via ? `through ${c.via}` : ""}</span></td><td>${c.ok ? "Answered" : `Failed${c.error ? ` (${c.error})` : ""}`}</td><td>${c.ms === null ? "" : `${(c.ms / 1000).toFixed(1)} s`}</td>
<td>${plain(c.input)}<span class="quiet">${plain(c.cache_read)} from cache, ${plain(c.cache_write)} to cache</span></td><td>${plain(c.output)}<span class="quiet">${c.reasoning === null ? "" : `${plain(c.reasoning)} for thinking`}</span></td></tr>`;
const rows = (calls: Call[]) => html`<div class="scroll"><table class="sums calls"><thead><tr><th scope="col">Began (UTC)</th><th scope="col">Counted</th><th scope="col">Charged</th><th scope="col">Model</th><th scope="col">Result</th><th scope="col">Took</th><th scope="col">Tokens read</th><th scope="col">Tokens written</th></tr></thead><tbody>${calls.map(row)}</tbody></table></div>`;
const total = (s: Sum) => `${count(s.calls)}${s.unanswered ? ` (${unanswered(s)})` : ""}, counted ${small(s.usd)}, charged ${charged(s)}`;

/** Every call of one run, attempt by attempt. */
export const runCalls = (r: LedgerRun): Raw => html`<p class="quiet"><a href="/costs">Costs</a></p><h1>Calls of <a href="/runs/${r.id}">${r.title}</a></h1>
<p>${total(r.sum)}. ${r.merged.length ? "Merged" : STATE[r.state]}. ${r.failed.calls || r.unknown.calls || r.undecided.calls ? `Attempts that did not pass: ${notPassed(r)}.` : ""}</p><p class="quiet">Under each time is the name of the call in LiteLLM, for its page Logs. The price of what was read includes the cache.</p>
${r.attempts.map((a) => html`<h2>${attemptName(a)}</h2><p>${outcome(a)}. ${total(a.sum)}. <span class="quiet">${a.role}</span></p>${rows(a.calls)}`)}`;
/** Calls of a month that belong to no run, such as a comparison of models. */
export const otherCalls = (month: string, calls: Call[]): Raw => html`<p class="quiet"><a href="/costs?month=${month}">Costs in ${nameOf(month)}</a></p><h1>Calls outside of runs</h1><p>${total(sumOf(calls))}.</p>${calls.length ? rows(calls) : ""}`;
