import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ESLint } from "eslint";
import ts from "typescript";

export const repoRoot = resolve(__dirname, "../..");
const rulePath = resolve(repoRoot, ".claude/skills/infinitary-design/_adherence.oxlintrc.json");

export type RestrictedRule = { selector: string; message: string };

function typeAlias(componentPath: string, name: string): ts.TypeAliasDeclaration {
  const source = ts.createSourceFile(
    componentPath,
    readFileSync(componentPath, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  let found: ts.TypeAliasDeclaration | undefined;
  source.forEachChild((node) => {
    if (ts.isTypeAliasDeclaration(node) && node.name.text === name) found = node;
  });
  if (!found) throw new Error(`${name} is not declared in ${componentPath}`);
  return found;
}

/**
 * The property names written in a component's `type XProps = { ... }`, or in
 * the `{ ... }` part of `type XProps = { ... } & Other`, in declaration order.
 */
export function declaredProps(componentPath: string, propsType: string): string[] {
  const alias = typeAlias(componentPath, propsType);
  const literals = ts.isIntersectionTypeNode(alias.type)
    ? alias.type.types.filter(ts.isTypeLiteralNode)
    : [alias.type];
  return literals.flatMap((literal) => {
    if (!ts.isTypeLiteralNode(literal)) throw new Error(`${propsType} is not a type literal`);
    return literal.members.map((member) => {
      if (!ts.isPropertySignature(member) || !ts.isIdentifier(member.name)) {
        throw new Error(`${propsType} has a member that is not a named property`);
      }
      return member.name.text;
    });
  });
}

/**
 * Every prop name a component's props type admits, as the renderer's own
 * compiler settings resolve it, so a type that takes an element's attributes
 * from React's types (`& React.InputHTMLAttributes<...>`) counts each one.
 */
export function typeCheckedProps(componentPath: string, propsType: string): string[] {
  const config = ts.getParsedCommandLineOfConfigFile(
    resolve(repoRoot, "tsconfig.web.json"),
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
      },
    },
  );
  if (!config) throw new Error("tsconfig.web.json could not be read");
  const program = ts.createProgram([componentPath], config.options);
  const source = program.getSourceFile(componentPath);
  const alias = source?.statements.find(
    (node): node is ts.TypeAliasDeclaration =>
      ts.isTypeAliasDeclaration(node) && node.name.text === propsType,
  );
  if (!alias) throw new Error(`${propsType} is not declared in ${componentPath}`);
  const checker = program.getTypeChecker();
  return checker
    .getPropertiesOfType(checker.getTypeAtLocation(alias.name))
    .map((prop) => prop.name);
}

/** The string literals of a component's `type X = "a" | "b"`, in declaration order. */
export function declaredLiterals(componentPath: string, unionType: string): string[] {
  const alias = typeAlias(componentPath, unionType);
  if (!ts.isUnionTypeNode(alias.type)) throw new Error(`${unionType} is not a union`);
  return alias.type.types.map((type) => {
    if (!ts.isLiteralTypeNode(type) || !ts.isStringLiteral(type.literal)) {
      throw new Error(`${unionType} has a member that is not a string literal`);
    }
    return type.literal.text;
  });
}

/** The adherence rule's no-restricted-syntax entries for one component, in file order. */
export function componentRules(component: string): RestrictedRule[] {
  const config = JSON.parse(readFileSync(rulePath, "utf8")) as {
    rules: { "no-restricted-syntax": unknown[] };
  };
  return config.rules["no-restricted-syntax"].filter(
    (entry): entry is RestrictedRule =>
      typeof entry === "object" &&
      entry !== null &&
      "message" in entry &&
      typeof entry.message === "string" &&
      entry.message.startsWith(`<${component}>`),
  );
}

/** The names a selector's `/^(?:a|b|c)$/` admits, without repeats. */
export function allowlist(selector: string): string[] {
  const match = selector.match(/\/\^\(\?:([^)]+)\)\$\//);
  if (!match?.[1]) throw new Error(`no allowlist in ${selector}`);
  return [...new Set(match[1].split("|"))];
}

/** Runs the project's own adherence config, as `pnpm lint:adherence` does. */
export async function lintAdherence(filesOrCode: string[] | { code: string; filePath: string }) {
  const eslint = new ESLint({
    cwd: repoRoot,
    overrideConfigFile: resolve(repoRoot, "eslint.adherence.config.mjs"),
  });
  if (Array.isArray(filesOrCode)) return eslint.lintFiles(filesOrCode);
  return eslint.lintText(filesOrCode.code, { filePath: filesOrCode.filePath });
}

/** `path:line message` for each warning the rule gives one component. */
export function componentWarnings(
  results: Awaited<ReturnType<typeof lintAdherence>>,
  component: string,
): string[] {
  return results.flatMap((result) =>
    result.messages
      .filter((message) => message.message.startsWith(`<${component}>`))
      .map((message) => `${result.filePath}:${message.line} ${message.message}`),
  );
}
