// Runs inside a sandbox, for the checks and for agents who look at their own work, so that both see the same. It opens the states of a design
// in the browser of the image and takes pictures. It only reports what it saw: src/runner/design.ts decides. It stands alone, because nothing
// else of the factory is in a sandbox. Whatever it says comes from a sandbox, so the engine treats it as information.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";

const TYPES = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".json": "application/json" };
const VIEW = { desktop: { viewport: { width: 1280, height: 800 } }, phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } };
/** A picture must fit into one file of evidence. */
const PICTURE = 1024 * 1024, TALL = 3000, MOST = 10 * 1024 * 1024;
const flat = (s) => String(s).normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase(), list = (v) => (Array.isArray(v) ? v : []);
const first = (e) => String(e?.message ?? e).split("\n").filter((l) => l.trim() && !/^\s*(Call log|=+)/.test(l)).slice(0, 2).join(" ").replace(/\u001b\[\d+m/g, "").slice(0, 300);

/** The files of a prototype. The policy keeps a page in here even in the browser of a person: nothing it does can reach another address. */
export function serve(dir, port, host = "127.0.0.1") {
  const files = new Map(), look = (at, name) => { for (const e of readdirSync(at, { withFileTypes: true })) { const n = name ? `${name}/${e.name}` : e.name; if (e.isDirectory()) look(path.join(at, e.name), n); else if (e.isFile() && TYPES[path.extname(e.name)]) files.set(`/${n}`, path.join(at, e.name)); } };
  look(dir, "");
  const server = createServer((q, r) => {
    let at = "/"; try { at = decodeURIComponent(q.url.split(/[?#]/)[0]); } catch { /* not a name of ours */ }
    const file = files.get(at === "/" ? "/index.html" : at), head = { "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "content-security-policy": "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:; form-action 'self'; base-uri 'self'; object-src 'none'" };
    if (!file || !["GET", "HEAD"].includes(q.method)) return void r.writeHead(404, head).end();
    r.writeHead(200, { ...head, "content-type": `${TYPES[path.extname(file)]}; charset=utf-8` }).end(q.method === "HEAD" ? undefined : readFileSync(file));
  });
  return new Promise((ok, no) => server.on("error", no).listen(port, host, () => ok(server)));
}

/** Reads what the designer left. A link could lead to a file of another place, so only real files count. The engine looks at each name again. */
function collect(dir) {
  const files = {}, other = []; let bytes = 0;
  const look = (at, name) => { for (const e of readdirSync(at, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const n = name ? `${name}/${e.name}` : e.name, f = path.join(at, e.name);
    if (e.isDirectory()) { look(f, n); continue; }
    if (!e.isFile() || !TYPES[path.extname(e.name)]) { other.push(n); continue; }
    if ((bytes += statSync(f).size) > MOST) throw new Error("too large"); files[n] = readFileSync(f, "utf8");
  } };
  if (existsSync(dir)) try { look(dir, ""); } catch (e) { if (e.message !== "too large") throw e; return { files: {}, other: [], large: true }; }
  return { files, other: other.slice(0, 20), large: false };
}

/** Runs in the page. All words that a person can see, also those in fields and in parts that a component keeps to itself. */
function seen() {
  const out = [], shown = (e) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  const walk = (root) => {
    for (const e of root === document ? [document.body] : root.children) if (e?.checkVisibility()) out.push(e.innerText ?? e.textContent);
    for (const e of root.querySelectorAll("*")) {
      if (e.shadowRoot) walk(e.shadowRoot);
      if (e.matches("input, textarea") && !["hidden", "password", "checkbox", "radio"].includes(e.type) && shown(e)) out.push(e.value || e.placeholder); else if (e.matches("select") && shown(e)) out.push(...[...e.selectedOptions].map((o) => o.label));
      else if (e.localName === "svg" && shown(e)) out.push(...[...e.querySelectorAll("text")].map((t) => t.textContent));
    }
  };
  if (document.body) walk(document);
  return out.join("\n");
}
const words = async (page) => { const all = []; for (const f of page.frames()) all.push(await f.evaluate(seen).catch(() => "")); return all.join("\n"); };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
/** The words that are not there, after they had their time to come. */
async function missing(page, shows, ms) {
  for (const end = Date.now() + ms; ; await pause(150)) { const all = flat(await words(page)), gone = shows.filter((t) => !all.includes(flat(t))); if (!gone.length || Date.now() > end) return gone; }
}
/** Pages load more after a click. One that never gets quiet is taken as it is. */
async function settle(page) { await pause(100); await page.waitForLoadState("load", { timeout: 10_000 }).catch(() => {}); await page.waitForLoadState("networkidle", { timeout: 1500 }).catch(() => {}); }

const ROLES = ["button", "link", "tab", "menuitem", "checkbox", "radio", "switch", "option", "menuitemcheckbox", "menuitemradio", "treeitem"];
/** What a person means by a name: exactly this name before one that only contains it, and what can be used before other words. */
async function find(page, name, kind, ms) {
  const any = (exact) => ROLES.map((r) => page.getByRole(r, { name, exact })).reduce((a, b) => a.or(b));
  const exact = kind === "click" ? [any(true), page.getByLabel(name, { exact: true }), page.getByTitle(name, { exact: true }), page.getByText(name, { exact: true })] : [page.getByLabel(name, { exact: true }), page.getByPlaceholder(name, { exact: true }), page.getByRole("textbox", { name, exact: true }), page.getByRole("combobox", { name, exact: true }), page.getByTitle(name, { exact: true })];
  // Many pages have "Sign in" at the top too. Somebody who just wrote into a form means the button in there.
  const near = kind === "click" ? exact.map((l) => page.locator(":is(form, dialog, [role=dialog]):focus-within").locator(l)) : [];
  const loose = kind === "click" ? [any(false), page.getByText(name)] : [page.getByLabel(name), page.getByPlaceholder(name)];
  for (const from = Date.now(); ; await pause(100)) {
    const late = Date.now() - from;
    for (const l of late > 1000 ? [...near, ...exact, ...loose] : [...near, ...exact]) { const one = l.filter({ visible: true }).first(); if (await one.count().catch(() => 0)) return one; }
    if (late > ms) throw new Error(kind === "click" ? `nothing with the name "${name}" can be clicked` : `there is no field with the name "${name}"`);
  }
}
const say = (s) => ("request" in s ? `${s.request.method ?? "GET"} ${s.request.path}` : Object.entries(s).map(([k, v]) => `${k} "${v}"`).join(", "));
/** One step of a person. "at" holds the page in front, because a link can open another one. */
async function act(at, step, base, ms) {
  const page = at.page;
  if ("open" in step) await page.goto(base + step.open, { waitUntil: "load" });
  else if ("click" in step) await (await find(page, step.click, "click", ms)).click({ timeout: ms });
  else if ("fill" in step) await (await find(page, step.fill, "field", ms)).fill(step.value, { timeout: ms });
  else if ("press" in step) await page.keyboard.press(step.press);
  else if ("choose" in step) {
    const f = await find(page, step.choose, "field", ms);
    if (await f.evaluate((e) => e.localName === "select")) await f.selectOption({ label: step.value }, { timeout: ms });
    else { await f.click({ timeout: ms }); await (await find(page, step.value, "click", ms)).click({ timeout: ms }); }
  } else {
    const { method = "GET", path: to, headers, json, form } = step.request, r = await at.context.request.fetch(base + to, { method, headers, timeout: 20_000, ...(json !== undefined ? { data: json, headers: { "content-type": "application/json", ...headers } } : {}), ...(form ? { form: Object.fromEntries(Object.entries(form).map(([k, v]) => [k, String(v)])) } : {}) });
    if (r.status() >= 400) throw new Error(`it answered ${r.status()}: ${(await r.text()).slice(0, 200)}`);
  }
  await settle(at.page);
}
async function picture(page, file) {
  await page.evaluate(() => document.fonts.ready.then(() => {})).catch(() => {});
  const { width, height } = page.viewportSize(), tall = Math.min(TALL, Math.max(height, await page.evaluate(() => document.documentElement.scrollHeight).catch(() => height))), how = { animations: "disabled", caret: "hide", timeout: 20_000 };
  for (const o of [{ fullPage: true, clip: { x: 0, y: 0, width, height: tall } }, {}]) { const b = await page.screenshot({ ...how, ...o }); if (b.length <= PICTURE) return writeFileSync(file, b); }
  // Photographs do not get small in this format, so such a page is shown at half its size.
  const c = await page.context().newCDPSession(page), { data } = await c.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width, height, scale: 0.5 } });
  writeFileSync(file, Buffer.from(data, "base64"));
}

/** A new visitor: no cookie, nothing kept, and the same day, language and size each time. */
async function visit(browser, base, size, fn, o = {}) {
  const context = await browser.newContext({ ...VIEW[size === "phone" ? "phone" : "desktop"], locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce", serviceWorkers: "block" }), errors = [], outside = new Set(), lost = new Set();
  try {
    context.setDefaultTimeout(20_000);
    const at = { context, page: null }, take = (p) => { at.page = p; p.on("pageerror", (e) => errors.push(first(e))); p.on("dialog", (d) => d.accept().catch(() => {})); };
    context.on("page", take);
    const out = (url) => { const u = new URL(url); return /^(data|blob|about):$/.test(u.protocol) || u.host === new URL(base).host || (!o.closed && ["localhost", "127.0.0.1"].includes(u.hostname)) ? null : `${u.protocol}//${u.host}${u.pathname}`.slice(0, 200); };
    await context.exposeBinding("factoryRefused", (_, url) => { try { if (out(url)) outside.add(out(url)); } catch { /* "eval" and "inline" are no addresses */ } });
    await context.addInitScript(() => document.addEventListener("securitypolicyviolation", (e) => window.factoryRefused(e.blockedURI)));
    context.on("response", (r) => { const u = new URL(r.url()); if (r.status() === 404 && u.host === new URL(base).host && u.pathname !== "/favicon.ico") lost.add(u.pathname); });
    // There is no network either, but this says which address it was, and at once.
    await context.route((u) => out(u.href) !== null, (r) => { outside.add(out(r.request().url())); return r.abort(); });
    await context.newPage();
    const r = await fn(at);
    return { ...r, errors: [...new Set(errors)].slice(0, 5), outside: [...outside].slice(0, 5), lost: [...lost].slice(0, 5) };
  } finally { await context.close().catch(() => {}); }
}
const place = (url) => { const u = new URL(url); return `${u.pathname === "/" ? "/index.html" : u.pathname}${u.search}${u.hash}`; };
/** Puts the values in. Texts of several places can name the same run, so it is chosen once for each state. */
const put = (v, vars) => (typeof v === "string" ? v.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (whole, n) => (Object.hasOwn(vars, n) ? String(vars[n]) : whole)) : Array.isArray(v) ? v.map((x) => put(x, vars)) : v !== null && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, put(x, vars)])) : v);

export function present() { try { createRequire("/opt/browser/").resolve("playwright-core"); return existsSync("/usr/bin/chromium"); } catch { return false; } }
async function withBrowser(fn) {
  if (!present()) throw new Error("there is no browser in this image");
  const { chromium } = createRequire("/opt/browser/")("playwright-core");
  // The sandbox around it is the fence. It has little shared memory, and the settings of a proxy are not for pages in here.
  const browser = await chromium.launch({ executablePath: "/usr/bin/chromium", args: ["--no-sandbox", "--disable-dev-shm-usage", "--no-proxy-server"] });
  try { return await fn(browser); } finally { await browser.close().catch(() => {}); }
}
const states = (d) => list(d.screens).flatMap((s) => list(s.states));

/** Opens each state of a prototype by its address and walks each flow. */
export async function prototype(design, dir, out) {
  const server = await serve(dir, 0), base = `http://127.0.0.1:${server.address().port}`, all = states(design), ms = 4000;
  try {
    return await withBrowser(async (browser) => {
      const axe = readFileSync(createRequire("/opt/browser/").resolve("axe-core/axe.min.js"), "utf8"), result = { states: [], flows: [] };
      for (const s of all) result.states.push({ id: s.id, ...(await visit(browser, base, s.size, async ({ page }) => {
        try { await page.goto(`${base}/${s.prototype}`); } catch (e) { return { problem: `it does not open: ${first(e)}`, missing: [] }; }
        await settle(page); const gone = await missing(page, list(s.shows), ms);
        await picture(page, path.join(out, `${s.id}.png`));
        await page.evaluate(axe); const found = await page.evaluate(async () => (await globalThis.axe.run()).violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, places: v.nodes.length }))).catch(() => []);
        return { problem: null, missing: gone, axe: found };
      }, { closed: true })) });
      for (const f of list(design.flows)) result.flows.push({ id: f.id, ...(await visit(browser, base, all.find((s) => s.id === f.from)?.size, async (at) => {
        const by = (id) => all.find((s) => s.id === id);
        await at.page.goto(`${base}/${by(f.from).prototype}`); await settle(at.page);
        for (const [n, step] of f.steps.entries()) {
          const to = by(step.to), wanted = place(`${base}/${to.prototype}`), stop = (why) => ({ problem: `step ${n + 1}, click "${step.click}": ${why}` });
          try { await (await find(at.page, step.click, "click", ms)).click({ timeout: ms }); } catch (e) { return stop(first(e)); }
          await settle(at.page); for (const end = Date.now() + ms; place(at.page.url()) !== wanted && Date.now() < end; ) await pause(100);
          const now = place(at.page.url()); if (now !== wanted) return stop(`it leads to ${now}, not to ${wanted} (${step.to})`);
          const gone = await missing(at.page, list(to.shows), ms); if (gone.length) return stop(`${step.to} opens, but without the words ${gone.map((t) => `"${t}"`).join(", ")}`);
        }
        return { problem: null };
      }, { closed: true })) });
      return result;
    });
  } finally { server.closeAllConnections(); server.close(); }
}
/** Reaches each state in the running product by its steps, as a person would. */
export async function product(design, base, values, out, only = []) {
  return withBrowser(async (browser) => {
    const result = { states: [] }, ms = 8000;
    for (const s of states(design)) {
      if (!s.product?.steps || (only.length && !only.includes(s.id))) continue;
      const vars = { ...values, run_id: randomBytes(4).toString("hex") };
      result.states.push({ id: s.id, ...(await visit(browser, base, s.size, async (at) => {
        let problem = null;
        for (const [n, step] of s.product.steps.entries()) try { await act(at, put(step, vars), base, ms); } catch (e) { problem = `step ${n + 1}, ${say(step)}: ${first(e)}`; break; }
        const gone = problem ? [] : await missing(at.page, list(s.shows), ms), at_ = at.page.url().replace(base, "") || "/";
        await picture(at.page, path.join(out, `${s.id}.png`)).catch(() => {});
        return { problem, missing: gone, ...(problem || gone.length ? { address: at_.slice(0, 200), text: (await words(at.page)).replace(/\s+/g, " ").trim().slice(0, 400) } : {}) };
      })) });
    }
    return result;
  });
}

