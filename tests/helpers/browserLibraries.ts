import { existsSync, readFileSync, statSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join, resolve } from "node:path";
import type ts from "typescript";
import type { Alias, AliasOptions, Plugin } from "vite";

/**
 * The libraries the browser project's page imports, each in Vite's saved
 * bundle before the first test starts (docs/testing.md, "The browser layer").
 *
 * Vite bundles the libraries a page imports into a saved bundle and reuses it
 * while the lockfile and its config are unchanged, finding no import a newer
 * source added. A library the saved bundle lacks is then found while a test
 * runs: Vite bundles everything again and reloads the page, and a reload in
 * the middle of a test leaves it a blank page (INF-14504's first run, after a
 * rebase brought the window's first import of zustand/react/shallow).
 *
 * So the browser project's own Vite server names every library its page
 * imports in `optimizeDeps.include`, read from the source on every run. Vite's
 * saved bundle keeps a hash of that list, so a library the window starts to
 * import changes the hash and Vite bundles again before the page loads. A
 * saved bundle that lacks a listed library though its hash still matches, as
 * one edited by hand does, is bundled again too.
 */

/** A module Vite reads as script, the only kind it bundles from a library. */
const SCRIPT = /\.[cm]?[jt]sx?$/;
const DECLARATION = /\.d\.[cm]?ts$/;
const EXTENSIONS = [".ts", ".tsx", ".mts", ".js", ".jsx", ".mjs"];
const BUILTINS = new Set(builtinModules);

export type WindowGraph = {
  /** The files Vite's own scan starts from: the browser tests and setup files, and Vitest's own. */
  entries: readonly string[];
  alias: AliasOptions | undefined;
  /** Libraries Vite leaves out of its bundle, such as Vitest's own, and those under them. */
  exclude: readonly string[];
  /** The project folder whose node_modules holds its libraries. */
  root: string;
};

/**
 * Every library a module of the page imports, walked from the entries
 * through the project's own files, as Vite's scan walks them: static imports
 * and re-exports, and dynamic imports of a literal name. The walk stays out
 * of node_modules, as a library's own imports are bundled with it. An import
 * a compiler drops, one marked `type`, names no library; a worker's imports
 * are left to the worker, which Vite's scan does not follow either.
 */
export async function windowLibraries(graph: WindowGraph): Promise<string[]> {
  // Loaded here rather than with the config, which every Vitest run reads.
  const { default: compiler } = await import("typescript");
  const aliases = aliasList(graph.alias);
  const libraries = new Set<string>();
  const seen = new Set<string>();
  const queue = graph.entries
    .map((entry) => resolve(graph.root, entry))
    .filter((entry) => SCRIPT.test(entry) && !entry.split(/[\\/]/).includes("node_modules"));
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const specifier of imports(compiler, file)) {
      // A query asks Vite for the file as text or a link, never as a module.
      if (specifier.includes("?")) continue;
      const target = aliased(specifier, aliases);
      if (target !== undefined || specifier.startsWith(".") || specifier.startsWith("/")) {
        const path = target ?? resolve(dirname(file), specifier);
        const next = moduleFile(path);
        if (next && !next.split(/[\\/]/).includes("node_modules")) queue.push(next);
        continue;
      }
      if (library(specifier, graph)) libraries.add(specifier);
    }
  }
  return [...libraries].sort();
}

/**
 * Each project file a module loads before its body runs, walked from the
 * entries as Vite's module runner loads them: static imports and re-exports,
 * through the project's aliases. Dynamic imports run later, so they are left
 * out, as are imports a compiler drops and node_modules.
 */
export async function staticImports(
  graph: Omit<WindowGraph, "exclude">,
): Promise<Map<string, string[]>> {
  const { default: compiler } = await import("typescript");
  const aliases = aliasList(graph.alias);
  const found = new Map<string, string[]>();
  const queue = graph.entries.map((entry) => resolve(graph.root, entry));
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (found.has(file)) continue;
    const next: string[] = [];
    for (const specifier of imports(compiler, file, false)) {
      if (specifier.includes("?")) continue;
      const target = aliased(specifier, aliases);
      if (target === undefined && !specifier.startsWith(".") && !specifier.startsWith("/"))
        continue;
      const path = moduleFile(target ?? resolve(dirname(file), specifier));
      if (path && !path.split(/[\\/]/).includes("node_modules")) next.push(path);
    }
    found.set(file, next);
    queue.push(...next);
  }
  return found;
}

/**
 * The listed libraries the saved bundle in a Vite cache folder lacks. A
 * folder with no saved bundle, or one whose record Vite cannot read, lacks
 * none: Vite bundles every library before serving a page then on its own.
 */
export function missingFromSavedBundle(cacheDir: string, include: readonly string[]): string[] {
  let record: { optimized?: Record<string, unknown> };
  try {
    record = JSON.parse(readFileSync(join(cacheDir, "deps", "_metadata.json"), "utf8"));
  } catch {
    return [];
  }
  const optimized = record.optimized ?? {};
  return [...new Set(include)].filter((id) => !Object.hasOwn(optimized, id));
}

/**
 * The browser project's plugin. Its server is the one whose config Vitest's
 * browser plugin gives scan entries; the project's own Node server has none
 * and is left alone. It runs after that plugin, whose excludes and entries
 * it reads.
 */
