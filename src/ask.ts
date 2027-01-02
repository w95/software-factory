import { FactoryError } from "./quality/util.mjs";

/** Reads one line. Empty when nobody is there to answer. */
export async function ask(question: string): Promise<string> {
  const { stdin, stdout } = process; stdout.write(question);
  let text = ""; for await (const chunk of stdin.setEncoding("utf8")) { text += chunk; if (/[\r\n]/.test(text)) break; }
  return text.split(/[\r\n]/)[0]!.trim();
}
interface Ask { text: string; /** The answer is no secret, so it appears while it is typed. */ shown?: boolean; /** Throws if the answer ends it here. */ check?: (answer: string) => void; }
/** Reads one line for each question, and shows only what may be shown. Also works with a pipe, so a value never has to be part of a command. */
export async function askAll(questions: Ask[]): Promise<string[]> {
  const { stdin, stdout } = process, screen = stdin.isTTY, answers: string[] = []; let text = "", last = "";
  const done = () => { const q = questions[answers.length]!; if (screen) stdout.write("\n"); q.check?.(text); answers.push(text); text = ""; if (screen && answers.length < questions.length) stdout.write(questions[answers.length]!.text); return answers.length === questions.length; };
  if (screen) { stdout.write(questions[0]!.text); stdin.setRawMode(true); }
  try {
    for await (const chunk of stdin.setEncoding("utf8")) for (const c of chunk as string) {
      if (c === "\u0003") throw new FactoryError("Nothing was changed");
      const end = c === "\n" || c === "\r", second = c === "\n" && last === "\r"; last = c;
      if (second) continue; if (end) { if (done()) return answers; continue; }
      const shown = screen && questions[answers.length]!.shown;
      if (screen && (c === "\u007f" || c === "\b")) { if (shown && text) stdout.write("\b \b"); text = text.slice(0, -1); } else { text += c; if (shown) stdout.write(c); }
    }
    if (done()) return answers; throw new FactoryError("Nothing was changed, because an answer is missing");
  } finally { if (screen) stdin.setRawMode(false); }
}
export const askSecret = async (question: string): Promise<string> => (await askAll([{ text: question }]))[0]!;
