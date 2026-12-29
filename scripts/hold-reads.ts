import ts from "typescript";

/** Alias tracking stays local: a name used for a gate in one function can mean something else in another. */
export function holdReadsIn(text: string, path = ""): { line: number; store: string }[] {
  if (!/\b(gate|TaskGate)\b/.test(text)) return [];
  const source = ts.createSourceFile("holds.ts", text, ts.ScriptTarget.Latest, true);
  const lines = new Map<number, string>();
  const count = (node: ts.Node, store: string) =>
    lines.set(source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, store);
  const key = (node: ts.Node) => ts.isPropertyAccessExpression(node) ? node.name.text
    : ts.isElementAccessExpression(node) && ts.isStringLiteral(node.argumentExpression) ? node.argumentExpression.text : undefined;
  let aliases = new Set<string>();
  let answers = new Set<string>();
  function ownerAnswer(node: ts.Node): boolean {
    if (ts.isIdentifier(node)) return answers.has(node.text);
    return ts.isCallExpression(node) && node.expression.getText(source) === "taskHolds";
  }
  function raw(node: ts.Node): boolean {
    if (ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isParenthesizedExpression(node)) return raw(node.expression);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) return raw(node.left);
    if (ts.isIdentifier(node)) return aliases.has(node.text);
    if (!(ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) || key(node) !== "gate") return false;
    if (ownerAnswer(node.expression)) return false;
    // These fields hold timestamps, panel switches, consent keys, sign-in IDs or refusals, not task gates.
    const field = node.getText(source);
    return !(
      (path.endsWith("/captainAllowances.ts") && field === "entry.gate") ||
      ((path.endsWith("/surfaces.ts") || path.endsWith("/plugins/builtin/manifest.ts")) && field === "folder.gate") ||
      (path.endsWith("/queueWait.ts") && field === "stamps?.gate") ||
      (path.endsWith("/taskWaits.ts") && field === "record.shape?.start_wait_since?.gate") ||
      (path.endsWith("/cardYeses.ts") && field === "input.allows?.gate") ||
      (path.endsWith("/forgeSignInWaits.ts") && field === "stands.gate") ||
      (path.endsWith("/outsideYeses.ts") && (field === "yes.gate" || field === "entry.gate")) ||
      (path.endsWith("/settleService.ts") && field === "looked.gate") ||
      (path.endsWith("/firstmateContext.ts") && field === "entry?.gate") ||
      (path.endsWith("/cardActions.ts") && field === "allowanceOffer.gate")
    );
  }
  function bind(name: ts.BindingName, fromGate: boolean, answer = false) {
    if (ts.isIdentifier(name)) {
      if (answer) answers.add(name.text);
      else answers.delete(name.text);
      if (fromGate) aliases.add(name.text);
      else aliases.delete(name.text);
    } else if (ts.isObjectBindingPattern(name)) {
      for (const element of name.elements) {
        const property = (element.propertyName ?? element.name).getText(source);
        if (fromGate && property === "kind") count(element, "gate kind");
        bind(element.name, !answer && property === "gate");
      }
    }
  }
  function visit(node: ts.Node) {
    const outer = aliases;
    const outerAnswers = answers;
    if (ts.isFunctionLike(node) || ts.isBlock(node)) {
      aliases = new Set(outer);
      answers = new Set(outerAnswers);
    }
    if (ts.isVariableDeclaration(node) || ts.isParameter(node)) {
      if (node.type?.getText(source) === "AppPanelFolder") return;
      const value = node.initializer;
      bind(node.name, Boolean(value && raw(value)) || Boolean(node.type && /^TaskGate\b/.test(node.type.getText(source))), Boolean(value && ownerAnswer(value)));
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(node.left)) {
      bind(node.left, raw(node.right), ownerAnswer(node.right));
    }
    if (ts.isCallExpression(node) && !["taskHolds", "liveGate", "liveGates", "Boolean"].includes(node.expression.getText(source))) {
      for (const arg of node.arguments) if (raw(arg)) count(arg, "gate helper");
    }
    if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && key(node) === "kind" && raw(node.expression)) count(node, "gate kind");
    if (ts.isExpression(node) && raw(node)) {
      const parent = node.parent;
      if (((ts.isIfStatement(parent) || ts.isWhileStatement(parent)) && parent.expression === node)
        || (ts.isConditionalExpression(parent) && parent.condition === node)
        || (ts.isPrefixUnaryExpression(parent) && parent.operator === ts.SyntaxKind.ExclamationToken)
        || (ts.isCallExpression(parent) && parent.expression.getText(source) === "Boolean")
        || (ts.isBinaryExpression(parent) && (parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken || parent.operatorToken.kind === ts.SyntaxKind.BarBarToken || /^(null|undefined)$/.test((parent.left === node ? parent.right : parent.left).getText(source)) && parent.operatorToken.kind !== ts.SyntaxKind.QuestionQuestionToken))) count(node, "gate presence");
    }
    ts.forEachChild(node, visit);
    aliases = outer;
    answers = outerAnswers;
  }
  visit(source);
  return Array.from(lines, ([line, store]) => ({ line, store }));
}
