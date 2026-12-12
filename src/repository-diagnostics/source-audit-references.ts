import type { Node, Program } from "oxc-parser";
import type { StaticReference } from "./source-audit-static-transfer.ts";

function collectBindingNames(node: unknown, into: Set<string>): void {
  const record = node as Record<string, unknown> | null;
  if (!record || typeof record !== "object") {
    return;
  }
  switch (record.type) {
    case "Identifier":
      if (typeof record.name === "string") {
        into.add(record.name);
      }
      return;
    case "ObjectPattern":
      for (const property of record.properties as unknown[]) {
        collectBindingNames((property as Record<string, unknown> | null)?.value, into);
      }
      return;
    case "ArrayPattern":
      for (const element of record.elements as unknown[]) {
        collectBindingNames(element, into);
      }
      return;
    case "RestElement":
      collectBindingNames(record.argument, into);
      return;
    case "AssignmentPattern":
      collectBindingNames(record.left, into);
      return;
    default:
      return;
  }
}

/**
 * Local names used as JSX with at least one attribute, or referenced inside
 * a component element's attribute value (passed as a prop to another
 * component, including through conditionals/logical expressions), minus
 * names shadowed by a local declaration/parameter (unresolvable bindings
 * stay unresolved). Lowercase intrinsic elements do not count.
 */
export function collectJsxPropsLocals(
  program: Program,
  visitorKeys: Record<string, string[]>,
): Set<string> {
  const used = new Set<string>();
  const shadowed = new Set<string>();
  function collectAttributeIdentifiers(node: unknown): void {
    if (!node || typeof node !== "object" || !("type" in node)) {
      return;
    }
    const record = node as Record<string, unknown>;
    if (
      (record.type === "Identifier" || record.type === "JSXIdentifier") &&
      typeof record.name === "string"
    ) {
      used.add(record.name);
    }
    for (const key of visitorKeys[String(record.type)] ?? []) {
      const value = record[key];
      for (const child of Array.isArray(value) ? value : [value]) {
        collectAttributeIdentifiers(child);
      }
    }
  }
  function visit(node: Node): void {
    const record = node as unknown as Record<string, unknown>;
    if (node.type === "JSXOpeningElement") {
      const name = record.name as Record<string, unknown> | undefined;
      const attributes = record.attributes as unknown[] | undefined;
      if (name?.type === "JSXIdentifier" && typeof name.name === "string" && attributes?.length) {
        used.add(name.name);
      }
      const isComponentElement =
        name?.type === "JSXMemberExpression" ||
        (name?.type === "JSXIdentifier" &&
          typeof name.name === "string" &&
          /^[A-Z]/.test(name.name));
      if (isComponentElement && attributes) {
        for (const attribute of attributes) {
          const entry = attribute as Record<string, unknown>;
          collectAttributeIdentifiers(entry.value ?? entry.argument);
        }
      }
    } else if (node.type === "VariableDeclarator") {
      collectBindingNames(record.id, shadowed);
    } else if (
      node.type === "FunctionDeclaration" ||
      node.type === "FunctionExpression" ||
      node.type === "ArrowFunctionExpression" ||
      node.type === "ClassDeclaration" ||
      node.type === "ClassExpression"
    ) {
      collectBindingNames(record.id, shadowed);
      for (const param of record.params as unknown[]) {
        collectBindingNames(param, shadowed);
      }
    } else if (node.type === "CatchClause") {
      collectBindingNames(record.param, shadowed);
    }
    for (const key of visitorKeys[node.type] ?? []) {
      const value = record[key];
      for (const child of Array.isArray(value) ? value : [value]) {
        if (child && typeof child === "object" && "type" in child) {
          visit(child as Node);
        }
      }
    }
  }
  visit(program);
  for (const name of shadowed) {
    used.delete(name);
  }
  return used;
}

/** Eager ESTree declarations in body order, normalized for the audit. */
export function referencesFromProgram(program: Program): StaticReference[] {
  const references: StaticReference[] = [];
  for (const declaration of program.body) {
    if (declaration.type === "ImportDeclaration") {
      const values =
        declaration.importKind === "type"
          ? []
          : declaration.specifiers.filter(
              (entry) => entry.type !== "ImportSpecifier" || entry.importKind !== "type",
            );
      references.push({
        start: declaration.start,
        source: declaration.source.value,
        runtime:
          declaration.importKind !== "type" &&
          (declaration.specifiers.length === 0 || values.length > 0),
        names: values.flatMap((entry) =>
          entry.type === "ImportDefaultSpecifier"
            ? ["default"]
            : entry.type === "ImportSpecifier"
              ? [entry.imported.type === "Identifier" ? entry.imported.name : entry.imported.value]
              : [],
        ),
        namespace: values.some((entry) => entry.type === "ImportNamespaceSpecifier"),
        wildcard: false,
        locals: values.map((entry) => entry.local.name),
      });
    } else if (declaration.type === "ExportNamedDeclaration" && declaration.source) {
      const values =
        declaration.exportKind === "type"
          ? []
          : declaration.specifiers.filter((entry) => entry.exportKind !== "type");
      references.push({
        start: declaration.start,
        source: declaration.source.value,
        runtime: values.length > 0,
        names: values.map((entry) =>
          entry.local.type === "Identifier" ? entry.local.name : entry.local.value,
        ),
        namespace: false,
        wildcard: false,
      });
    } else if (declaration.type === "ExportAllDeclaration") {
      references.push({
        start: declaration.start,
        source: declaration.source.value,
        runtime: declaration.exportKind !== "type",
        names: [],
        namespace: declaration.exportKind !== "type",
        wildcard: true,
      });
    }
  }
  return references;
}
