import type { Month, Tokens } from "./costs.ts";
import { STYLE_VERSION } from "./assets.ts";
import { showBetween, showPatch } from "./diff.ts";
import { html, type Raw } from "./html.ts";
import type { Definition } from "../engine/types.ts";
import { testInWords } from "../quality/requirements.mjs";
import { doubt, gateName, type Entry, type Question, type RunView, type Version } from "./view.ts";

const money = (n: number) => `$${n.toFixed(2)}`;
export const span = (s: number) => (s < 60 ? `${Math.max(1, Math.round(s))} s` : s < 3600 ? `${Math.round(s / 60)} min` : s < 86_400 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : `${Math.round(s / 86_400)} days`);
export const when = (d: Date): Raw => html`<time datetime="${d.toISOString()}">${d.toISOString().slice(0, 16).replace("T", " ")} UTC</time>`;
export const STATE: Record<string, string> = { queued: "In the queue", working: "Working", waiting: "Waits for you", finished: "Finished", stopped: "Stopped", failed: "Failed" };
const ANSWER: Record<string, string> = { approve: "Approve", stop: "Stop the run", retry: "Try again", override: "Accept anyway", continue: "Allow more budget" };

export function page(o: { title: string; seq: number; run?: string; engine: boolean; waiting: number; body: Raw }): string {
  return html`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${o.waiting ? `(${o.waiting}) ` : ""}${o.title}</title><link rel="stylesheet" href="/style.css?${STYLE_VERSION}"><script src="/page.js?${STYLE_VERSION}" defer></script></head>
<body data-seq="${o.seq}" data-run="${o.run ?? ""}"><a class="skip" href="#main">Skip to the content</a><header class="top"><a class="home" href="/">Software factory</a><nav><a href="/costs">Costs</a><a href="/new" class="button">New run</a></nav></header>
${o.engine ? "" : html`<p class="alarm" role="alert">The engine is not running, so nothing moves. Your answers are saved and count when it starts again.</p>`}
<p class="news" hidden role="status">There is news about this. <button type="button" class="plain">Show it</button></p><main id="main">${o.body}</main></body></html>`.text;
}

const route = (v: RunView) => html`<ol class="route" aria-label="Where it is">${v.stations.map((s) => html`<li class="${s.state}"><span>${s.id}</span></li>`)}</ol>`;
const line = (v: RunView) => html`<li class="job ${v.status.state}"><a href="/runs/${v.run.id}"><strong>${v.title}</strong><span class="quiet">${v.product}</span></a>${route(v)}<span class="facts"><span class="state">${STATE[v.status.state]}</span> <span>${money(v.status.cost_usd)}</span> ${v.started ? when(v.ended ?? v.started) : ""}</span>${v.status.outside.map((t) => html`<p class="quiet">${t}</p>`)}</li>`;
const about = (q: Question) => (q.why === "approval" ? (q.requirements ? "Approve the requirements?" : q.plan ? "Approve the plan?" : q.changes.length ? "Approve the change?" : "Approve this?") : q.why === "budget" ? "The budget is used up" : q.why === "month" ? "The monthly limit is reached" : "The factory needs your help");

export function home(views: RunView[], usage: string, app = false): Raw {
  const holds = views.flatMap((v) => v.questions.map((q) => ({ v, q }))), busy = views.filter((v) => ["working", "queued"].includes(v.status.state)), done = views.filter((v) => v.ended);
  return html`<h1>${holds.length ? (holds.length === 1 ? "One thing waits for you" : `${holds.length} things wait for you`) : "Nothing waits for you"}</h1><p class="quiet">${usage}${app ? html` <a href="/app/">Try the new page</a>` : ""}</p>
${holds.length ? html`<ul class="tags">${holds.map(({ v, q }) => html`<li class="tag"><a href="/runs/${v.run.id}"><span class="ask">${about(q)}</span><strong>${v.title}</strong><span>${v.product}. Waiting since ${when(q.since)}</span></a></li>`)}</ul>` : ""}
${busy.length ? html`<h2>In work</h2><ul class="jobs">${busy.map(line)}</ul>` : ""}
${done.length ? html`<h2>Done</h2><ul class="jobs">${done.map(line)}</ul>` : ""}
${views.length ? "" : html`<p>No run yet. <a href="/new">Say what should be built</a>, and the factory starts with a plan.</p>`}`;
}

