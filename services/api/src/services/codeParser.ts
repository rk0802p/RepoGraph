import Parser from "tree-sitter";
import JavaScript from "tree-sitter-javascript";
import TypeScript from "@sengac/tree-sitter-typescript";
import type { CodeSymbol, CodeImport } from "@repograph/shared-types";

export type { CodeSymbol, CodeImport };

export type ParsedCode = {
  symbols: CodeSymbol[];
  imports: CodeImport[];
  parseError?: string;
};

export interface LanguageParserAdapter {
  readonly id: string;
  readonly extensions: readonly string[];
  parse(source: string): ParsedCode;
}

export class ParserRegistry {
  private readonly adaptersByExtension = new Map<string, LanguageParserAdapter>();
  private defaultAdapter: LanguageParserAdapter | undefined;

  register(adapter: LanguageParserAdapter, options?: { isDefault?: boolean }): void {
    for (const ext of adapter.extensions) {
      this.adaptersByExtension.set(ext.toLowerCase(), adapter);
    }
    if (options?.isDefault) {
      this.defaultAdapter = adapter;
    }
  }

  getAdapter(extension: string): LanguageParserAdapter | undefined {
    return this.adaptersByExtension.get(extension.toLowerCase());
  }

  supports(extension: string): boolean {
    return this.adaptersByExtension.has(extension.toLowerCase());
  }

  parse(source: string, extension: string): ParsedCode {
    const adapter = this.getAdapter(extension) ?? this.defaultAdapter;
    if (!adapter) {
      return {
        symbols: [],
        imports: [],
        parseError: `No parser adapter registered for extension "${extension}"`,
      };
    }

    try {
      return adapter.parse(source);
    } catch (err: unknown) {
      return {
        symbols: [],
        imports: [],
        parseError: err instanceof Error ? err.message : "Parse error",
      };
    }
  }
}

function collectBindingNames(node: Parser.SyntaxNode): string[] {
  if (node.type === "identifier") {
    return [node.text];
  }

  if (node.type === "shorthand_property_identifier_pattern") {
    return [node.text];
  }

  if (node.type === "pair_pattern") {
    const value = node.childForFieldName("value");
    return value ? collectBindingNames(value) : [];
  }

  if (
    node.type === "assignment_pattern" ||
    node.type === "object_assignment_pattern"
  ) {
    const left = node.childForFieldName("left");
    return left ? collectBindingNames(left) : [];
  }

  if (node.type === "array_pattern" || node.type === "object_pattern") {
    return node.namedChildren.flatMap(collectBindingNames);
  }

  return [];
}

function isDefaultExportStatement(node: Parser.SyntaxNode): boolean {
  if (node.type !== "export_statement") {
    return false;
  }
  return node.children.some((child) => !child.isNamed && child.type === "default");
}

function getDeclarationNode(node: Parser.SyntaxNode): Parser.SyntaxNode {
  if (node.type !== "export_statement") {
    return node;
  }

  return (
    node.namedChildren.find(
      (child) =>
        child.type.endsWith("_declaration") ||
        child.type === "lexical_declaration" ||
        child.type === "variable_declaration" ||
        child.type === "function_expression" ||
        child.type === "generator_function" ||
        child.type === "arrow_function" ||
        child.type === "class"
    ) ?? node
  );
}

function classifyVariable(declarator: Parser.SyntaxNode): CodeSymbol["kind"] {
  const value = declarator.childForFieldName("value");

  if (
    value?.type === "arrow_function" ||
    value?.type === "function_expression" ||
    value?.type === "generator_function"
  ) {
    return "function";
  }

  return "variable";
}

function extractClassMethods(
  classNode: Parser.SyntaxNode,
  className: string,
  addSymbol: (name: string, kind: CodeSymbol["kind"], node: Parser.SyntaxNode) => void
): void {
  const body =
    classNode.childForFieldName("body") ??
    classNode.namedChildren.find((c) => c.type === "class_body");
  if (!body) {
    return;
  }

  for (const member of body.namedChildren) {
    if (member.type !== "method_definition") {
      continue;
    }

    const methodNameNode =
      member.childForFieldName("name") ??
      member.namedChildren.find(
        (c) => c.type === "property_identifier" || c.type === "identifier"
      );

    if (!methodNameNode) {
      continue;
    }

    addSymbol(`${className}.${methodNameNode.text}`, "function", member);
  }
}

