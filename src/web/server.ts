import { createHash, timingSafeEqual } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import path from "node:path";
import { refused, type Access, type Keys } from "../access.ts";
import type { Counted } from "../engine/status.ts";
import type { Run, Store } from "../engine/store.ts";
import type { Definition } from "../engine/types.ts";
import type { Home } from "../runner/home.ts";
import type { Call, Cost } from "../runner/gateway.ts";
import { ledgerOf, ledgerRun } from "../costs/ledger.ts";
import { monthInWords, otherCalls, runCalls } from "./calls.ts";
import { monthCosts } from "./costs.ts";
import { proofOf } from "./evidence.ts";
import { html } from "./html.ts";
import { liveOf, runOf, type Seen } from "./live.ts";
import { askedFor } from "../requests/asks.ts";
import { asking } from "../requests/loop.ts";
import { Requests } from "../requests/store.ts";
import { aboutOf, previewed } from "../previews/rule.ts";
import { forPage, judged } from "../trials/trial.ts";
import { viewOf } from "./view.ts";
import { begin, CHANGED, halt, Refused } from "./acts.ts";
import { answerMcp, problem } from "./mcp.ts";
import { faulted } from "./faults.ts";
import { CannotStart, startFault } from "../faults/start.ts";

export interface Options { store: Store; home: Home; /** Whoever has this may look and approve. It is part of the first link. */ key: string; /** With Cloudflare Access only its login counts, and the key opens nothing. */ login?: { access: Access; keys: Keys } | null; /** Names under which the page may be opened. */ hosts: string[]; /** The name written next to every answer. */ by: string; /** Folder with the built page, see ui/. */ app?: string; /** Changes that wait for approval can be opened, see src/previews/. */ previews?: boolean; /** Claude's way in from the internet: a name under which nothing else answers, and the application whose passes count there. Without Cloudflare the key opens it. */ mcp?: { host: string; audience: string } | null; /** The address of this page, for links in what MCP answers. */ page?: string | null; }
const same = (a: string, b: string) => timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());
export const LIMIT = 64 * 1024;
const  KINDS: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };

/** All that a person sees without the page itself, for example when the login is missing. */
const message = (title: string, words: string, again: boolean) => html`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>:root{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;max-width:34rem;margin:20vh auto 0;padding:0 1.2rem}h1{font-size:1.4rem;margin:0 0 .4rem}p{margin:.4rem 0}a{color:inherit}</style></head><body><h1>${title}</h1><p>${words}</p><p><a href="${again ? "" : "/"}">${again ? "Try again" : "Open the factory"}</a></p></body></html>`.text;