const text = (t: string) => t.split(/\n{2,}/).map((p) => html`<p class="prose">${p}</p>`);
const showPlan = (plan: any) => html`<div class="plan">${plan.phases.map((p: any, i: number) => html`<section><h3>${plan.phases.length > 1 ? `Phase ${i + 1}: ` : ""}${p.name}</h3>${(p.changes ?? []).map((c: any) => html`<div class="part"><p class="which">${c.component}</p>${text(String(c.task ?? ""))}${Object.keys(c.contracts ?? {}).length ? html`<p>Changes for others: ${Object.entries(c.contracts).map(([k, x]) => `${k} (${x})`).join(", ")}</p>` : ""}${c.packages?.length ? html`<div class="remark"><p><strong>New packages</strong></p>${c.packages.map((x: any) => html`<p><code>${x.name}</code> ${x.why}</p>`)}</div>` : ""}</div>`)}</section>`)}</div>`;

const list = (v: any): any[] => (Array.isArray(v) ? v : []);
/** An answer that failed its check can have any shape, and a person still has to see it. */
const steps = (s: any): string[] => { try { return testInWords(s); } catch { return [JSON.stringify(s)]; } };
const showRequirements = (r: any) => html`<div class="plan"><section><h3>${r.title}</h3>${text(String(r.outcome?.goal ?? ""))}<ul>${list(r.acceptance).map((a) => html`<li class="part"><p><strong>${a?.id}</strong> ${a?.text}</p>${a?.manual ? html`<p class="quiet">You check this yourself: ${a.manual}</p>` : ""}</li>`)}</ul>
${list(r.not_included).length ? html`<h4>Not part of this</h4><ul>${list(r.not_included).map((x) => html`<li><p>${x}</p></li>`)}</ul>` : ""}
<h4>How you will know that it helped</h4><p>${r.outcome?.metric?.name}, from ${r.outcome?.metric?.baseline ?? "a value that nobody has measured yet"} to ${r.outcome?.metric?.target}. Measured by: ${r.outcome?.metric?.source}</p></section>
<section><h3>Hidden tests</h3><p class="quiet">The agent that builds the change never sees these. It is only told which requirement is not met.</p>${list(r.hidden?.scenarios).map((s) => html`<details class="part"><summary>${s?.id}: ${s?.title} <span class="quiet">for ${list(s?.covers).join(", ")}</span></summary><ol>${steps(s).map((l) => html`<li><p><code>${l}</code></p></li>`)}</ol></details>`)}</section></div>`;

const concerns = (c: Version) => c.checks.warnings.length + c.checks.remarks.length;
/** What the checks found, before the code, because it tells where to look. */
const checks = (c: Version) => (c.checks.passed.length || concerns(c) ? html`<div class="checks" id="checks"><h4>${concerns(c) ? "Read this first" : "All checks passed"}</h4>
${c.checks.warnings.map((w) => html`<div class="warning"><p><strong>${doubt(w)}</strong></p>${text(w.detail)}</div>`)}${c.checks.remarks.map((r) => html`<div class="remark"><p><strong>${r.title}</strong>${r.proven ? html` <span class="proven">Proven, but rare</span>` : ""}</p>${text(r.text)}</div>`)}
${c.checks.passed.length ? html`<p class="quiet">Passed: ${c.checks.passed.map((p) => gateName(p.id)).join(", ")}</p>` : ""}</div>` : "");