const [, me, command, ...rest] = process.argv;
if (me === import.meta.filename) {
  const json = (f) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch (e) { throw new Error(`${f}: ${e.message}`); } };
  const tell = (r, out) => {
    const lines = [...r.states, ...(r.flows ?? [])].map((s) => { const bad = [s.problem, s.missing?.length ? `these words are not visible: ${s.missing.map((t) => `"${t}"`).join(", ")}` : null, s.errors.length ? `script error: ${s.errors.join("; ")}` : null, s.outside?.length ? `asks another address: ${s.outside.join(", ")}` : null].filter(Boolean); return `${s.id}: ${bad.length ? bad.join(". ") : "ok"}`; });
    console.log([...lines, `The pictures are in ${out}.`].join("\n"));
  };
  try {
    if (command === "collect") writeFileSync(rest[1], JSON.stringify(collect(rest[0])));
    else if (command === "serve") await serve(rest[0], Number(rest[1]), rest[2]);
    else if (command === "look") {
      const [address, file, size] = rest; if (!address || !file) throw new Error("say which address, and into which file the picture goes");
      await withBrowser((b) => visit(b, address, size, async ({ page }) => { await page.goto(address); await settle(page); mkdirSync(path.dirname(path.resolve(file)), { recursive: true }); await picture(page, file); return {}; })).then((r) => console.log(`The picture is in ${file} (${statSync(file).size} bytes).${r.errors.length ? ` Script errors: ${r.errors.join("; ")}` : ""}`));
    } else if (command === "prototype" || command === "product") {
      const out = command === "prototype" ? rest[2] : rest[3]; mkdirSync(out, { recursive: true });
      const r = command === "prototype" ? await prototype(json(rest[0]), rest[1], out) : await product(json(rest[0]), rest[1], json(rest[2]), out, rest.slice(4));
      writeFileSync(path.join(out, "result.json"), JSON.stringify(r)); tell(r, out);
    } else throw new Error("use look, prototype, product, collect or serve");
  } catch (e) { console.error(first(e)); process.exitCode = 1; }
}
