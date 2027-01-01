import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { askAll } from "./ask.ts";
import { hostProblem } from "./engine/checks.ts";
import { KEY_NAME } from "./engine/keys.ts";
import type { Definition } from "./engine/types.ts";
import { FactoryError } from "./quality/util.mjs";
import type { Home } from "./runner/home.ts";
import { valueProblem } from "./runner/loans.ts";
import type { OpenBao } from "./runner/vault.ts";

/** Many providers write into a key whether it moves real money. */
const LIVE = /(?:^|[_-])(?:live|prod|production)(?:[_-]|$)/i;
/** The factory's own keys: what is in the vault for it, and the key files that it made for itself. */
async function ownValues(home: Home, vault: OpenBao): Promise<Set<string>> {
  const files = existsSync(home.dir) ? readdirSync(home.dir).filter((f) => f.endsWith(".key")).map((f) => readFileSync(home.at(f), "utf8").trim()) : [];
  return new Set([...files, ...Object.values(home.fromFile()), ...Object.values(await vault.all())]);
}
/** Lists, saves and removes the test keys of one product. */
export async function testKeys(o: { home: Home; vault: OpenBao; definition: Definition | null; product: string; what?: string; name?: string; address?: string; say: (line: string) => void; ask?: typeof askAll }) {
  const { home, vault, product, name = "", say } = o, known = o.definition?.products[product];
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(product)) throw new FactoryError(`"${product}" is not the id of a product`);
  if (!o.what) {
    const names = await vault.testKeys(product); if (!names.length) say(`No test key is saved for ${product}.`);
    for (const n of names) { const k = await vault.readTestKey(product, n); if (k) say(`${n.padEnd(28)} for ${k.address}, version ${k.version}, ${k.at.slice(0, 16).replace("T", " ")} UTC`); }
    return;
  }
  if (!KEY_NAME.test(name)) throw new FactoryError(`"${name}" is not the name of a key. Use capitals, digits and _, such as EXAMPLE_TEST_KEY`);
  if (o.what === "remove") { if (!(await vault.testKeys(product)).includes(name)) throw new FactoryError(`No test key ${name} is saved for ${product}`); await vault.removeTestKey(product, name); return say("Removed, with all its versions. Work that uses it now loses it within a minute or two."); }
  if (o.what !== "set") throw new FactoryError("Use: keys --product ID, keys set NAME --product ID --for ADDRESS or keys remove NAME --product ID");
  const address = o.address ?? "", wrong = address ? hostProblem(known ?? { components: {} } as never, address) : "say with --for at which address the key is used, such as --for api.example.com"; if (wrong) throw new FactoryError(wrong);
  if (!known) say(`Note: the factory folder here has no product "${product}". Check the spelling, or name the folder with --root.`);
  const had = await vault.readTestKey(product, name); if (had) say(`${name} is saved already, for ${had.address}. A new value replaces it.`);
  const [, value] = await (o.ask ?? askAll)([
    { text: `Agents will cause requests to ${address} with this key. Is it a key of a test account, without real customers and real money? Type yes: `, shown: true, check: (a) => { if (a.trim().toLowerCase() !== "yes") throw new FactoryError("Nothing was changed. Only a test key may be saved here"); } },
    { text: `Value of ${name} (not shown): ` },
  ]) as [string, string], bad = valueProblem(value);
  if (bad) throw new FactoryError(`Nothing was changed, because this value is ${bad}`);
  if (LIVE.test(value)) throw new FactoryError("Nothing was changed, because this value says itself that it is a live key. Use a test key");
  const hash = (x: string) => createHash("sha256").update(x).digest("hex"), own = new Set([...await ownValues(home, vault)].map(hash)); if (own.has(hash(value))) throw new FactoryError("Nothing was changed, because this is one of the factory's own keys. It must never go to a product's work");
  await vault.writeTestKey(product, name, value, address); say(`Saved for ${product}, only for ${address}. It works at once. A run that waits for it goes on in a few minutes.`);
}