export function browserLibraries(): Plugin {
  return {
    name: "infinitary:browser-libraries",
    enforce: "post",
    async config(config) {
      const entries = config.optimizeDeps?.entries;
      if (!Array.isArray(entries) || entries.length === 0 || !config.cacheDir) return;
      const root = resolve(config.root ?? process.cwd());
      const libraries = await windowLibraries({
        entries,
        alias: config.resolve?.alias,
        exclude: config.optimizeDeps?.exclude ?? [],
        root,
      });
      const include = [...(config.optimizeDeps?.include ?? []), ...libraries];
      const missing = missingFromSavedBundle(resolve(root, config.cacheDir), include);
      if (missing.length === 0) return { optimizeDeps: { include: libraries } };
      console.info(
        `[browser libraries] Vite's saved bundle lacks ${missing.join(", ")}: bundling every library again before the first test.`,
      );
      return { optimizeDeps: { include: libraries, force: true } };
    },
  };
}

function aliasList(alias: AliasOptions | undefined): Alias[] {
  if (!alias) return [];
  if (Array.isArray(alias)) return alias as Alias[];
  return Object.entries(alias).map(([find, replacement]) => ({ find, replacement }));
}

/** Where Vite's alias plugin sends a specifier, matching a name whole or as a folder. */
function aliased(specifier: string, aliases: readonly Alias[]): string | undefined {
  for (const { find, replacement } of aliases) {
    if (typeof find === "string") {
      if (specifier === find || specifier.startsWith(`${find}/`))
        return replacement + specifier.slice(find.length);
    } else if (find.test(specifier)) return specifier.replace(find, replacement);
  }
  return undefined;
}

/** A bare name Vite would bundle: an installed library's script, not a Node builtin or an excluded one. */
function library(specifier: string, graph: WindowGraph): boolean {
  if (specifier.startsWith("node:") || BUILTINS.has(specifier.split("/")[0] as string))
    return false;
  if (graph.exclude.some((id) => specifier === id || specifier.startsWith(`${id}/`))) return false;
  const parts = specifier.split("/");
  const nameParts = specifier.startsWith("@") ? 2 : 1;
  if (parts.length < nameParts) return false;
  const name = parts.slice(0, nameParts).join("/");
  const deep = parts.slice(nameParts);
  const last = deep.at(-1);
  // A stylesheet or picture inside a library is no script for Vite to bundle.
  if (last !== undefined && /\.[a-z0-9]+$/i.test(last) && !SCRIPT.test(last)) return false;
  return existsSync(join(graph.root, "node_modules", name));
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** The project file a path names, completed as Vite completes it. */
function moduleFile(path: string): string | undefined {
  if (SCRIPT.test(path) && !DECLARATION.test(path) && isFile(path)) return path;
  for (const extension of EXTENSIONS) if (isFile(path + extension)) return path + extension;
  for (const extension of EXTENSIONS)
    if (isFile(join(path, `index${extension}`))) return join(path, `index${extension}`);
  return undefined;
}

/** The names a file imports at run time, read without type-checking it. */
function imports(compiler: typeof ts, file: string, dynamic = true): string[] {
  const text = readFileSync(file, "utf8");
  if (!/\b(?:import|from)\b/.test(text)) return [];
  const kind = file.endsWith("x") ? compiler.ScriptKind.TSX : compiler.ScriptKind.TS;
  const source = compiler.createSourceFile(file, text, compiler.ScriptTarget.Latest, false, kind);
  const found: string[] = [];
  for (const statement of source.statements) {
    if (compiler.isImportDeclaration(statement) && !typeOnlyImport(compiler, statement)) {
      if (compiler.isStringLiteral(statement.moduleSpecifier))
        found.push(statement.moduleSpecifier.text);
    } else if (
      compiler.isExportDeclaration(statement) &&
      statement.moduleSpecifier &&
      compiler.isStringLiteral(statement.moduleSpecifier) &&
      !typeOnlyExport(compiler, statement)
    )
      found.push(statement.moduleSpecifier.text);
  }
  if (dynamic && text.includes("import(")) {
    const visit = (node: ts.Node): void => {
      if (
        compiler.isCallExpression(node) &&
        node.expression.kind === compiler.SyntaxKind.ImportKeyword &&
        node.arguments[0] &&
        compiler.isStringLiteralLike(node.arguments[0])
      )
        found.push(node.arguments[0].text);
      compiler.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
}

/** An import the compiler drops: `import type`, or one naming only types. */
function typeOnlyImport(compiler: typeof ts, statement: ts.ImportDeclaration): boolean {
  const clause = statement.importClause;
  if (!clause) return false;
  if (clause.isTypeOnly) return true;
  const bindings = clause.namedBindings;
  return (
    clause.name === undefined &&
    bindings !== undefined &&
    compiler.isNamedImports(bindings) &&
    bindings.elements.length > 0 &&
    bindings.elements.every((element) => element.isTypeOnly)
  );
}

function typeOnlyExport(compiler: typeof ts, statement: ts.ExportDeclaration): boolean {
  if (statement.isTypeOnly) return true;
  const clause = statement.exportClause;
  return (
    clause !== undefined &&
    compiler.isNamedExports(clause) &&
    clause.elements.length > 0 &&
    clause.elements.every((element) => element.isTypeOnly)
  );
}
