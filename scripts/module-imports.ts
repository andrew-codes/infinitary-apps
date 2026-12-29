import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

// The link files take these from here, never from each other: a link file inherits the tests of unit-reach.ts, which
// it leads to alone, and an import from another link file ends that (`inheritedFrom`, scripts/unit-reach.ts).

/** One explicit link: the tests that read a file the import walk does not reach them from. */
export type ContractDependency = {
  owns: (path: string, root: string, lockfilePatch: string) => boolean;
  readers: readonly string[];
  includeTests?: true;
};

const moduleImportsCache = new Map<string, ReadonlySet<string>>();

/**
 * The project files a module imports, type-only imports included as the
 * selector counts them, read from its text so a new import needs no edit
 * here.
 */
export function moduleImports(root: string, module: string): ReadonlySet<string> {
  const key = `${root}\0${module}`;
  const known = moduleImportsCache.get(key);
  if (known) return known;
  const config = ts.readConfigFile(join(root, "tsconfig.node.json"), ts.sys.readFile);
  const options = ts.convertCompilerOptionsFromJson(config.config.compilerOptions, root).options;
  const absolute = join(root, module);
  const files = new Set<string>();
  const source = ts.createSourceFile(
    module,
    readFileSync(absolute, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
    const specifier = statement.moduleSpecifier;
    if (!specifier || !ts.isStringLiteral(specifier)) continue;
    const resolved = ts.resolveModuleName(specifier.text, absolute, options, ts.sys).resolvedModule
      ?.resolvedFileName;
    const file = resolved === undefined ? undefined : relative(root, resolved);
    if (file && !file.startsWith("..") && !file.includes("node_modules/")) files.add(file);
  }
  moduleImportsCache.set(key, files);
  return files;
}
