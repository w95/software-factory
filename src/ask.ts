import { FactoryError } from "./quality/util.mjs";

/** Reads one line without showing it. Also works with a pipe, so a value never has to be part of a command. */
export async function askSecret(question: string): Promise<string> {
  const { stdin, stdout } = process, screen = stdin.isTTY;
  if (screen) { stdout.write(question); stdin.setRawMode(true); }
  let text = "";
  try {
    for await (const chunk of stdin.setEncoding("utf8")) for (const c of chunk as string) {
      if (c === "\u0003") throw new FactoryError("Nothing was changed");
      if (c === "\n" || c === "\r") return text;
      if (screen && (c === "\u007f" || c === "\b")) text = text.slice(0, -1); else text += c;
    }
    return text;
  } finally { if (screen) { stdin.setRawMode(false); stdout.write("\n"); } }
}