function ask(v: RunView, q: Question): Raw {
  const offered = q.exact ? q.allowed.filter((a) => a !== "pick") : q.allowed.filter((a) => a === "stop"), approve = q.merges === "factory" ? "Approve and merge" : "Approve";
  const result = q.why !== "approval" ? "" : q.merges === "factory" ? "Your approval merges exactly this version." : q.merges === "person" ? "After your approval, somebody has to merge it on GitHub." : q.requirements ? "Nothing is built yet. Next comes a plan, and later the hidden tests decide whether the change meets these requirements." : q.plan ? "Nothing is merged yet. The agent starts to build." : "";
  return html`<section class="decision" aria-label="Decision"><h2>${about(q)}</h2>${q.why === "approval" ? "" : text(q.reason)}
${q.changes.map((c, i) => html`<div class="change"><h3>${c.title || c.component}</h3>${text(c.summary)}${checks(c)}${q.earlier[i] ? html`<h4>Changed since the version before</h4>${showBetween(q.earlier[i]!.patch, c.patch)}<h4>The full change</h4>` : ""}${showPatch(c.patch)}</div>`)}
${q.requirements ? showRequirements(q.requirements) : ""}${q.plan ? showPlan(q.plan) : ""}${q.notes.length ? html`<div class="checks">${q.notes.map((r) => html`<div class="remark"><p><strong>${r.title}</strong></p>${text(r.text)}</div>`)}</div>` : ""}${q.document ? html`<div class="paper">${text(q.document)}</div>` : ""}
${q.exact ? "" : html`<p class="alarm" role="alert">This page cannot show the exact version that waits, so you cannot approve it here.</p>`}
<form method="post" action="/runs/${v.run.id}/decide" class="sign"><input type="hidden" name="topic" value="${q.topic}"><input type="hidden" name="artifact" value="${q.artifact}">
<div class="what">${q.artifact ? html`<p>Version <code>${q.artifact.slice(0, 12)}</code></p>` : ""}<p>${result}</p>${q.changes.some(concerns) ? html`<p><a href="#checks">Read what the checks found</a></p>` : ""}</div>
<div class="buttons">${offered.filter((a) => a !== "changes").map((a) => html`<button name="decision" value="${a}" class="${a === "approve" ? "main" : ""}">${a === "approve" ? approve : q.why === "month" && a === "retry" ? "Look again" : ANSWER[a] ?? a}</button>`)}</div>
${q.why !== "month" && offered.some((a) => ["changes", "retry"].includes(a)) ? html`<details class="note"><summary>${offered.includes("changes") ? "Ask for changes" : "Give the agent a hint"}</summary><label>${offered.includes("changes") ? "What should change?" : "With a hint, the agent works again. Without one, the factory first looks whether the problem is gone"}<textarea name="note" rows="3" maxlength="4000"></textarea></label>${offered.includes("changes") ? html`<button name="decision" value="changes">Send it back</button>` : ""}</details>` : ""}</form></section>`;
}

const entry = (v: RunView, e: Entry) => html`<li class="${e.tone}"><p>${e.link ? html`<a href="${e.link}" rel="noreferrer">${e.text}</a>` : e.text}${e.seconds || e.cost ? html` <span class="quiet">${[e.seconds ? `in ${span(e.seconds)}` : "", e.cost ? money(e.cost) : ""].filter(Boolean).join(", ")}</span>` : ""}</p>${e.detail ? (e.detail.length > 220 ? html`<details><summary>Details</summary><pre>${e.detail}</pre></details>` : html`<p class="quiet">${e.detail}</p>`) : ""}${e.files.length ? html`<p class="proof">${e.files.map((f) => html`<a href="/runs/${v.run.id}/evidence/${f.sha256.slice(0, 16)}">${label(f.name)}</a> `)}</p>` : ""}</li>`;
const label = (name: string) => ({ "conversation.jsonl": "Conversation", "change.patch": "Patch", "test.txt": "Test output", "errors.txt": "Errors", "setup.txt": "Setup output", "security.json": "Scan result", "review.json": "Findings", "proofs.txt": "Proofs", "hidden-tests.json": "Hidden tests", "product.log": "The product's own log" })[name] ?? name;

export function run(v: RunView): Raw {
  const s = v.status, latest = [...new Map(v.versions.map((x) => [x.component + x.stage, x])).values()];
  return html`<div class="run"><div class="work"><p class="quiet"><a href="/">All runs</a></p><h1>${v.title}</h1>
<p class="facts"><span class="state ${s.state}">${STATE[s.state]}</span> <span>${v.product}</span> <span>${money(s.cost_usd)}</span>${v.started ? html` <span>${v.ended ? html`took ${span((+v.ended - +v.started) / 1000)}` : html`since ${when(v.started)}`}</span>` : ""}${v.pulls.map((p) => html` <a href="${p.url}" rel="noreferrer">Pull request ${p.url.split("/").at(-1)}${p.merged ? ", merged" : ""}</a>`)}</p>
${s.detail ? html`<p class="alarm">${s.detail}</p>` : ""}${s.outside.map((t) => html`<p class="outside">Waiting: ${t}</p>`)}
${v.saved ? html`<p class="outside" role="status">Your answer is saved. The engine takes it in a moment.</p>` : ""}${v.questions.map((q) => ask(v, q))}
${!v.questions.length && latest.length ? html`<h2>The change</h2>${latest.map((c) => html`<div class="change"><h3>${c.title || c.component}</h3>${text(c.summary)}${showPatch(c.patch)}</div>`)}` : ""}
${v.plan && !v.questions.some((q) => q.plan) ? html`<details class="older"${latest.length ? "" : html` open`}><summary>The plan</summary>${showPlan(v.plan)}</details>` : ""}${v.requirements && !v.questions.some((q) => q.requirements) ? html`<details class="older"><summary>The requirements</summary>${showRequirements(v.requirements)}</details>` : ""}</div>
<aside class="log" aria-label="What happened"><h2>What happened</h2>${v.stations.map((x) => html`<section class="station ${x.state}"><h3>${x.id}${x.cost ? html` <span class="quiet">${money(x.cost)}</span>` : ""}</h3>${x.entries.length ? html`<ul>${x.entries.map((e) => entry(v, e))}</ul>` : ""}</section>`)}</aside></div>`;
}

