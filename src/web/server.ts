import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import path from "node:path";
import { hashOf } from "../engine/hash.ts";
import { inUse } from "../engine/status.ts";
import type { Run, Store } from "../engine/store.ts";
import type { Definition } from "../engine/types.ts";
import type { Home } from "../runner/home.ts";
import type { Call, Cost } from "../runner/gateway.ts";
import { SCRIPT, STYLE } from "./assets.ts";
import { ledgerOf, ledgerRun } from "../costs/ledger.ts";
import { ledger, otherCalls, runCalls } from "./calls.ts";
import { monthCosts, monthOf } from "./costs.ts";
import { liveOf, runOf, type Seen } from "./live.ts";
import type { Raw } from "./html.ts";
import * as pages from "./pages.ts";
import { previewed } from "../previews/rule.ts";
import { viewOf } from "./view.ts";

export interface Options { store: Store; home: Home; /** Whoever has this may look and approve. It is part of the first link. */ key: string; /** Names under which the page may be opened. */ hosts: string[]; /** The name written next to every answer. */ by: string; /** Folder with the built new page, see ui/. Without it there is only the present page. */ app?: string; /** Changes that wait for approval can be opened, see src/previews/. */ previews?: boolean; }
const same = (a: string, b: string) => timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());
const LIMIT = 64 * 1024, KINDS: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
class Refused extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } }

