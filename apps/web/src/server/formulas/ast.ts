export type Node =
  | { kind: "number"; value: number; start: number; end: number }
  | { kind: "string"; value: string; start: number; end: number }
  | { kind: "boolean"; value: boolean; start: number; end: number }
  | { kind: "ident"; name: string; start: number; end: number }
  | { kind: "unary"; op: "-" | "not"; operand: Node; start: number; end: number }
  | { kind: "binary"; op: string; left: Node; right: Node; start: number; end: number }
  | { kind: "ternary"; test: Node; consequent: Node; alternate: Node; start: number; end: number }
  | { kind: "call"; callee: string; args: Node[]; start: number; end: number }
  | { kind: "method"; object: Node; name: string; args: Node[]; start: number; end: number }
  | { kind: "index"; object: Node; index: Node; start: number; end: number }
  | { kind: "list"; items: Node[]; start: number; end: number };

export function walk(node: Node, visit: (n: Node) => void): void {
  visit(node);
  switch (node.kind) {
    case "unary":
      walk(node.operand, visit);
      break;
    case "binary":
      walk(node.left, visit);
      walk(node.right, visit);
      break;
    case "ternary":
      walk(node.test, visit);
      walk(node.consequent, visit);
      walk(node.alternate, visit);
      break;
    case "call":
      node.args.forEach((a) => walk(a, visit));
      break;
    case "method":
      walk(node.object, visit);
      node.args.forEach((a) => walk(a, visit));
      break;
    case "index":
      walk(node.object, visit);
      walk(node.index, visit);
      break;
    case "list":
      node.items.forEach((a) => walk(a, visit));
      break;
  }
}
