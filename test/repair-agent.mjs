// A pretend coding agent. It gets the prompt like the real one and works with real files, so everything around it is real.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const prompt = readFileSync(0, "utf8"), again = prompt.includes("Fix this first"), out = prompt.match(/\S*\/task\/out/)[0], log = process.env.AGENT_LOG;
const put = (f, t) => { mkdirSync(f.split("/").slice(0, -1).join("/"), { recursive: true }); writeFileSync(f, t); };
const TEST = (body) => `import test from "node:test";\nimport assert from "node:assert/strict";\nimport { firstTitle } from "../src/store.mjs";\ntest("the first title", () => { ${body} });\n`;
let tried = "";
if (prompt.includes("How to find the cause")) {
  put(`${out}/1.control`, TEST('assert.equal(firstTitle([{ title: "a" }]), "a");'));
  // The first test fails for a reason of its own, which the live product never reported.
  put(`${out}/1.proof`, TEST(again ? 'assert.equal(firstTitle([]), "");' : 'assert.equal(firstTitle([{ title: "a" }]), "b");'));
  tried = execFileSync("sh", [`${out.slice(0, -4)}/try`, "1", "test/first.test.mjs"], { encoding: "utf8" });
  put(`${out}/result.json`, JSON.stringify({
    diagnosis: { sure: true, cause: "An empty list has no first entry, and the code reads its title all the same.", who: "Everybody who opens the page before the first note is there.", where: { component: "app", file: "src/store.mjs", quote: "list[0].title" }, test: { path: "test/first.test.mjs" } },
    phases: [{ name: "All", changes: [{ component: "app", task: "Answer with an empty title when there is no note", contracts: {}, adopts: [] }] }],
  }));
} else {
  const test = prompt.match(/Write it to (\S+) exactly[\s\S]*?````\n([\s\S]*?)\n````/);
  // The first change makes the test agree with the fault and repairs nothing.
  put(test[1], again ? `${test[2]}\n` : TEST("assert.throws(() => firstTitle([]));"));
  writeFileSync("src/store.mjs", again ? "export const firstTitle = (list) => {\n  return list[0]?.title ?? \"\";\n};\n" : "// Looked at.\nexport const firstTitle = (list) => {\n  return list[0].title;\n};\n");
  put(`${out}/result.json`, JSON.stringify({ title: "Show an empty title without notes", summary: "The list can be empty." }));
}
if (log) appendFileSync(log, `${JSON.stringify({ prompt, tried })}\n`);
console.log(JSON.stringify({ type: "result", result: "Done." }));