/** The control page. It only reads the log and saves answers. The engine does everything else, so this process holds no key of a service. */
export function web(o: Options): Server {
  const { store } = o, asks = new Requests(store), definitions = new Map<string, Definition>();
  const definition = async (v: string) => { let d = definitions.get(v); if (!d) definitions.set(v, (d = await store.definition(v))); return d; };
  const seen = async (row: Run, counted?: Counted): Promise<Seen> => {
    const events = await store.events(row.id), d = await definition(row.definition), v = viewOf(row, d, events, counted ?? await store.counted(row.id)), sent = v.questions.length ? await store.decisionIds(row.id) : [], here = (x: { topic: string }) => sent.includes(`web ${row.id} ${x.topic}`);
    // Already answered here, and the engine has not taken the answer yet.
    v.saved = v.questions.some(here); v.questions = v.questions.filter((x) => !here(x));
    return { row, d, events, v };
  };
  const everyRun = async () => { const [runs, paid, read] = await Promise.all([store.runs(), store.paid(), store.callsRead()]); return Promise.all(runs.map((r) => seen(r, { attempts: paid.get(r.id) ?? new Map(), read }))); };
  // Read once, so an address can never name another file. The mark tells the page that it stands in front of a real factory.
  const app = new Map<string, string>(); if (o.app && existsSync(o.app)) for (const f of readdirSync(o.app, { recursive: true, encoding: "utf8" })) if (KINDS[path.extname(f)]) app.set(`/${f === "index.html" ? "" : f.replaceAll(path.sep, "/")}`, readFileSync(path.join(o.app, f), "utf8").replace(/^(<!doctype html>\s*<html)/i, "$1 data-factory"));
  const { login } = o; if (!login && !o.key) throw new Error("The page needs a key or Cloudflare Access"); if (o.mcp && !login) throw new Error("A name for MCP needs Cloudflare Access");
  const cookie = `factory_${createHash("sha256").update(o.key).digest("hex").slice(0, 8)}`, ticket = createHash("sha256").update(`ticket ${o.key}`).digest("hex");

  async function form(q: IncomingMessage): Promise<URLSearchParams> {
    let text = ""; for await (const c of q) { text += c; if (text.length > LIMIT) throw new Refused(413, "That is too long."); }
    return new URLSearchParams(text);
  }
  async function handle(q: IncomingMessage, r: ServerResponse) {
    const host = (q.headers.host ?? "").toLowerCase(), url = new URL(q.url ?? "/", "http://page"), at = url.pathname;
    // Another web page could give its own name this address, and so read what is here. Only known names are answered.
    const name = host.replace(/:\d+$/, ""); if (!o.hosts.includes(name) && name !== o.mcp?.host) throw new Refused(421, "This page is not available under this name.");
    if (at === "/mcp" || name === o.mcp?.host) return claude(q, r, host, at, name === o.mcp?.host);
    if (at === "/healthz") return send(r, 200, "text/plain", "ok");
    const given = url.searchParams.get("key");
    if (login) {
      // Asked again here, although the proxy asked already: a program inside the cluster can call this page without the proxy.
      if (await refused([q.headers["cf-access-jwt-assertion"]].flat()[0], login.access, login.keys)) throw new Refused(401, "This page opens only after Cloudflare's login. Open the factory under its name on the internet.");
      // A link from before, when the page had a key of its own.
      if (given !== null && q.method === "GET") { url.searchParams.delete("key"); return go(r, `${at.replace(/^\/+/, "/")}${url.search}`); }
    } else if (given !== null) {
      if (!same(given, o.key)) throw new Refused(403, "The key in this link is not right. Take the link that the factory showed last.");
      const safe = q.headers["x-forwarded-proto"] === "https"; r.setHeader("set-cookie", `${safe ? "__Host-" : ""}${cookie}=${ticket}; HttpOnly; SameSite=Strict; Path=/; Max-Age=7776000${safe ? "; Secure" : ""}`); return go(r, at);
    }
    // No other name under the same domain can set a cookie that starts with "__Host-". The name without it is for http, and for logins from before. A preview
    // can set that one too, and a browser may send it first. It must not lock anybody out, so any cookie that is right counts.
    if (!login && !(q.headers.cookie ?? "").split(/;\s*/).some((c) => [`__Host-${cookie}=`, `${cookie}=`].some((n) => c.startsWith(n) && same(c.slice(n.length), ticket)))) throw new Refused(401, "Open the link that the factory showed when it started. It has a key in it. To see it again, use: factory web --cluster");

    if (q.method === "POST") {
      // A form on another site must not be able to approve anything here. With Cloudflare's login this is all that stops it, because a browser sends that login along.
      const from = q.headers.origin; if (!from || !URL.canParse(from) || new URL(from).host !== host || ![undefined, "same-origin"].includes([q.headers["sec-fetch-site"]].flat()[0])) throw new Refused(403, "This request came from another page.");
      const f = await form(q); let m;
      if (at === "/runs") { const [version = "", product = "", pipeline = ""] = (f.get("target") ?? "").split(" "); return json(r, { id: (await begin(store, asks, { version, product, pipeline, request: f.get("request") ?? "", from: f.get("from"), mark: f.get("mark") })).id }); }
      if ((m = at.match(/^\/runs\/([\w-]+)\/decide$/))) return decide(r, m[1]!, f);
      if ((m = at.match(/^\/runs\/([\w-]+)\/stop$/))) { await halt(store, m[1]!, o.by); return json(r, { id: m[1]! }); }
      if ((m = at.match(/^\/faults\/([\w-]+)\/start$/))) return json(r, { id: await startFault(store, m[1]!).catch((e) => { throw e instanceof CannotStart ? new Refused(409, e.message) : e; }) });
      if ((m = at.match(/^\/runs\/([\w-]+)\/preview$/))) return reopen(r, m[1]!, f);
      if ((m = at.match(/^\/requests\/(apart|hide|show)$/))) return sortOut(r, m[1]!, f);
      throw new Refused(404, "This is not possible here.");
    }
    if (q.method !== "GET" && q.method !== "HEAD") throw new Refused(405, "This is not possible here.");
    const page = app.get(at); if (page !== undefined) return send(r, 200, KINDS[path.extname(at) || ".html"]!, page, at !== "/", true);
    if (at === "/") throw new Refused(503, "The page is not built yet. In the folder of the factory, run: npm run page");
    if (at === "/changes") return json(r, { seq: await store.last(null) });
    if (at === "/data") {
      const seq = await store.last(null), [usage, costs, costsRead, lessons, releases, engine, current, all] = await Promise.all([store.usage(), store.costs(), store.costsRead(), store.lessons("proposed"), store.releases(), store.engineRuns(), known(), everyRun()]), logs = new Map(all.map((s) => [s.row.id, s.events]));
      return json(r, liveOf({ now: new Date(), by: o.by, engine, seq, current, seen: all, costs: costs as unknown as Cost[], costsRead, usage, spentBy: await store.spentBy([...new Set([...all.map((s) => s.row.product), ...current.flatMap((x) => Object.keys(x.d.products))])]), lessons, releases, trials: (await judged(store, undefined, (run) => logs.get(run) ?? store.events(run))).map(forPage) }));
    }
    if (at === "/data/requests") return json(r, await askedFor(store, asks, await asking(store)));
    if (at === "/data/faults") return json(r, await faulted(store));
    let m = at.match(/^\/data\/costs\/(20\d\d-(?:0[1-9]|1[0-2]))(\/other)?$/);
    if (m?.[2]) { const ids = new Set((await store.runs()).map((x) => x.id)), calls = (await store.calls(m[1]!, [])) as unknown as Call[]; return json(r, otherCalls(calls.filter((c) => !ids.has(c.run)))); }
    if (m) {
      const all = await Promise.all((await store.runs()).map(facts)), costs = monthCosts(m[1]!, (await store.costs()) as unknown as Cost[], all, new Date()), calls = (await store.calls(m[1]!, costs.runs.map((x) => x.id))) as unknown as Call[];
      return json(r, monthInWords(ledgerOf(m[1]!, calls, all), costs, await store.callsRead(), await store.undone(), await store.undoneRead()));
    }
    if ((m = at.match(/^\/data\/runs\/([\w-]+)(?:\/(calls)|\/evidence\/([0-9a-f]{16}))?$/))) {
      const run = await store.run(m[1]!); if (!run) throw new Refused(404, "There is no such run.");
      if (m[2]) return json(r, runCalls(ledgerRun(await facts(run), (await store.calls(null, [run.id])) as unknown as Call[])));
      const x = await seen(run); if (!m[3]) {
        const q = x.v.questions[0], can = o.previews && q ? previewed(x.d, run, q) : null;
        return json(r, runOf(x, false, can ? { about: aboutOf(can), row: await store.preview({ run: run.id, ...q! }) } : undefined, await store.releases(run.product), await store.keyStates(run.product)));
      }
      // Only files that are in the log can be opened, and the log also says what they must contain.
      const file = x.v.files.find((f) => f.sha256.startsWith(m![3]!)); if (!file || !existsSync(o.home.at(file.path))) throw new Refused(404, "This file is not on this machine.");
      const content = readFileSync(o.home.at(file.path));
      // A picture that is not the one from the log is not shown at all, because a person would compare the wrong thing.
      if (file.name.endsWith(".png")) { if (createHash("sha256").update(content).digest("hex") !== file.sha256) throw new Refused(409, "This picture is different from when it was saved."); return send(r, 200, "image/png", content); }
      return json(r, proofOf(file.name, content.toString("utf8"), createHash("sha256").update(content).digest("hex") === file.sha256));
    }
    // Links in messages name a run like this, because what stands behind a "#" can get lost at a sign-in. The rest are addresses of the page before this one.
    if ((m = at.match(/^\/runs\/([\w-]+)(\/evidence\/[0-9a-f]{16})?$/))) { if (!(await store.run(m[1]!))) throw new Refused(404, "There is no such run."); return go(r, `/#${m[1]}${m[2] ?? ""}`); }
    if (at === "/app" || at === "/app/" || at === "/new") return go(r, "/");
    if (at === "/faults") return go(r, "/#faults");
    if (at === "/costs") return go(r, "/#metrics");
    if ((m = at.match(/^\/costs\/(?:runs\/([\w-]+)|other\/(20\d\d-\d\d))$/))) return go(r, m[1] ? `/#${m[1]}/calls` : `/#calls/${m[2]}`);
    throw new Refused(404, "There is no such page.");
  }

  /**
   * Claude over MCP, see mcp.ts. With Cloudflare it has a name and an application of its own, because a program that holds a pass for the page could
   * also press its buttons. So a pass for one never opens the other, and under each name the other is not there. Without Cloudflare the key opens it,
   * but only as "Bearer": a cookie would also come from a browser, and an address is written down in many places.
   */
  async function claude(q: IncomingMessage, r: ServerResponse, host: string, at: string, own: boolean) {
    const no = (status: number, words: string) => send(r, status, "application/json", JSON.stringify(problem(null, -32000, words))), one = (x: string | string[] | undefined) => [x].flat()[0];
    if (at !== "/mcp" || (login && !own)) return no(404, "There is nothing here.");
    const given = (q.headers.authorization ?? "").match(/^Bearer +(\S+)$/i)?.[1];
    if (login ? await refused(one(q.headers["cf-access-jwt-assertion"]), { ...login.access, audience: o.mcp!.audience }, login.keys) : !given || !same(given, o.key)) { r.setHeader("www-authenticate", "Bearer"); return no(401, login ? "This opens only after Cloudflare's login." : "The key of the page is needed: Authorization: Bearer KEY"); }
    if (q.method !== "POST") { r.setHeader("allow", "POST"); return no(405, "Only POST is possible here."); }
    // A browser sends Cloudflare's login along for other pages too. Claude is no browser and says nothing about where it comes from.
    const from = q.headers.origin; if ((from !== undefined && (!URL.canParse(from) || new URL(from).host !== host)) || ![undefined, "same-origin"].includes(one(q.headers["sec-fetch-site"]))) return no(403, "This request came from another page.");
    if ((q.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase() !== "application/json") return no(415, "The body must be application/json.");
    const parts: Buffer[] = []; let size = 0; for await (const c of q) { size += c.length; if (size > LIMIT) { r.setHeader("connection", "close"); return no(413, "That is too long."); } parts.push(c); }
    const safe = one(q.headers["x-forwarded-proto"]) === "https", said = await answerMcp({ store, asks, home: o.home, by: `${o.by}, through Claude`, page: o.page ?? `${safe ? "https" : "http"}://${host}`, definition }, Buffer.concat(parts).toString("utf8"), { version: one(q.headers["mcp-protocol-version"]), method: one(q.headers["mcp-method"]), name: one(q.headers["mcp-name"]) });
    if (said.body === null) return void r.writeHead(said.status, { "cache-control": "no-store" }).end();
    send(r, said.status, "application/json", JSON.stringify(said.body));
  }

  const known = async () => Promise.all((await store.current()).map(async (version) => ({ version, d: await definition(version) })));
  const facts = async (run: Run) => ({ run, d: await definition(run.definition), events: await store.events(run.id) });
  /** "Not the same", "Not now", and back. It changes the factory's own list and nothing on GitHub. */
  async function sortOut(r: ServerResponse, what: string, f: URLSearchParams) {
    const product = f.get("product") ?? "", id = f.get("id") ?? "", mark = f.get("mark") ?? "";
    if (!(await asking(store)).some((x) => x.p.id === product)) throw new Refused(404, "This product has no requests.");
    if (!(await (what === "apart" ? asks.apart(product, id, mark) : asks.hide(product, id, mark, what === "hide")))) throw new Refused(409, CHANGED);
    json(r, { id });
  }
  async function decide(r: ServerResponse, id: string, f: URLSearchParams) {
    const run = await store.run(id); if (!run) throw new Refused(404, "There is no such run.");
    const decision = f.get("decision") ?? "", note = (f.get("note") ?? "").trim(), choice = f.get("choice") ?? "", w = (await seen(run)).v.questions.find((x) => x.topic === f.get("topic"));
    if (!w || w.artifact !== (f.get("artifact") ?? "")) throw new Refused(409, "This question no longer waits for an answer. Something changed while you were reading. Nothing was saved.");
    if (!w.allowed.includes(decision)) throw new Refused(400, "This answer is not possible here.");
    if (!w.exact && decision !== "stop") throw new Refused(409, "The page could not show the exact version, so it cannot be approved here.");
    if (decision === "changes" && !note) throw new Refused(400, "Say what should change.");
    if (decision === "pick" && !w.choices?.includes(choice)) throw new Refused(400, "Say which one.");
    // One question gets one answer from this page, also after a double click.
    await store.addDecision(id, w.topic, w.workflow, { id: `web ${id} ${w.topic}`, decision, artifact: w.artifact, by: o.by, note, ...(decision === "pick" ? { choice } : {}) }).catch((e) => { if (e.code !== "23505") throw e; });
    for (let n = 0; n < 20 && (await store.waitsFor(id, w.topic)); n++) await new Promise((k) => setTimeout(k, 100));
    json(r, { id });
  }

  /** Only for the version that waits now. The engine does it, and only if it has a place. */
  async function reopen(r: ServerResponse, id: string, f: URLSearchParams) {
    const run = await store.run(id); if (!run) throw new Refused(404, "There is no such run.");
    const s = await seen(run), q = s.v.questions.find((x) => x.topic === f.get("topic"));
    if (!q || q.artifact !== f.get("artifact")) throw new Refused(409, "This version no longer waits for an answer.");
    if (!o.previews || !previewed(s.d, run, q)) throw new Refused(400, "This has no preview.");
    await store.askPreview({ run: id, topic: q.topic, artifact: q.artifact }); json(r, { id });
  }

  // The parts of the page bring their own styles, so it may set them. It may still run no script but its own.
  function send(r: ServerResponse, status: number, type: string, body: string | Buffer, keep = false, styled = false) {
    r.writeHead(status, { "content-type": typeof body === "string" ? `${type}; charset=utf-8` : type, "cache-control": keep ? "private, max-age=31536000, immutable" : "no-store", "x-content-type-options": "nosniff", "referrer-policy": "same-origin", "content-security-policy": `default-src 'none'; style-src 'self'${styled ? " 'unsafe-inline'; img-src 'self' data:" : ""}; script-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'` }).end(body);
  }
  const go = (r: ServerResponse, to: string) => { r.writeHead(303, { location: to, "cache-control": "no-store", "referrer-policy": "no-referrer" }).end(); };
  const json = (r: ServerResponse, x: unknown) => send(r, 200, "application/json", JSON.stringify(x));

  return createServer((q, r) => {
    handle(q, r).catch(async (e) => {
      const status = e instanceof Refused ? e.status : 500; if (status === 500) console.error(e);
      const words = status === 500 ? "The page could not read the factory's database. Try again in a moment." : e.message;
      if (q.headers.accept === "application/json") return send(r, status, "application/json", JSON.stringify({ problem: words }));
      // Without a login, nothing about the factory is shown, not even whether the engine runs. A link in another web page arrives without the cookie, and "Try again" brings it.
      send(r, status, "text/html", message(status === 401 ? (login ? "Log in first" : "A key is needed") : "That did not work", words, status === 401), false, true);
    }).catch(() => r.destroy());
  });
}