function extractSymbols(root: Parser.SyntaxNode): CodeSymbol[] {
  const symbols: CodeSymbol[] = [];

  // Only inspect declarations directly inside the program,
  // unwrapping export statements when necessary.
  for (const topLevelNode of root.namedChildren) {
    if (topLevelNode.type === "import_statement") {
      continue;
    }

    const isDefaultExport = isDefaultExportStatement(topLevelNode);
    const declaration = getDeclarationNode(topLevelNode);

    if (declaration === topLevelNode && topLevelNode.type === "export_statement") {
      continue;
    }

    const addSymbol = (
      name: string,
      kind: CodeSymbol["kind"],
      node: Parser.SyntaxNode
    ) => {
      symbols.push({
        name,
        kind,
        startLine: node.startPosition.row + 1,
        endLine: node.endPosition.row + 1,
      });
    };

    if (
      declaration.type === "function_declaration" ||
      declaration.type === "generator_function_declaration" ||
      declaration.type === "function_expression" ||
      declaration.type === "generator_function" ||
      declaration.type === "arrow_function" ||
      declaration.type === "class_declaration" ||
      declaration.type === "class" ||
      declaration.type === "interface_declaration" ||
      declaration.type === "type_alias_declaration" ||
      declaration.type === "enum_declaration"
    ) {
      const nameNode =
        declaration.childForFieldName("name") ??
        declaration.namedChildren.find(
          (c) => c.type === "identifier" || c.type === "type_identifier"
        );

      const symbolName = nameNode?.text ?? (isDefaultExport ? "default" : null);
      if (!symbolName) {
        continue;
      }

      const isClass =
        declaration.type === "class_declaration" || declaration.type === "class";
      const kind: CodeSymbol["kind"] = isClass
        ? "class"
        : declaration.type === "interface_declaration"
          ? "interface"
          : declaration.type === "type_alias_declaration" ||
              declaration.type === "enum_declaration"
            ? "type"
            : "function";

      addSymbol(symbolName, kind, declaration);

      if (isClass) {
        extractClassMethods(declaration, symbolName, addSymbol);
      }
      continue;
    }

    if (
      declaration.type === "lexical_declaration" ||
      declaration.type === "variable_declaration"
    ) {
      for (const declarator of declaration.namedChildren) {
        if (declarator.type !== "variable_declarator") {
          continue;
        }

        const nameNode = declarator.childForFieldName("name");
        if (!nameNode) continue;

        const kind = classifyVariable(declarator);
        const names = collectBindingNames(nameNode);

        for (const name of names) {
          addSymbol(name, kind, declarator);
        }
      }
    }
  }

  return symbols;
}

function isTypeOnlyStatement(node: Parser.SyntaxNode): boolean {
  if (node.children.some((child) => !child.isNamed && child.type === "type")) {
    return true;
  }
  return /^(import|export)\s+type\b/.test(node.text.trimStart());
}

function extractImports(root: Parser.SyntaxNode): CodeImport[] {
  const imports: CodeImport[] = [];

  function visit(node: Parser.SyntaxNode): void {
    if (node.type === "import_statement" || node.type === "export_statement") {
      const sourceNode = node.namedChildren.find(
        (child) => child.type === "string" || child.type === "string_fragment"
      );

      if (sourceNode) {
        const entry: CodeImport = {
          source: sourceNode.text.replace(/^['"]|['"]$/g, ""),
          startLine: node.startPosition.row + 1,
        };
        if (node.type === "export_statement") {
          entry.isReExport = true;
        }
        if (isTypeOnlyStatement(node)) {
          entry.isTypeOnly = true;
        }
        imports.push(entry);
      }
    } else if (node.type === "call_expression") {
      const fn = node.childForFieldName("function") ?? node.namedChildren[0];
      const args = node.childForFieldName("arguments");
      if (fn && args) {
        const isDynamicImport = fn.type === "import";
        const isRequire = fn.type === "identifier" && fn.text === "require";
        if (isDynamicImport || isRequire) {
          const firstArg = args.namedChildren[0];
          if (
            firstArg &&
            (firstArg.type === "string" || firstArg.type === "string_fragment")
          ) {
            imports.push({
              source: firstArg.text.replace(/^['"]|['"]$/g, ""),
              startLine: node.startPosition.row + 1,
              isDynamic: true,
            });
          }
        }
      }
    }

    for (const child of node.namedChildren) {
      visit(child);
    }
  }

  visit(root);
  return imports;
}

function createTreeSitterJsTsAdapter(
  id: string,
  extensions: readonly string[],
  language: Parameters<Parser["setLanguage"]>[0]
): LanguageParserAdapter {
  const parser = new Parser();
  parser.setLanguage(language);

  return {
    id,
    extensions,
    parse(source: string): ParsedCode {
      const tree = parser.parse(source);
      const root = tree.rootNode;
      const symbols = extractSymbols(root);
      const imports = extractImports(root);

      if (root.hasError) {
        return {
          symbols,
          imports,
          parseError: "Syntax error detected during AST parsing",
        };
      }

      return { symbols, imports };
    },
  };
}

export const parserRegistry = new ParserRegistry();

parserRegistry.register(
  createTreeSitterJsTsAdapter(
    "javascript",
    [".js", ".jsx", ".mjs", ".cjs"],
    JavaScript
  ),
  { isDefault: true }
);
parserRegistry.register(
  createTreeSitterJsTsAdapter("typescript", [".ts", ".mts", ".cts"], TypeScript.typescript)
);
parserRegistry.register(
  createTreeSitterJsTsAdapter("tsx", [".tsx"], TypeScript.tsx)
);

export function parseCode(source: string, extension: string): ParsedCode {
  return parserRegistry.parse(source, extension);
}
