import path from "node:path";
import type { Component, Reading } from "../engine/types.ts";
import { readPatch } from "../web/diff.ts";

/**
 * How closely a changed file has to be read. "deep" files decide who may do and see what, and what happens to the data: they come first, and
 * they are read again after every repair. "light" ones are texts and styles. Nobody has to read what only a program wrote or can read.
 */
export type Depth = "deep" | "normal" | "light" | "none";

/** Lists of exact versions. Another check compares them with the approved packages. */
export const LOCKS = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|uv\.lock|poetry\.lock|Pipfile\.lock|pdm\.lock|Cargo\.lock|go\.(?:mod|sum)|Gemfile\.lock|composer\.lock|gradle\.lockfile|packages\.lock\.json|mix\.lock|pubspec\.lock)$/;
/** go.mod is written by people too, so it is read. */
const WRITTEN = /(^|\/)go\.mod$/;
const IMAGE = /\.(png|jpe?g|gif|webp|avif|ico|bmp|tiff?|woff2?|ttf|otf|eot|mp3|mp4|webm|pdf)$/i;
/** Only names that a tool gives. A folder such as "dist" can also hold what people wrote. */
const GENERATED = /(\.min\.(js|css)|\.(js|css|mjs|cjs)\.map|_pb2(_grpc)?\.pyi?|\.pb\.go|\.pb\.(cc|h)|\.g\.dart)$|(^|\/)__generated__\//;
const LIGHT = /\.(md|rst|adoc|txt|css|scss|sass|less|po|svg)$|(^|\/)(LICEN[CS]E|CHANGELOG|AUTHORS|CONTRIBUTORS)$/i;
/** These look like texts, but they say which packages are installed. */
const PACKAGES = /(^|\/)(requirements|constraints)[\w.-]*\.txt$|(^|\/)CMakeLists\.txt$/i;
const TEST = /(^|\/)(tests?|specs?|__tests__|e2e|testdata|fixtures)\/|(^|\/)(test_[^/]*|conftest\.py)$|[._-](test|spec)\.\w+$/i;
const DEEP = new Set("auth authn authz authentication authorization login logins logout signin signup session sessions password passwords credential credentials token tokens oauth oidc saml sso jwt csrf permission permissions acl rbac policy policies access guard guards security crypto secret secrets migration migrations migrate model models schema schemas sql db database query queries queryset dao repository repositories orm prisma".split(" "));
const words = (file: string) => file.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/);
/** From the folder of the component, as everywhere in the product file. */
const inside = (file: string, c: Component) => (!c.path || c.path === "." ? file : file.startsWith(`${c.path}/`) ? file.slice(c.path.length + 1) : null);

/** The product file has the last word, except about files that hold no text. Code is light only if it says so. */
export function depthOf(file: string, c: Component, text = true): Depth {
  const own = inside(file, c), is = (globs: string[] = []) => own !== null && globs.some((g) => path.matchesGlob(own, g));
  if (!text || IMAGE.test(file) || (LOCKS.test(file) && !WRITTEN.test(file))) return "none";
  if (is(c.review?.deep)) return "deep";
  if (is(c.review?.light)) return "light";
  if (GENERATED.test(file)) return "none";
  if (LIGHT.test(file) && !PACKAGES.test(file)) return "light";
  return !TEST.test(own ?? file) && words(own ?? file).some((w) => DEEP.has(w)) ? "deep" : "normal";
}

/** The part of a patch that belongs to each file. */
export function partsOf(patch: string): Map<string, { text: boolean; part: string }> {
  const out = new Map<string, { text: boolean; part: string }>();
  for (const part of patch.split(/^(?=diff --git )/m)) for (const f of readPatch(part)) { const was = out.get(f.name); out.set(f.name, { text: (was?.text ?? true) && !/^(GIT binary patch|Binary files )/m.test(part), part: (was?.part ?? "") + part }); }
  return out;
}

/** What one reviewer has to read. "known" says whether a file was read before in this run and is the same as then. */
export function readingOf(patch: string, c: Component, known: (file: string, part: string, depth: Depth) => boolean = () => false): Reading {
  const r: Reading = { deep: [], normal: [], light: [], none: [], known: [] };
  for (const [file, { text, part }] of partsOf(patch)) { const d = depthOf(file, c, text); (d !== "none" && known(file, part, d) ? r.known : r[d]).push(file); }
  return r;
}
