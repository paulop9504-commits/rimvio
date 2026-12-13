import type { FormulaAst } from "@/lib/formula-pool/types";

/** Pure AST walker — division by zero and unknown ops throw. */
export function evaluateAst(ast: FormulaAst, slots: Record<string, number>): number {
  switch (ast.op) {
    case "const":
      return ast.value;
    case "ref": {
      if (!(ast.slot in slots)) throw new Error(`missing slot value: ${ast.slot}`);
      const value = slots[ast.slot]!;
      if (!Number.isFinite(value)) throw new Error(`non-finite slot: ${ast.slot}`);
      return value;
    }
    case "add":
      return evaluateAst(ast.left, slots) + evaluateAst(ast.right, slots);
    case "sub":
      return evaluateAst(ast.left, slots) - evaluateAst(ast.right, slots);
    case "mul":
      return evaluateAst(ast.left, slots) * evaluateAst(ast.right, slots);
    case "div": {
      const right = evaluateAst(ast.right, slots);
      if (right === 0) throw new Error("division by zero");
      return evaluateAst(ast.left, slots) / right;
    }
    default: {
      const _exhaustive: never = ast;
      throw new Error(`blocked formula op: ${JSON.stringify(_exhaustive)}`);
    }
  }
}
