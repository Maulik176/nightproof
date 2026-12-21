import ts from "typescript";
import type { Gap } from "../sonar/gap-report.ts";

type Part = { text: string; preferred: boolean };
const operators = new Set(["if", "?", "&&", "||", "??", "!", "&&=", "||=", "??=", "true", "false", "return",
  "<", "<=", ">", ">=", "==", "!=", "===", "!==", "instanceof", "in", "++", "--", "length"]);

function logStatement(node: ts.Node, tree: ts.SourceFile) {
  if (!ts.isExpressionStatement(node) || !ts.isCallExpression(node.expression)) return false;
  const callee = node.expression.expression.getText(tree);
  return /^(?:(?:[\w$]+\.)*(?:console|logger|log)\??\.(?:log|debug|trace|info|warn|error|fatal)|log)$/.test(callee);
}

function controlValue(node: ts.Node) {
  if (ts.isIfStatement(node) || ts.isWhileStatement(node) || ts.isDoStatement(node) || ts.isReturnStatement(node)) return node.expression;
  if (ts.isForStatement(node) || ts.isConditionalExpression(node)) return node.condition;
  if (ts.isArrowFunction(node) && !ts.isBlock(node.body)) return node.body;
}

// Parse each saved fragment, not the current checkout. Trivia is absent from the syntax tokens;
// mask literal text but retain the expressions inside interpolated templates.
function parts(file: string, source: string) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  const tokens: Part[] = [];
  function visit(node: ts.Node, preferred: boolean) {
    if (logStatement(node, tree)) return;
    if (ts.isToken(node)) {
      const literal = ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node);
      const text = literal ? "<string>" : node.getText(tree);
      if (text) tokens.push({ text, preferred: preferred || operators.has(text) || ts.isNumericLiteral(node) });
      return;
    }
    const value = controlValue(node);
    for (const child of node.getChildren(tree)) visit(child, preferred || child === value);
  }
  visit(tree, false);
  return tokens;
}

/** Compare only the changed tokens: an unrelated condition in the surrounding snippet earns no priority. */
export function mutationKind({ file, original, replacement }: Pick<Gap, "file" | "original" | "replacement">) {
  const before = parts(file, original), after = parts(file, replacement);
  let start = 0;
  while (start < before.length && before[start].text === after[start]?.text) start++;
  if (start === before.length && start === after.length) return "cosmetic";
  let a = before.length, b = after.length;
  while (a > start && b > start && before[a - 1].text === after[b - 1].text) { a--; b--; }
  const changed = [...before.slice(start, a), ...after.slice(start, b)];
  return changed.some(t => t.preferred) ? "behavior" : "other";
}