export const small = (n: number) => (n > 0 && n < 0.005 ? "under $0.01" : money(n));
export const many = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} million` : n >= 1e3 ? `${Math.round(n / 1e3)} thousand` : String(n));
export const cached = (t: Pick<Tokens, "input" | "cache_read">) => (t.input ? `${Math.round((100 * t.cache_read) / t.input)}%` : "");
export const nameOf = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleString("en", { month: "long", year: "numeric", timeZone: "UTC" });
const each = (x: { cost: Tokens; merged: number; unknown: number }) => (x.merged > x.unknown ? small(x.cost.usd / (x.merged - x.unknown)) : x.merged ? "not known" : "nothing merged");
export function costs(m: Month, read: Date | null, more: Raw | string = ""): Raw {
  const waited = m.products.reduce((n, p) => n + p.waited, 0), without = m.products.reduce((n, p) => n + p.without, 0);
  return html`<p class="quiet"><a href="/">All runs</a></p><h1>${!read ? "The costs are not read yet" : m.merged > m.unknown ? `${each(m)} for each merged pull request` : m.merged ? "The cost of what was merged is not known" : m.cost.usd ? `${small(m.cost.usd)} spent, nothing merged` : "Nothing spent"}</h1>
<nav class="months" aria-label="Month">${m.months.map((x) => (x === m.month ? html`<strong aria-current="page">${nameOf(x)}</strong>` : html`<a href="/costs?month=${x}">${nameOf(x)}</a>`))}</nav>
${read ? html`<p>${small(m.cost.usd)} in ${nameOf(m.month)} for ${m.merged === 1 ? "one merged pull request" : `${m.merged} merged pull requests`}. That includes ${small(without)} for runs that ended without a merge${m.other ? ` and ${small(m.other)} for work outside of runs` : ""}. ${m.unknown ? `LiteLLM has no costs for ${m.unknown === 1 ? "one of these merges" : `${m.unknown} of these merges`}, so ${m.unknown === 1 ? "it is" : "they are"} not part of the average. ` : ""}${waited ? `Runs waited ${span(waited)} for your answers.` : ""}</p>
<p class="quiet">Costs and tokens come from LiteLLM, read ${when(read)}. Only the models are counted, not the server. A merge that was undone later still counts as merged. Months are in UTC.</p>` : html`<p class="alarm">The engine copies the costs from LiteLLM about once a minute while it runs. Until then this page cannot say what anything cost.</p>`}
${m.products.length ? html`<h2>Products</h2><div class="scroll"><table class="sums"><thead><tr><th scope="col">Product</th><th scope="col">Cost</th><th scope="col">Merged</th><th scope="col">Each</th><th scope="col">Ended runs with a merge</th><th scope="col">Cost without a merge</th><th scope="col">Waited for you</th><th scope="col">From cache</th></tr></thead><tbody>${m.products.map((p) => html`<tr><th scope="row">${p.title}</th><td>${small(p.cost.usd)}</td><td>${p.merged}</td><td>${each(p)}</td><td>${p.ended ? `${p.ended_merged} of ${p.ended}` : "none ended"}</td><td>${small(p.without)}</td><td>${p.waited ? span(p.waited) : ""}</td><td>${cached(p.cost)}</td></tr>`)}</tbody></table></div>` : ""}
${m.runs.length ? html`<h2>Runs</h2><p class="quiet">The cost of the whole run, also when it began in another month.</p><div class="scroll"><table class="sums"><thead><tr><th scope="col">Run</th><th scope="col">Result</th><th scope="col">Cost</th><th scope="col">Lines changed</th><th scope="col">Extra attempts</th><th scope="col">Waited for you</th><th scope="col">Took</th><th scope="col">From cache</th></tr></thead><tbody>${m.runs.map((r) => html`<tr><th scope="row"><a href="/runs/${r.id}">${r.title}</a></th><td>${r.merged.length ? r.merged.map((x, i) => html`${i ? ", " : ""}${x.url ? html`<a href="${x.url}" rel="noreferrer">Merged ${x.url.split("/").at(-1)}</a>` : "Merged"}`) : STATE[r.state]}</td><td>${r.cost ? small(r.cost.usd) : "not known"}</td><td>${r.lines || ""}</td><td>${r.extra || ""}</td><td>${r.waited ? span(r.waited) : ""}</td><td>${r.took ? span(r.took) : ""}</td><td>${r.cost ? cached(r.cost) : ""}</td></tr>`)}</tbody></table></div>` : ""}
${m.roles.length ? html`<h2>Who used it</h2><div class="scroll"><table class="sums"><thead><tr><th scope="col">Stage and role</th><th scope="col">Model</th><th scope="col">Cost</th><th scope="col">Tokens read</th><th scope="col">From cache</th><th scope="col">Tokens written</th></tr></thead><tbody>${m.roles.map((r) => html`<tr><th scope="row">${r.stage ? `${r.stage}, ${r.role}` : "Before keys had labels"}</th><td>${r.model}</td><td>${small(r.cost.usd)}</td><td>${many(r.cost.input)}</td><td>${cached(r.cost)}</td><td>${many(r.cost.output)}</td></tr>`)}</tbody></table></div>` : ""}${more}`;
}

export function start(all: { version: string; d: Definition }[], chosen: string, problem = "", request = ""): Raw {
  const items = all.flatMap(({ version, d }) => Object.values(d.products).flatMap((p) => Object.entries(d.pipelines).map(([name, stages]) => ({ value: `${version} ${p.id} ${name}`, p, d, name, stages }))));
  if (!items.length) return html`<h1>New run</h1><p>The factory does not know any product yet. Run <code>factory up</code> or <code>factory cluster up</code> with your factory folder.</p>`;
  return html`<h1>What should be built?</h1>${problem ? html`<p class="alarm" role="alert">${problem}</p>` : ""}<form method="post" action="/runs" class="begin">
