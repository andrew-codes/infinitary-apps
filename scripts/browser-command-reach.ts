import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

/**
 * The browser commands' table: a browser test calls `commands.<name>` from
 * vitest/browser, and Vitest runs that name's function from here in its own
 * Node process, so the helper module behind a command is never one of the
 * test's imports.
 */
export const BROWSER_COMMANDS = "tests/helpers/browserCommands.ts";

const BROWSER_CONTEXT = new Set(["vitest/browser", "@vitest/browser/context"]);

/** The `commands.<name>` calls in a file that imports `commands` from vitest/browser. */
export function commandsCalled(source: ts.SourceFile): string[] {
  let imported = false;
  const names = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      BROWSER_CONTEXT.has(node.moduleSpecifier.text) &&
      node.importClause?.namedBindings &&
      ts.isNamedImports(node.importClause.namedBindings) &&
      node.importClause.namedBindings.elements.some((element) => element.name.text === "commands")
    )
      imported = true;
    else if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "commands"
    )
      names.add(node.name.text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return imported ? [...names].sort() : [];
}

const ownersByRoot = new Map<string, Map<string, string[]>>();

/**
 * For each name in the `browserCommands` table, the project modules its
 * function is imported from or calls into: an imported command's own module,
 * or for a command written in the table's file, every module whose value
 * import its body or the file's own functions it calls name. `resolve` turns
 * a specifier in the table's file into a project path.
 */
export function commandOwners(
  root: string,
  resolve: (specifier: string, from: string) => string | undefined,
): Map<string, string[]> {
  const known = ownersByRoot.get(root);
  if (known) return known;
  const owners = new Map<string, string[]>();
  ownersByRoot.set(root, owners);
  const absolute = join(root, BROWSER_COMMANDS);
  if (!existsSync(absolute)) return owners;
  const source = ts.createSourceFile(
    BROWSER_COMMANDS,
    readFileSync(absolute, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const importedFrom = new Map<string, string>();
  const declared = new Map<string, ts.Node>();
  let table: ts.ObjectLiteralExpression | undefined;
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      const clause = statement.importClause;
      if (!clause || clause.isTypeOnly) continue;
      const module = resolve(statement.moduleSpecifier.text, absolute);
      if (!module || module.includes("node_modules/")) continue;
      const bound = [
        ...(clause.name ? [clause.name] : []),
        ...(clause.namedBindings && ts.isNamedImports(clause.namedBindings)
          ? clause.namedBindings.elements.filter((element) => !element.isTypeOnly).map((element) => element.name)
          : clause.namedBindings
            ? [clause.namedBindings.name]
            : []),
      ];
      for (const name of bound) importedFrom.set(name.text, module);
    } else if (ts.isFunctionDeclaration(statement) && statement.name) {
      declared.set(statement.name.text, statement);
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || !declaration.initializer) continue;
        if (declaration.name.text === "browserCommands" && ts.isObjectLiteralExpression(declaration.initializer))
          table = declaration.initializer;
        else declared.set(declaration.name.text, declaration.initializer);
      }
    }
  }
  const reached = (name: string, seen: Set<string>): string[] => {
    if (seen.has(name)) return [];
    seen.add(name);
    const module = importedFrom.get(name);
    if (module) return [module];
    const body = declared.get(name);
    if (!body) return [];
    const found: string[] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isIdentifier(node)) found.push(...reached(node.text, seen));
      ts.forEachChild(node, visit);
    };
    visit(body);
    return found;
  };
  for (const property of table?.properties ?? []) {
    const value = ts.isShorthandPropertyAssignment(property)
      ? property.name
      : ts.isPropertyAssignment(property) && ts.isIdentifier(property.initializer)
        ? property.initializer
        : undefined;
    if (!value || !property.name || !ts.isIdentifier(property.name)) continue;
    const modules = [...new Set(reached(value.text, new Set()))].sort();
    if (modules.length > 0) owners.set(property.name.text, modules);
  }
  return owners;
}
