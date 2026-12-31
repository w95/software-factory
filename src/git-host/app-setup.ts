import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { renameSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { Definition } from "../engine/types.ts";
import type { Home } from "../runner/home.ts";
import { GitHub, PERMISSIONS, apiOf, readApp } from "./github.ts";

const safe = (s: string) => s.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

/**
 * Makes the factory's own GitHub app. You press "Create" on GitHub, and GitHub hands the key
 * straight to this process, so nobody has to copy it. The key is saved next to your other keys.
 */
export async function makeApp(home: Home, github: string, o: { org?: string; name?: string; open?: (url: string) => void; say: (line: string) => void }): Promise<string> {
  const state = randomBytes(16).toString("hex");
  let port = 0, done!: (code: string) => void; const code = new Promise<string>((r) => (done = r));
  const server = createServer((q, r) => {
    const url = new URL(q.url!, "http://x"), html = (status: number, text: string) => r.writeHead(status, { "content-type": "text/html; charset=utf-8", "referrer-policy": "no-referrer" }).end(`<!doctype html><meta charset=utf-8><title>Software factory</title><body style="font:16px system-ui;margin:3rem">${text}`);
    if (url.pathname === "/done") {
      if (url.searchParams.get("state") !== state || !url.searchParams.get("code")) return void html(400, "This address does not belong to the request that was started here.");
      html(200, "The app is made. Go back to the terminal."); return done(url.searchParams.get("code")!);
    }
    if (url.pathname !== "/") return void html(404, "Not found");
    const manifest = { name: o.name ?? `software-factory-${randomBytes(3).toString("hex")}`, url: "https://github.com", redirect_url: `http://127.0.0.1:${port}/done`, public: false, default_permissions: PERMISSIONS, default_events: [] };
    html(200, `<form method=post action="${safe(github)}/${o.org ? `organizations/${safe(encodeURIComponent(o.org))}/` : ""}settings/apps/new?state=${state}"><input type=hidden name=manifest value="${safe(JSON.stringify(manifest))}"><button style="font:inherit;padding:.6rem 1rem">Continue to GitHub</button></form>`);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  port = (server.address() as { port: number }).port;
  const start = `http://127.0.0.1:${port}/`;
  o.say(`Open ${start} and press "Continue to GitHub", then "Create GitHub App".`);
  (o.open ?? ((u) => { execFile(process.platform === "darwin" ? "open" : "xdg-open", [u], () => {}); }))(start);
  try {
    const r = await fetch(`${apiOf(github)}/app-manifests/${encodeURIComponent(await code)}/conversions`, { method: "POST", headers: { accept: "application/vnd.github+json", "user-agent": "software-factory" } });
    if (!r.ok) throw new Error(`GitHub did not hand over the new app (${r.status}). Try again`);
    const app = await r.json() as { id: number; slug: string; pem: string }, file = home.at("github-app.json");
    writeFileSync(`${file}.new`, JSON.stringify({ id: app.id, slug: app.slug, key: app.pem }), { mode: 0o600 }); renameSync(`${file}.new`, file);
    return `${github}/${github === "https://github.com" ? "apps" : "github-apps"}/${app.slug}/installations/new`;
  } finally { server.closeAllConnections(); server.close(); }
}

/** Says for every repository on GitHub whether the factory can work there. */
export async function checkApp(home: Home, d: Definition, say: (line: string) => void): Promise<boolean> {
  const app = readApp(home), host = new GitHub(home, d.github), wanted = [...new Set(Object.values(d.products).flatMap((p) => Object.values(p.components).map((c) => c.repository)).filter((r) => /^[\w-][\w.-]*\/[\w.-]+$/.test(r)))];
  if (!app) { say("The factory has no GitHub app yet."); return false; }
  let ok = true;
  for (const r of wanted) try { await host.login(r, "write"); const main = await host.mainBranch(r); if (!main) { ok = false; say(`${r}: there is no code in it yet. If you imported it, wait until GitHub has finished or import it again`); } else say(`${r}: ready. Changes are merged into "${main}", its default branch`);
    if (!(await host.login(r, "rerun").then(() => true, () => false))) say(`${r}: a failed check cannot run again yet. On GitHub, open Settings > Developer settings > GitHub Apps > ${app.slug} > Permissions, set Actions to "Read and write", save, then accept the new permission under Settings > Applications`);
    if (Object.values(d.pipelines).flat().some((id) => d.stages[id]?.deploys) && Object.values(d.products).some((p) => Object.values(p.components).some((c) => c.repository === r && c.live))) await host.mayDeploy(r).catch((e) => { ok = false; say(`${r}: ${(e as Error).message}`); }); } catch (e) { ok = false; say(`${r}: ${(e as Error).message}`); }
  if (!wanted.length) say("No component in this factory folder is on GitHub.");
  return ok;
}
