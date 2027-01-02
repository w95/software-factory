import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parse, parseAllDocuments } from "yaml";

const top = path.resolve(import.meta.dirname, ".."), KEYS = ["vault.kind", "database.key", "opensandbox.key", "web.key", "exit.key", "attempt.key", "gateway.key", "litellm-db.key", "vault.key", "vault-admin.key", "vault-engine.key"];
/** A folder with stand-ins for the programs that would touch a real server. Each writes down how it was called. */
function lab() {
  const dir = mkdtempSync(path.join(tmpdir(), "deploy-")), at = (...p: string[]) => path.join(dir, ...p), bin = at("bin"); mkdirSync(bin);
  const program = (name: string, text: string) => { writeFileSync(path.join(bin, name), `#!/bin/bash\necho "${name} $*" >> "${at("calls")}"\n${text}\n`); chmodSync(path.join(bin, name), 0o755); };
  const calls = () => (existsSync(at("calls")) ? readFileSync(at("calls"), "utf8") : "");
  return { at, program, calls, PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`, close: () => rmSync(dir, { recursive: true, force: true }) };
}

function server() {
  const l = lab(), git = (...a: string[]) => execFileSync("git", ["-C", l.at("origin"), "-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  for (const d of ["origin/src/engine", "home", "state"]) mkdirSync(l.at(d), { recursive: true });
  const commit = (engine: string, note: string) => { writeFileSync(l.at("origin/src/engine/engine.ts"), `export const ENGINE_VERSION = "${engine}";\n// ${note}\n`); git("add", "-A"); git("commit", "-qm", note); return git("rev-parse", "HEAD"); };
  git("init", "-qb", "main");
  // The real one is tested below. This one shows what it was asked, and the link that must not reach the log.
  writeFileSync(l.at("origin/server.command"), `#!/bin/bash\necho "server.command $* on=$FACTORY_ON_SERVER user=$FACTORY_USER $(cat src/engine/engine.ts | tail -1)" >> "${l.at("calls")}"\n[ "$1" = status ] && cat "${l.at("runs")}" || echo "http://localhost:4400/?key=verysecret"\nexit $(cat "${l.at("code")}")\n`); chmodSync(l.at("origin/server.command"), 0o755);
  const first = commit("engine-3", "first"), second = commit("engine-3", "second");
  git("checkout", "-qb", "open"); const open = commit("engine-3", "not merged"); git("checkout", "-q", "main");
  for (const k of KEYS) writeFileSync(l.at("home", k), "x");
  writeFileSync(l.at("state/deployed"), `${first}\n`); writeFileSync(l.at("runs"), ""); writeFileSync(l.at("code"), "0");
  l.program("npm", ""); l.program("kubectl", "echo owner");
  const script = readFileSync(path.join(top, "infra/server/factory-deploy"), "utf8").replace("state=/var/lib/factory-deploy", `state=${l.at("state")}`).replace("home=/root/.software-factory", `home=${l.at("home")}`).replace("https://github.com/w95/software-factory.git", l.at("origin"));
  writeFileSync(l.at("deploy"), script);
  const deploy = (...a: string[]) => { rmSync(l.at("state/last.log"), { force: true }); const r = spawnSync("bash", [l.at("deploy"), ...a], { encoding: "utf8", env: { PATH: l.PATH, HOME: l.at("home"), FACTORY_DEPLOY_UNIT: "factory-deploy" } }); return { code: r.status, text: r.stdout + r.stderr + (existsSync(l.at("state/last.log")) ? readFileSync(l.at("state/last.log"), "utf8") : "") }; };
  return { ...l, commit, first, second, open, deploy, now: () => readFileSync(l.at("state/deployed"), "utf8").trim(), up: () => l.calls().includes("server.command cluster up") };
}

test("a merged commit is deployed, noted, and the page's key stays out of the log", () => {
  const s = server();
  try {
    const r = s.deploy(s.second); assert.equal(r.code, 0, r.text);
    assert.match(s.calls(), /server\.command cluster up on=1 user=owner \/\/ second/); assert.equal(s.now(), s.second);
    assert.match(readFileSync(s.at("state/history"), "utf8"), new RegExp(s.second)); assert.doesNotMatch(r.text, /verysecret/); assert.match(r.text, /key=\[hidden\]/);
    assert.equal(statSync(s.at("state")).mode & 0o777, 0o700); assert.equal(statSync(s.at("state/code/src/engine/engine.ts")).mode & 0o777, 0o644, "the images need readable files");
    assert.equal(s.deploy(s.second).code, 0, "the same commit again is fine");
  } finally { s.close(); }
});
test("nothing but a commit on main that is not older than the running one gets in", () => {
  const s = server();
  try {
    for (const bad of [[], [""], ["main"], [s.second.slice(0, 12)], [`${s.second};id`], [`--upload-pack=${s.second}`], [s.second, "--root"], [s.second, "--failed", "x"], [s.second, "--runs-open", "x"]]) { const r = s.deploy(...bad); assert.equal(r.code, 2, bad.join(" ")); assert.match(r.text, /^Use: /); }
    assert.match(s.deploy(s.open).text, /not on GitHub's main/); assert.match(s.deploy("0".repeat(40)).text, /not on GitHub's main/);
    assert.equal(s.deploy(s.second).code, 0); const before = s.calls().split("cluster up").length;
    assert.match(s.deploy(s.first).text, /is older than/); assert.equal(s.calls().split("cluster up").length, before); assert.equal(s.now(), s.second);
  } finally { s.close(); }
});
test("a missing key stops it before anything is made", () => {
  for (const k of KEYS) { const s = server(); try { rmSync(s.at("home", k)); const r = s.deploy(s.second); assert.equal(r.code, 2); assert.ok(r.text.includes(`${k} is missing`), r.text); assert.equal(s.calls(), ""); } finally { s.close(); } }
});
test("open runs are respected", () => {
  const s = server();
  try {
    writeFileSync(s.at("runs"), "0 of 3 places in use\n\nrun-1  finished  change on linkding  $1.00\nrun-2  waiting  change on linkding  $0.10\n");
    assert.equal(s.deploy(s.second).code, 0, "a run that waits for a person goes on afterwards");
    writeFileSync(s.at("runs"), "run-2  working  change on linkding  $0.10\n"); const third = s.commit("engine-3", "third");
    assert.match(s.deploy(third).text, /A run is working or queued/); assert.equal(s.now(), s.second);
    assert.equal(s.deploy(third, "--runs-open").code, 0);
    writeFileSync(s.at("runs"), "run-2  waiting  change on linkding  $0.10\n"); const fourth = s.commit("engine-4", "fourth");
    assert.match(s.deploy(fourth, "--runs-open").text, /changes from engine-3 to engine-4/); assert.equal(s.now(), third);
  } finally { s.close(); }
});
test("a failed deployment is not noted as deployed", () => {
  const s = server();
  try {
    s.program("npm", "exit 1"); assert.notEqual(s.deploy(s.second).code, 0); assert.ok(!s.up());
    s.program("npm", `echo 1 > "${s.at("code")}"; echo 0 > /dev/null`); const r = s.deploy(s.second); assert.notEqual(r.code, 0); assert.match(r.text, /Nothing says that/); assert.equal(s.now(), s.first);
  } finally { s.close(); }
});

test("--failed tells about a failed deployment of that commit, and nothing else", () => {
  const s = server(), sent = () => s.calls().split("\n").filter((x) => x.includes("messages --tell")), log = () => readFileSync(s.at("state/last.log"), "utf8");
  const tell = (commit: string) => spawnSync("bash", [s.at("deploy"), commit, "--failed"], { encoding: "utf8", env: { PATH: s.PATH, HOME: s.at("home"), FACTORY_DEPLOY_UNIT: "factory-deploy" } }).status;
  try {
    assert.equal(tell(s.second), 2, "nothing was deployed yet"); assert.equal(s.deploy(s.second).code, 0); assert.equal(tell(s.second), 2, "it did not fail"); assert.deepEqual(sent(), []);
    const third = s.commit("engine-3", "third"); s.program("npm", `echo 1 > "${s.at("code")}"`); writeFileSync(s.at("code"), "0"); assert.notEqual(s.deploy(third).code, 0); const before = log();
    assert.equal(tell(s.second), 2, "another commit"); assert.deepEqual(sent(), []);
    assert.notEqual(tell(third), 0, "Slack is away"); s.program("npm", ""); writeFileSync(s.at("code"), "0"); assert.equal(tell(third), 0);
    assert.match(sent().at(-1)!, /--tell Deployment failed --note third --detail The factory may be partly updated\. It is not tried again by itself\. on=1/); assert.equal(log(), before, "the reason stays"); assert.equal(s.now(), s.second);
    rmSync(s.at("home/web.key")); assert.equal(s.deploy(third).code, 2); assert.equal(tell(third), 0); assert.match(sent().at(-1)!, /The server keeps the version it had\./);
  } finally { s.close(); }
});

test("server.command on the server itself uses no tunnel and the local Docker", () => {
  const l = lab();
  try {
    cpSync(path.join(top, "server.command"), l.at("server.command")); writeFileSync(l.at("k3s.yaml"), "name: default\n");
    l.program("kubectl", ""); l.program("ssh", "exit 1"); l.program("docker", 'echo "image $2"'); l.program("k3s", `cat >> "${l.at("loaded")}"`);
    l.program("node", `echo "docker host: [\${DOCKER_HOST:-}]" >> "${l.at("calls")}"; [ -z "\${FACTORY_LOAD_IMAGE:-}" ] || sh -c "$FACTORY_LOAD_IMAGE" sh factory/engine:abc`);
    const run = (env: Record<string, string>, ...a: string[]) => spawnSync("bash", [l.at("server.command"), ...a], { encoding: "utf8", env: { PATH: l.PATH, HOME: l.at("home"), FACTORY_ON_SERVER: "1", FACTORY_K3S_CONFIG: l.at("k3s.yaml"), DOCKER_HOST: "ssh://elsewhere", ...env } }), go = (...a: string[]) => run({}, ...a);
    const r = go("cluster", "up"); assert.equal(r.status, 0, r.stderr);
    assert.match(l.calls(), /docker host: \[\]/); assert.match(l.calls(), /node src\/cli\.ts cluster up --cluster --context factory-server --root linkding/); assert.doesNotMatch(l.calls(), /^ssh/m);
    assert.equal(readFileSync(l.at("loaded"), "utf8"), "image factory/engine:abc\n"); assert.equal(statSync(l.at("home/.kube/factory-server.yaml")).mode & 0o777, 0o600);
    l.program("docker", "exit 1"); assert.notEqual(go("cluster", "up").status, 0, "an image that could not be read stops it");
    // Previews are on only with a file next to the keys, and a value that was given wins.
    l.program("node", `echo "previews: [\${FACTORY_PREVIEW_DOMAIN:-}] [\${FACTORY_PREVIEW_AUDIENCE:-}]" >> "${l.at("calls")}"`); go("status"); assert.match(l.calls(), /previews: \[\] \[\]\n/);
    mkdirSync(l.at("home/.software-factory"), { recursive: true }); writeFileSync(l.at("home/.software-factory/preview.env"), "FACTORY_PREVIEW_DOMAIN=example.org\nFACTORY_PREVIEW_AUDIENCE=abc   # the tag\n"); go("status"); assert.match(l.calls(), /previews: \[example\.org\] \[abc\]\n/);
    // Claude's way in: off while there is no AUD tag in the file, one setting takes it off, and it is never on without the page.
    l.program("node", `echo "mcp: [\${FACTORY_MCP_DOMAIN:-}] [\${FACTORY_MCP_AUDIENCE:-}]" >> "${l.at("calls")}"`); const text = readFileSync(l.at("server.command"), "utf8"), names = (tag: string, env: Record<string, string> = {}) => { writeFileSync(l.at("server.command"), text.replace(/^mcp=.*$/m, `mcp=${tag}`)); run(env, "status"); return l.calls().trim().split("\n").findLast((x) => x.startsWith("mcp: ")); };
    assert.match(text, /^mcp=([0-9a-f]{64} # gitleaks:allow)?$/m); assert.equal(names(""), "mcp: [] []"); assert.match(names("abc")!, /^mcp: \[mcp\.[a-z.]+\] \[abc\]$/); assert.equal(names("abc", { FACTORY_MCP_DOMAIN: "" }), "mcp: [] []"); assert.equal(names("abc", { FACTORY_PAGE_DOMAIN: "" }), "mcp: [] []"); writeFileSync(l.at("server.command"), text);
    assert.equal(go().status, 2, "no page on the server");
  } finally { l.close(); }
});

/** The timer's script with a pretend GitHub and a pretend factory-deploy, which answers with the text and the code in two files. */
function timer() {
  const l = lab(), sha = "a".repeat(40), state = (f: string) => l.at("home/.local/state/factory-autodeploy", f); mkdirSync(l.at("home"));
  const github = (main: string, ci: string) => { writeFileSync(l.at("main"), main); writeFileSync(l.at("ci"), ci); }, answer = (text: string, code = 0) => { writeFileSync(l.at("text"), text); writeFileSync(l.at("exit"), String(code)); };
  l.program("gh", `case "$2" in */commits/main) cat "${l.at("main")}";; *head_sha=$(cat "${l.at("main")}")*event=push*) cat "${l.at("ci")}";; *) exit 1;; esac`);
  l.program("sudo", `cat "${l.at("text")}"; exit $(cat "${l.at("exit")}")`); answer("Deployed.");
  const go = () => { const r = spawnSync("bash", [path.join(top, "infra/server/factory-autodeploy")], { encoding: "utf8", env: { PATH: l.PATH, HOME: l.at("home") } }); return { code: r.status, text: r.stdout + r.stderr }; };
  return { ...l, sha, state, github, answer, go, tries: () => l.calls().split("\n").filter((x) => x.startsWith("sudo ")) };
}
test("the timer deploys main's newest commit once, and only after its CI passed", () => {
  const t = timer();
  try {
    for (const ci of ["null null null", "", `${t.sha} queued null`, `${t.sha} in_progress null`, `${"b".repeat(40)} completed success`]) { t.github(t.sha, ci); assert.equal(t.go().code, 0, ci); }
    for (const ci of ["failure", "cancelled", "skipped", "timed_out"]) { t.github(t.sha, `${t.sha} completed ${ci}`); const r = t.go(); assert.equal(r.code, 1); assert.match(r.text, /CI did not pass/); }
    t.github("", `${t.sha} completed success`); assert.equal(t.go().code, 1, "main is not known"); t.program("gh", "exit 1"); assert.notEqual(t.go().code, 0, "GitHub does not answer");
    assert.deepEqual(t.tries(), []);
  } finally { t.close(); }
  const u = timer();
  try {
    u.github(u.sha, `${u.sha} completed success`); assert.equal(u.go().code, 0); assert.equal(u.go().code, 0);
    assert.deepEqual(u.tries(), [`sudo -n /usr/local/sbin/factory-deploy ${u.sha}`]);
  } finally { u.close(); }
});
test("the timer waits for a busy factory, and leaves a failed deployment to a person", () => {
  const t = timer();
  try {
    t.github(t.sha, `${t.sha} completed success`);
    t.answer("Deploying\nA run is working or queued. Wait for it, or add --runs-open. Nothing was changed.\nStopped with code 2.", 2);
    assert.equal(t.go().code, 0); assert.equal(t.go().code, 0); assert.equal(t.tries().length, 1, "not again at once");
    const old = new Date(Date.now() - 11 * 60_000); utimesSync(t.state("busy"), old, old);
    const telling = `sudo -n /usr/local/sbin/factory-deploy ${t.sha} --failed`;
    t.answer("Something broke.", 1); assert.equal(t.go().code, 1); assert.equal(t.tries().length, 3); assert.equal(t.tries()[2], telling);
    assert.match(t.go().text, /could not be sent yet/); assert.equal(t.tries()[3], telling, "the message is tried again, the deployment is not");
    t.answer("Sent."); let r = t.go(); assert.equal(r.code, 1); assert.match(r.text, /A person must look/); assert.equal(t.tries().length, 5);
    r = t.go(); assert.equal(r.code, 1); assert.equal(t.tries().length, 5, "told once");
    const next = "c".repeat(40); t.github(next, `${next} completed success`); assert.equal(t.go().code, 0); assert.equal(readFileSync(t.state("deployed"), "utf8").trim(), next);
  } finally { t.close(); }
});

/** GitHub's side of "Deployments": keeps what was made, writes each body into the calls, and answers as "mode" says. */
function shown() {
  const t = timer(), mode = (m: "ok" | "403" | "away" | "lost") => writeFileSync(t.at("mode"), m); mode("ok"); t.github(t.sha, `${t.sha} completed success`);
  t.program("gh", `mode=$(cat "${t.at("mode")}")
case "$2" in
  */commits/main) cat "${t.at("main")}"; exit;; *head_sha=*) cat "${t.at("ci")}"; exit;;
  */deployments[?]sha=*) [ $mode != away ] || exit 1; sha=\${2#*sha=}; cat "${t.at("made")}-\${sha%%&*}" 2>/dev/null; exit 0;;
esac
body=$(cat); echo "body $body" >> "${t.at("calls")}"
[ $mode != away ] || exit 1
[ $mode != 403 ] || { echo '{"message":"Resource not accessible"}'; echo "gh: Resource not accessible (HTTP 403)" >&2; exit 1; }
case "$2" in
  */deployments) sha=\${body#*'"ref":"'}; n=$(ls "${t.at()}" | grep -c ^made-); echo $((n + 7)) > "${t.at("made")}-\${sha%%'"'*}"; [ $mode != lost ] || exit 1; echo $((n + 7));;
  */statuses) echo 99;;
esac`);
  const lines = () => t.calls().split("\n"), bodies = () => lines().filter((x) => x.startsWith("body ")).map((x) => JSON.parse(x.slice(5)) as Record<string, unknown>);
  /** The programs in order: which deployment got which state, and when the real work was started. */
  const order = () => lines().flatMap((x, i) => { const b = () => JSON.parse(lines()[i + 1]!.slice(5)) as { state: string; ref: string }; return x.startsWith("sudo ") ? [x.endsWith("--failed") ? "tell" : "deploy"] : /\/deployments --method POST /.test(x) ? [`make ${b().ref[0]}`] : /\/statuses /.test(x) ? [`${/deployments\/(\d+)/.exec(x)![1]} ${b().state}`] : []; });
  const later = () => { const old = new Date(Date.now() - 11 * 60_000); utimesSync(t.state("busy"), old, old); };
  return { ...t, mode, bodies, order, later, said: (text: string) => text.split("\n").filter((x) => x.includes("GitHub does not show")) };
}
const BUSY = "A run is working or queued. verysecret";
test("GitHub shows a deployment: made once, started before the work, and done after it", () => {
  const t = shown();
  try {
    t.github(t.sha, `${t.sha} in_progress null`); t.go(); t.github(t.sha, `${t.sha} completed failure`); t.go(); assert.deepEqual(t.order(), [], "not before CI passed");
    t.github(t.sha, `${t.sha} completed success`); t.answer("Deployed. verysecret"); assert.equal(t.go().code, 0); assert.equal(t.go().code, 0);
    assert.deepEqual(t.order(), ["make a", "7 in_progress", "deploy", "7 success"]);
    const [made, started, done] = t.bodies(); assert.deepEqual({ ...made, description: "" }, { ref: t.sha, environment: "production", auto_merge: false, required_contexts: [], description: "" });
    assert.deepEqual(Object.keys(started!), ["state", "description"]); assert.equal(done!.environment_url, "https://factory.solocorp.co"); assert.doesNotMatch(t.calls(), /verysecret/);
  } finally { t.close(); }
});
test("a busy factory and a failure are shown on the same deployment, without the output", () => {
  const t = shown();
  try {
    t.answer(BUSY, 2); assert.equal(t.go().code, 0); assert.equal(t.go().code, 0); assert.deepEqual(t.order(), ["make a", "7 in_progress", "deploy", "7 queued"]);
    t.later(); t.answer("Something broke. verysecret", 1); assert.equal(t.go().code, 1);
    assert.deepEqual(t.order().slice(4), ["7 in_progress", "deploy", "7 failure", "tell"]); assert.equal(t.go().code, 1); assert.deepEqual(t.order().slice(8), ["tell"], "shown once");
    assert.doesNotMatch(t.calls(), /verysecret/); assert.ok(t.bodies().every((b) => !("environment_url" in b)));
    const next = "c".repeat(40); t.github(next, `${next} completed success`); t.answer("Deployed."); assert.equal(t.go().code, 0); assert.deepEqual(t.order().slice(9), ["make c", "8 in_progress", "deploy", "8 success"]);
  } finally { t.close(); }
});
test("GitHub that refuses or is away changes nothing, and gets the last state later", () => {
  for (const mode of ["403", "away"] as const) for (const [text, code, state] of [["Deployed.", 0, "success"], ["Something broke.", 1, "failure"], [BUSY, 2, "queued"]] as const) {
    const t = shown(), name = `${mode} ${state}`, deploys = () => t.order().filter((x) => x === "deploy").length, end = state === "failure" ? 1 : 0;
    try {
      t.mode(mode); t.answer(text, code);
      for (const look of [1, 2, 3]) { const r = t.go(); assert.equal(r.code, end, name); assert.equal(t.said(r.text).length, 1, `${name}, look ${look}: ${r.text}`); assert.equal(deploys(), 1, name); }
      assert.match(t.said(t.go().text)[0]!, mode === "403" ? /yet: HTTP 403\. / : /yet: no answer\. /);
      const before = t.order().length; t.mode("ok"); const r = t.go(); assert.equal(r.code, end); assert.deepEqual(t.said(r.text), []); t.go();
      assert.deepEqual(t.order().slice(before).filter((x) => x !== "tell"), ["make a", `7 ${state}`], name); assert.equal(deploys(), 1);
    } finally { t.close(); }
  }
});
test("the last state also reaches GitHub when main has moved on", () => {
  const t = shown(), next = "c".repeat(40);
  try {
    t.mode("away"); t.go(); t.mode("ok"); t.github(next, `${next} queued null`); const before = t.order().length; assert.equal(t.go().code, 0);
    assert.deepEqual(t.order().slice(before), ["make a", "7 success"]);
  } finally { t.close(); }
});
test("a deployment whose answer was lost is found again, not made twice", () => {
  const t = shown();
  try {
    t.mode("lost"); assert.equal(t.go().code, 0); assert.deepEqual(t.order(), ["make a", "deploy", "7 success"]);
  } finally { t.close(); }
});

/** The script on the server of each product: what the key of its workflow can make the server do. */
const SCRIPTS = {
  linkding: { file: "linkding/deploy/linkding-deploy", fill: {}, repository: "w95/linkding", branch: "master", at: "linkding-live patch deployment linkding", image: "ghcr.io/w95/linkding", pod: (image: string) => ({ initContainers: [{ name: "prepare", image }], containers: [{ name: "linkding", image }] }) },
  "a new product": { file: "starters/web-node/files/deploy/server-deploy", fill: { __ID__: "notes", __REPOSITORY__: "Acme/Notes", __IMAGE__: "ghcr.io/acme/notes" }, repository: "Acme/Notes", branch: "main", at: "notes-live patch deployment notes", image: "ghcr.io/acme/notes", pod: (image: string) => ({ containers: [{ name: "app", image }] }) },
};
type Script = (typeof SCRIPTS)[keyof typeof SCRIPTS];
function live({ file, fill, repository, branch }: Script) {
  const l = lab(), git = (...a: string[]) => execFileSync("git", ["-C", l.at("origin"), "-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(), commit = (note: string) => { git("commit", "-q", "--allow-empty", "-m", note); return git("rev-parse", "HEAD"); };
  mkdirSync(l.at("origin")); mkdirSync(l.at("home")); git("init", "-qb", branch); const first = commit("first"), second = commit("second"); git("checkout", "-qb", "open"); const open = commit("not merged"); git("checkout", "-q", branch);
  writeFileSync(l.at("refuses"), "nothing"); l.program("kubectl", `echo "a secret reason"; case "$*" in *" $(cat "${l.at("refuses")}") "*) exit 1;; esac`);
  const text = Object.entries(fill).reduce((t, [k, v]) => t.replaceAll(k, v), readFileSync(path.join(top, file), "utf8")), usual = "PATH=/usr/local/bin:/usr/bin:/bin"; assert.ok(text.includes(usual)); writeFileSync(l.at("deploy"), text.replace(usual, `PATH=${l.PATH}`).replace(`https://github.com/${repository}.git`, l.at("origin")));
  const deploy = (asked?: string, ...args: string[]) => { const r = spawnSync("bash", [l.at("deploy"), ...args], { encoding: "utf8", env: { PATH: l.PATH, HOME: l.at("home"), ...(asked === undefined ? {} : { SSH_ORIGINAL_COMMAND: asked }) } }); return { code: r.status, text: r.stdout + r.stderr }; };
  return { ...l, first, second, open, deploy, refuse: (word: string) => writeFileSync(l.at("refuses"), word) };
}
for (const [name, x] of Object.entries(SCRIPTS)) test(`the key of the workflow of ${name} can only put a merged commit live, also an older one`, () => {
  const s = live(x);
  try {
    for (const bad of [undefined, "", "deploy", "deploy main", `deploy ${s.second.slice(0, 12)}`, `deploy ${s.second};id`, `deploy ${s.second} `, `deploy ${s.second}\nid`, s.second, "bash", "deploy $(id)"]) { const r = s.deploy(bad); assert.equal(r.code, 1, String(bad)); assert.match(r.text, /^Use: deploy COMMIT/); }
    assert.equal(s.deploy(undefined, "deploy", s.second).code, 1, "words of the command line do not count");
    for (const bad of [s.open, "0".repeat(40)]) assert.equal(s.deploy(`deploy ${bad}`).text, `This commit is not on ${x.branch}. Nothing was changed.\n`);
    assert.equal(s.calls(), "", "the cluster was not asked");
    assert.deepEqual(s.deploy(`deploy ${s.second}`), { code: 0, text: `Deployed ${s.second}.\n` }); assert.deepEqual(s.deploy(`deploy ${s.first}`), { code: 0, text: `Deployed ${s.first}.\n` });
    const patches = s.calls().split("\n").filter((x) => x.includes(" patch ")); assert.equal(patches.length, 2); assert.ok(patches.every((p) => p.startsWith(`kubectl -n ${x.at} -p {`)));
    const pod = JSON.parse(patches[1]!.slice(patches[1]!.indexOf("{"))).spec.template.spec; assert.deepEqual(pod, x.pod(`${x.image}:${s.first}`));
  } finally { s.close(); }
});
for (const [name, x] of Object.entries(SCRIPTS)) test(`a failed deployment of ${name} is a failure, and the public log does not say why`, () => {
  const s = live(x);
  try {
    s.refuse("patch"); assert.deepEqual(s.deploy(`deploy ${s.second}`), { code: 1, text: "The cluster refused the change.\n" });
    s.refuse("rollout"); assert.deepEqual(s.deploy(`deploy ${s.second}`), { code: 1, text: "The new version did not start.\n" });
    assert.match(readFileSync(s.at("home/state/last.log"), "utf8"), /a secret reason/); assert.ok(!existsSync(s.at("home/state/history")));
  } finally { s.close(); }
});
for (const [name, x] of Object.entries(SCRIPTS)) test(`a commit that was taken off the main branch of ${name} cannot go live again`, () => {
  const s = live(x);
  try {
    assert.equal(s.deploy(`deploy ${s.second}`).code, 0); execFileSync("git", ["-C", s.at("origin"), "reset", "-q", "--hard", s.first]); const before = s.calls();
    assert.equal(s.deploy(`deploy ${s.second}`).text, `This commit is not on ${x.branch}. Nothing was changed.\n`); assert.equal(s.calls(), before); assert.equal(s.deploy(`deploy ${s.first}`).code, 0);
  } finally { s.close(); }
});
test("the files that put linkding live fit together, and hold no value and no address of the server", () => {
  const dir = path.join(top, "linkding/deploy"), all = parseAllDocuments(readFileSync(path.join(dir, "linkding.yaml"), "utf8")).map((d) => { assert.deepEqual(d.errors, []); return d.toJS() as any; }), one = (kind: string) => all.find((x) => x.kind === kind);
  const pod = one("Deployment").spec.template.spec; assert.deepEqual([one("Deployment").metadata.name, pod.initContainers[0].name, pod.containers[0].name, pod.runtimeClassName, pod.automountServiceAccountToken], ["linkding", "prepare", "linkding", "gvisor", false]);
  for (const x of all) assert.equal(x.kind === "Namespace" ? x.metadata.name : x.metadata.namespace, "linkding-live");
  assert.deepEqual(one("Role").rules, [{ apiGroups: ["apps"], resources: ["deployments"], resourceNames: ["linkding"], verbs: ["get", "list", "watch", "patch"] }]); assert.ok(all.filter((x) => x.kind === "Secret").every((x) => !x.data && !x.stringData));
  const rule = parse(readFileSync(path.join(top, "linkding/products/linkding.yaml"), "utf8")).components.app.live; assert.equal(rule.url, `http://linkding.linkding-live.svc.cluster.local:${one("Service").spec.ports[0].port}`);
  const flow = parse(readFileSync(path.join(dir, "deploy.yaml"), "utf8")); assert.equal(flow.jobs.build.if, `github.event.deployment.environment == '${rule.environment}'`); assert.deepEqual([flow.on, flow.permissions, flow.concurrency["cancel-in-progress"]], ["deployment", {}, false]);
  assert.deepEqual(flow.jobs.deploy.environment, { name: rule.environment, deployment: false }); assert.ok(!JSON.stringify(flow.jobs.build).includes("secrets."), "the job that builds the change has no key of the server");
  const text = readdirSync(dir).map((f) => readFileSync(path.join(dir, f), "utf8")).join("\n"), fine = ["0.0.0.0", "10.0.0.0", "172.16.0.0", "192.168.0.0", "169.254.0.0", "100.64.0.0", "1.1.1.1", "9.9.9.9"]; assert.match(text, /SERVER_ADDRESS\/32/);
  assert.deepEqual([...text.matchAll(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g)].map((m) => m[0]).filter((ip) => !fine.includes(ip)), []);
});