/** The control page. It only reads the log and saves answers. The engine does everything else, so this process holds no key of a service. */
export function web(o: Options): Server {
  const { store } = o, definitions = new Map<string, Definition>();
  const definition = async (v: string) => { let d = definitions.get(v); if (!d) definitions.set(v, (d = await store.definition(v))); return d; };
  const seen = async (row: Run): Promise<Seen> => {
    const events = await store.events(row.id), d = await definition(row.definition), v = viewOf(row, d, events), sent = v.questions.length ? await store.decisionIds(row.id) : [], here = (x: { topic: string }) => sent.includes(`web ${row.id} ${x.topic}`);
    // Already answered here, and the engine has not taken the answer yet.
    v.saved = v.questions.some(here); v.questions = v.questions.filter((x) => !here(x));
    return { row, d, events, v };
  };
  const view = async (run: Run) => { const { v, events } = await seen(run); return { v, seq: events.at(-1)?.seq ?? 0 }; };
  // Read once, so an address can never name another file. The mark tells the page that it stands in front of a real factory.
  const app = new Map<string, string>(); if (o.app && existsSync(o.app)) for (const f of readdirSync(o.app, { recursive: true, encoding: "utf8" })) if (KINDS[path.extname(f)]) app.set(`/app/${f === "index.html" ? "" : f.replaceAll(path.sep, "/")}`, readFileSync(path.join(o.app, f), "utf8").replace(/^(<!doctype html>\s*<html)/i, "$1 data-factory"));
  const cookie = `factory_${createHash("sha256").update(o.key).digest("hex").slice(0, 8)}`, ticket = createHash("sha256").update(`ticket ${o.key}`).digest("hex");

  async function form(q: IncomingMessage): Promise<URLSearchParams> {
    let text = ""; for await (const c of q) { text += c; if (text.length > LIMIT) throw new Refused(413, "That is too long."); }
    return new URLSearchParams(text);
  }
  async function handle(q: IncomingMessage, r: ServerResponse) {
    const host = (q.headers.host ?? "").toLowerCase(), url = new URL(q.url ?? "/", "http://page"), at = url.pathname;
    // Another web page could give its own name this address, and so read what is here. Only known names are answered.
    if (!o.hosts.includes(host.replace(/:\d+$/, ""))) throw new Refused(421, "This page is not available under this name.");
    if (at === "/healthz") return send(r, 200, "text/plain", "ok");
    const given = url.searchParams.get("key");
    if (given !== null) {
      if (!same(given, o.key)) throw new Refused(403, "The key in this link is not right. Take the link that the factory showed last.");
      const safe = q.headers["x-forwarded-proto"] === "https"; r.setHeader("set-cookie", `${safe ? "__Host-" : ""}${cookie}=${ticket}; HttpOnly; SameSite=Strict; Path=/; Max-Age=7776000${safe ? "; Secure" : ""}`); return go(r, at);
    }
    // No other name under the same domain can set a cookie that starts with "__Host-". The name without it is for http, and for logins from before. A preview
    // can set that one too, and a browser may send it first. It must not lock anybody out, so any cookie that is right counts.
    if (!(q.headers.cookie ?? "").split(/;\s*/).some((c) => [`__Host-${cookie}=`, `${cookie}=`].some((n) => c.startsWith(n) && same(c.slice(n.length), ticket)))) throw new Refused(401, "Open the link that the factory showed when it started. It has a key in it. To see it again, use: factory web --cluster");
    if (at === "/style.css") return send(r, 200, "text/css", STYLE, true);
    if (at === "/page.js") return send(r, 200, "text/javascript", SCRIPT, true);

    if (q.method === "POST") {
      // A form on another site must not be able to approve anything here.
      const from = q.headers.origin; if (!from || !URL.canParse(from) || new URL(from).host !== host) throw new Refused(403, "This request came from another page.");
      const f = await form(q); let m;
      if (at === "/runs") return begin(r, f, asks(q));
      if ((m = at.match(/^\/runs\/([\w-]+)\/decide$/))) return decide(r, m[1]!, f, asks(q));
      if ((m = at.match(/^\/runs\/([\w-]+)\/preview$/))) return reopen(r, m[1]!, f);
      throw new Refused(404, "There is nothing here.");
    }
    if (q.method !== "GET" && q.method !== "HEAD") throw new Refused(405, "This is not possible here.");
    if (at === "/changes") return send(r, 200, "application/json", JSON.stringify({ seq: await store.last(url.searchParams.get("run") || null) }));
    // The new page. It gets the same facts as this one, and its answers go through the same two forms.
    if (at === "/app") return go(r, "/app/");
    const page = app.get(at); if (page !== undefined) return send(r, 200, KINDS[path.extname(at) || ".html"]!, page, at !== "/app/", true);
    if (at === "/app/data") {
      const seq = await store.last(null), [usage, costs, costsRead, lessons, engine, current, all] = await Promise.all([store.usage(), store.costs(), store.costsRead(), store.lessons("proposed"), store.engineRuns(), known(), store.runs().then((x) => Promise.all(x.map(seen)))]);
      return send(r, 200, "application/json", JSON.stringify(liveOf({ now: new Date(), by: o.by, engine, seq, current, seen: all, costs: costs as unknown as Cost[], costsRead, usage, lessons })));
    }
    const one = at.match(/^\/app\/data\/([\w-]+)$/), its = one && (await store.run(one[1]!)); if (its) {
      const s = await seen(its), q = s.v.questions[0], shown = o.previews && q && previewed(s.d, its, q) ? { about: previewed(s.d, its, q)!.c.preview.about, row: await store.preview({ run: its.id, ...q }) } : undefined;
      return send(r, 200, "application/json", JSON.stringify(runOf(s, false, shown)));
    }
    if (at === "/") { const seq = await store.last(null), all = await Promise.all((await store.runs()).reverse().slice(0, 60).map(view)); return show(r, 200, "Software factory", pages.home(all.map((x) => x.v), inUse(await store.usage()), app.has("/app/")), { seq, waiting: all.reduce((n, x) => n + x.v.questions.length, 0) }); }
    if (at === "/new") return show(r, 200, "New run", pages.start(await known(), url.searchParams.get("target") ?? ""));
    if (at === "/costs") {
      const now = new Date(), month = url.searchParams.get("month") ?? monthOf(now); if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) throw new Refused(404, "There is no such month.");
      const seen = await Promise.all((await store.runs()).map(async (run) => ({ run, d: await definition(run.definition), events: await store.events(run.id) })));
      const m = monthCosts(month, (await store.costs()) as unknown as Cost[], seen, now), calls = (await store.calls(month, m.runs.map((x) => x.id))) as unknown as Call[];
      return show(r, 200, "Costs", pages.costs(m, await store.costsRead(), ledger(ledgerOf(month, calls, seen), m.cost.usd, await store.callsRead())));
    }
    const paid = at.match(/^\/costs\/(?:runs\/([\w-]+)|other\/(20\d\d-(?:0[1-9]|1[0-2])))$/), payer = paid?.[1] ? await store.run(paid[1]) : null;
    if (payer) {
      const x = ledgerRun({ run: payer, d: await definition(payer.definition), events: await store.events(payer.id) }, (await store.calls(null, [payer.id])) as unknown as Call[]);
      return show(r, 200, `Calls of ${x.title}`, runCalls(x));
    }
    if (paid?.[2]) {
      const ids = new Set((await store.runs()).map((x) => x.id)), calls = (await store.calls(paid[2], [])) as unknown as Call[];
      return show(r, 200, "Calls outside of runs", otherCalls(paid[2], calls.filter((c) => !ids.has(c.run))));
    }
    const m = at.match(/^\/runs\/([\w-]+)(?:\/evidence\/([0-9a-f]{16}))?$/), run = m && (await store.run(m[1]!));
    if (!m || !run) throw new Refused(404, "There is no such run.");
    const { v, seq } = await view(run);
    if (!m[2]) return show(r, 200, v.title, pages.run(v), { seq, run: run.id, waiting: v.questions.length });
    // Only files that are in the log can be opened, and the log also says what they must contain.
    const file = v.files.find((x) => x.sha256.startsWith(m[2]!));
    if (!file || !existsSync(o.home.at(file.path))) throw new Refused(404, "This file is not on this machine.");
    const content = readFileSync(o.home.at(file.path));
    return show(r, 200, file.name, pages.evidence(v, file.name, content.toString("utf8"), createHash("sha256").update(content).digest("hex") === file.sha256));
  }

  /** The new page asks from a script and wants to stay where it is. Everything else about an answer is the same. */
  const asks = (q: IncomingMessage) => q.headers.accept === "application/json";
  const known = async () => Promise.all((await store.current()).map(async (version) => ({ version, d: await definition(version) })));
  async function begin(r: ServerResponse, f: URLSearchParams, json: boolean) {
    const request = (f.get("request") ?? "").trim(), target = f.get("target") ?? "", [version, product, pipeline] = target.split(" "), all = await known(), found = all.find((x) => x.version === version);
    if (!request || !found || !Object.hasOwn(found.d.products, product ?? "") || !Object.hasOwn(found.d.pipelines, pipeline ?? "")) {
      const problem = request ? "Choose a product and a path. The factory folder may have changed since this page was opened." : "Say what should be built.";
      if (json) throw new Refused(400, problem);
      return show(r, 400, "New run", pages.start(all, target, problem, request));
    }
    const id = `run-${randomBytes(4).toString("hex")}`, feature = `request-${id}`, d = structuredClone(found.d);
    d.features[feature] = { id: feature, title: request, product: product! };
    await store.saveDefinition(hashOf(d), d); await store.createRun({ id, definition: hashOf(d), pipeline: pipeline!, product: product!, feature });
    if (json) return send(r, 200, "application/json", JSON.stringify({ id }));
    go(r, `/runs/${id}`);
  }
  async function decide(r: ServerResponse, id: string, f: URLSearchParams, json: boolean) {
    const run = await store.run(id); if (!run) throw new Refused(404, "There is no such run.");
    const decision = f.get("decision") ?? "", note = (f.get("note") ?? "").trim(), w = (await view(run)).v.questions.find((x) => x.topic === f.get("topic"));
    if (!w || w.artifact !== (f.get("artifact") ?? "")) throw new Refused(409, "This question no longer waits for an answer. Something changed while you were reading. Nothing was saved.");
    if (!w.allowed.includes(decision)) throw new Refused(400, "This answer is not possible here.");
    if (!w.exact && decision !== "stop") throw new Refused(409, "The page could not show the exact version, so it cannot be approved here.");
    if (decision === "changes" && !note) throw new Refused(400, "Say what should change.");
    // One question gets one answer from this page, also after a double click.
    await store.addDecision(id, w.topic, w.workflow, { id: `web ${id} ${w.topic}`, decision, artifact: w.artifact, by: o.by, note }).catch((e) => { if (e.code !== "23505") throw e; });
    for (let n = 0; n < 20 && (await store.waitsFor(id, w.topic)); n++) await new Promise((k) => setTimeout(k, 100));
    if (json) return send(r, 200, "application/json", JSON.stringify({ id }));
    go(r, `/runs/${id}`);
  }

  /** Only for the version that waits now. The engine does it, and only if it has a place. */
  async function reopen(r: ServerResponse, id: string, f: URLSearchParams) {
    const run = await store.run(id); if (!run) throw new Refused(404, "There is no such run.");
    const s = await seen(run), q = s.v.questions.find((x) => x.topic === f.get("topic"));
    if (!q || q.artifact !== f.get("artifact")) throw new Refused(409, "This version no longer waits for an answer.");
    if (!o.previews || !previewed(s.d, run, q)) throw new Refused(400, "This change has no preview.");
    await store.askPreview({ run: id, topic: q.topic, artifact: q.artifact }); send(r, 200, "application/json", JSON.stringify({ id }));
  }

  // The parts of the new page bring their own styles, so it may set them. It may still run no script but its own.
  function send(r: ServerResponse, status: number, type: string, body: string, keep = false, styled = false) {
    r.writeHead(status, { "content-type": `${type}; charset=utf-8`, "cache-control": keep ? "private, max-age=31536000, immutable" : "no-store", "x-content-type-options": "nosniff", "referrer-policy": "same-origin", "content-security-policy": `default-src 'none'; style-src 'self'${styled ? " 'unsafe-inline'; img-src 'self' data:" : ""}; script-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'` }).end(body);
  }
  const go = (r: ServerResponse, to: string) => { r.writeHead(303, { location: to, "cache-control": "no-store", "referrer-policy": "no-referrer" }).end(); };
  async function show(r: ServerResponse, status: number, title: string, body: Raw, x: { seq?: number; run?: string; waiting?: number } = {}) { send(r, status, "text/html", pages.page({ title, body, seq: x.seq ?? -1, run: x.run ?? "", waiting: x.waiting ?? 0, engine: await store.engineRuns() })); }

  return createServer((q, r) => {
    handle(q, r).catch(async (e) => {
      const status = e instanceof Refused ? e.status : 500; if (status === 500) console.error(e);
      const words = status === 500 ? "The page could not read the factory's database. Try again in a moment." : e.message;
      if (asks(q)) return send(r, status, "application/json", JSON.stringify({ problem: words }));
      // Without a key, nothing about the factory is shown, not even whether the engine runs.
      send(r, status, "text/html", pages.page({ title: "Not possible", body: pages.message(status === 409 ? "Too late" : status === 401 ? "A key is needed" : "That did not work", words), seq: -1, engine: true, waiting: 0 }));
    }).catch(() => r.destroy());
  });
}
