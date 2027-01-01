/** Where an issue, a pull request or a discussion is on GitHub. GitHub shows such a mention in the other project, and everybody there can see it. */
const REF = /(?:https?:\/\/)?(?:[\w-]+\.)*github\.com\/[\w.-]+\/[\w.-]+\/(?:issues|pull|discussions)\/\d+(?:[/#?][^\s)\]>"'`]*)?|\b[\w-]+\/[\w.-]+#\d+\b/gi;
/** Leaves such addresses out of what the factory writes on GitHub. The runs that begin with a request know them, and nobody there asked to be told. */
export const withoutRefs = (t: string) => t.replace(REF, "(left out)");
/** What a title must not have, because it goes into commits, pull requests and messages. */
export const problemRefs = (t: string): string[] => [...(/https?:\/\/|\bwww\./i.test(t) || t.match(REF) ? ["an address"] : []), ...(/(?:^|[^\w&])#\d+/.test(t) ? ["the number of an issue"] : []), ...(/(?:^|[^\w.])@\w/.test(t) ? ["the name of a person"] : [])];