<label>Your request<textarea name="request" rows="4" maxlength="8000" required autofocus placeholder="For example: let people export their bookmarks as CSV">${request}</textarea></label>
<fieldset><legend>Product and path</legend>${items.map((i, n) => html`<label class="pick"><input type="radio" name="target" value="${i.value}"${i.value === chosen || (!chosen && n === 0) ? html` checked` : ""}><span><strong>${i.p.title}</strong><span class="quiet">${i.stages.join(", then ")}</span><span class="quiet">You are asked before it costs more than ${money(i.d.limits.max_cost_usd)}. ${i.stages.some((s) => i.d.stages[s]?.effects.includes("merge")) ? ((i.p.merge?.by ?? "factory") === "factory" ? "After your approval, the factory merges." : "After your approval, somebody merges on GitHub.") : ""}</span></span></label>`)}</fieldset>
<button class="main">Start</button></form>`;
}

export function evidence(v: RunView, name: string, content: string, intact: boolean): Raw {
  let body: Raw = html`<pre class="raw">${content}</pre>`;
  if (name === "change.patch") body = showPatch(content);
  if (name === "conversation.jsonl") body = html`<div class="talk">${content.split("\n").filter(Boolean).flatMap((l) => {
    let m: any; try { m = JSON.parse(l); } catch { return []; }
    const parts = Array.isArray(m.message?.content) ? m.message.content : [];
    return parts.map((c: any) => (c.type === "text" && c.text?.trim() ? html`<div class="${m.type}">${text(c.text)}</div>` : c.type === "tool_use" ? html`<details class="did"><summary>${c.input?.description ?? c.name}</summary><pre>${c.input?.command ?? JSON.stringify(c.input, null, 2)}</pre></details>` : c.type === "tool_result" ? html`<details class="got"><summary>Result</summary><pre>${(typeof c.content === "string" ? c.content : (c.content ?? []).map((t: any) => t.text ?? "").join("\n")).slice(0, 20_000)}</pre></details>` : ""));
  })}</div>`;
  return html`<p class="quiet"><a href="/runs/${v.run.id}">${v.title}</a></p><h1>${label(name)}</h1><p class="${intact ? "quiet" : "alarm"}">${intact ? "This file is the same as when it was saved." : "This file is different from when it was saved. Do not rely on it."}</p>${body}`;
}
export const message = (title: string, words: string) => html`<h1>${title}</h1><p>${words}</p><p><a href="/">All runs</a></p>`;
