import { createRequire } from "node:module";
import type Parser from "tree-sitter";
import ts from "typescript";
import type { CodeSymbol, CodeImport, SymbolReference } from "@repograph/shared-types";
import {
  createPythonParserAdapter,
  createGoParserAdapter,
} from "./parsers/pythonGoAdapters.js";

const require = createRequire(import.meta.url);

export type { CodeSymbol, CodeImport, SymbolReference };

export type ParsedCode = {
  symbols: CodeSymbol[];
  imports: CodeImport[];
  references?: SymbolReference[];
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
  isExported: boolean,
  addSymbol: (
    name: string,
    kind: CodeSymbol["kind"],
    node: Parser.SyntaxNode,
    isExported: boolean
  ) => void
): void {
  const body =
    classNode.childForFieldName("body") ??
    classNode.namedChildren.find((c) => c.type === "class_body");
  if (!body) {
    return;
  }

  for (const member of body.namedChildren) {
    if (
      member.type !== "method_definition" &&
      member.type !== "abstract_method_signature"
    ) {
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

    addSymbol(`${className}.${methodNameNode.text}`, "function", member, isExported);
  }
}

function extractSymbols(root: Parser.SyntaxNode): CodeSymbol[] {
  const symbols: CodeSymbol[] = [];
  const exportedNames = new Set<string>();

  // Only inspect declarations directly inside the program,
  // unwrapping export statements when necessary.
  for (const topLevelNode of root.namedChildren) {
    if (topLevelNode.type === "import_statement") {
      continue;
    }

    const isExported = topLevelNode.type === "export_statement";
    const isDefaultExport = isDefaultExportStatement(topLevelNode);
    const declaration = getDeclarationNode(topLevelNode);

    if (declaration === topLevelNode && topLevelNode.type === "export_statement") {
      const hasSource = topLevelNode.namedChildren.some(
        (child) => child.type === "string" || child.type === "string_fragment"
      );
      if (!hasSource) {
        const exportClause = topLevelNode.namedChildren.find(
          (child) => child.type === "export_clause"
        );
        if (exportClause) {
          for (const spec of exportClause.namedChildren) {
            const nameNode = spec.childForFieldName("name") ?? spec.namedChildren[0];
            if (nameNode) {
              exportedNames.add(nameNode.text);
            }
          }
        } else if (isDefaultExport) {
          const ident = topLevelNode.namedChildren.find((c) => c.type === "identifier");
          if (ident) {
            exportedNames.add(ident.text);
          }
        }
      }
      continue;
    }

    const addSymbol = (
      name: string,
      kind: CodeSymbol["kind"],
      node: Parser.SyntaxNode,
      exported: boolean
    ) => {
      symbols.push({
        name,
        kind,
        startLine: node.startPosition.row + 1,
        endLine: node.endPosition.row + 1,
        isExported: exported,
      });
    };

    if (
      declaration.type === "function_declaration" ||
      declaration.type === "generator_function_declaration" ||
      declaration.type === "function_expression" ||
      declaration.type === "generator_function" ||
      declaration.type === "arrow_function" ||
      declaration.type === "class_declaration" ||
      declaration.type === "abstract_class_declaration" ||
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
        declaration.type === "class_declaration" ||
        declaration.type === "abstract_class_declaration" ||
        declaration.type === "class";
      const kind: CodeSymbol["kind"] = isClass
        ? "class"
        : declaration.type === "interface_declaration"
          ? "interface"
          : declaration.type === "type_alias_declaration" ||
              declaration.type === "enum_declaration"
            ? "type"
            : "function";

      addSymbol(symbolName, kind, declaration, isExported);

      if (isClass) {
        extractClassMethods(declaration, symbolName, isExported, addSymbol);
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
          addSymbol(name, kind, declarator, isExported);
        }
      }
    }
  }

  if (exportedNames.size > 0) {
    for (const sym of symbols) {
      const rootName = sym.name.split(".")[0];
      if (exportedNames.has(sym.name) || exportedNames.has(rootName)) {
        sym.isExported = true;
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

function findEnclosingSymbolName(
  line: number,
  symbols: CodeSymbol[]
): string | null {
  let best: CodeSymbol | null = null;
  for (const sym of symbols) {
    if (line >= sym.startLine && line <= sym.endLine) {
      if (
        !best ||
        sym.endLine - sym.startLine <= best.endLine - best.startLine
      ) {
        best = sym;
      }
    }
  }
  return best?.name ?? null;
}

function extractTreeSitterImportedNames(node: Parser.SyntaxNode): {
  importedNames: string[];
  importAliases: Record<string, string>;
} {
  const names: string[] = [];
  const aliases: Record<string, string> = {};

  if (node.type === "export_statement") {
    const exportClause = node.namedChildren.find((c) => c.type === "export_clause");
    if (!exportClause) {
      return { importedNames: names, importAliases: aliases };
    }
    for (const spec of exportClause.namedChildren) {
      if (spec.type === "export_specifier") {
        const orig = spec.childForFieldName("name") ?? spec.namedChildren[0];
        const alias = spec.childForFieldName("alias");
        if (orig) names.push(orig.text);
        if (alias) {
          names.push(alias.text);
          if (orig) aliases[alias.text] = orig.text;
        }
      }
    }
    return { importedNames: names, importAliases: aliases };
  }

  const clause = node.namedChildren.find((c) => c.type === "import_clause");
  if (!clause) return { importedNames: names, importAliases: aliases };

  for (const child of clause.namedChildren) {
    if (child.type === "identifier") {
      names.push(child.text, "default");
      aliases[child.text] = "default";
    } else if (child.type === "named_imports") {
      for (const spec of child.namedChildren) {
        if (spec.type === "import_specifier") {
          const orig = spec.childForFieldName("name") ?? spec.namedChildren[0];
          const alias = spec.childForFieldName("alias");
          if (orig) names.push(orig.text);
          if (alias) {
            names.push(alias.text);
            if (orig) aliases[alias.text] = orig.text;
          }
        }
      }
    } else if (child.type === "namespace_import") {
      const nsIdent = child.namedChildren.find((c) => c.type === "identifier");
      if (nsIdent) {
        names.push(nsIdent.text);
      }
    }
  }
  return { importedNames: names, importAliases: aliases };
}

function collectTreeSitterVarTypes(root: Parser.SyntaxNode): {
  varTypes: Map<string, string>;
  localObjectVars: Set<string>;
} {
  const varTypes = new Map<string, string>();
  const localObjectVars = new Set<string>();
  function walk(node: Parser.SyntaxNode): void {
    if (node.type === "variable_declarator") {
      const nameNode = node.childForFieldName("name");
      const typeNode = node.childForFieldName("type");
      const valueNode = node.childForFieldName("value");
      if (nameNode?.type === "identifier") {
        const typeIdent = typeNode?.namedChildren.find((c) => c.type === "type_identifier" || c.type === "identifier");
        if (typeIdent) {
          varTypes.set(nameNode.text, typeIdent.text);
        } else if (valueNode?.type === "new_expression") {
          const ctor = valueNode.childForFieldName("constructor") ?? valueNode.namedChildren[0];
          if (ctor?.type === "identifier") {
            varTypes.set(nameNode.text, ctor.text);
          }
        } else if (valueNode?.type === "object") {
          localObjectVars.add(nameNode.text);
        }
      }
    } else if (node.type === "required_parameter" || node.type === "optional_parameter") {
      const pattern = node.childForFieldName("pattern");
      const typeNode = node.childForFieldName("type");
      if (pattern?.type === "identifier" && typeNode) {
        const typeIdent = typeNode.namedChildren.find((c) => c.type === "type_identifier" || c.type === "identifier");
        if (typeIdent) {
          varTypes.set(pattern.text, typeIdent.text);
        }
      }
    }
    for (const child of node.namedChildren) {
      walk(child);
    }
  }
  walk(root);
  return { varTypes, localObjectVars };
}

function extractReferences(
  root: Parser.SyntaxNode,
  symbols: CodeSymbol[]
): SymbolReference[] {
  const refs: SymbolReference[] = [];
  const seen = new Set<string>();
  const { varTypes, localObjectVars } = collectTreeSitterVarTypes(root);

  const addRef = (
    sourceSymbol: string,
    targetName: string,
    relationType: SymbolReference["relationType"],
    line: number,
    receiverName?: string,
    receiverType?: string
  ) => {
    if (!targetName || targetName === sourceSymbol) return;
    const key = `${sourceSymbol}|${targetName}|${relationType}|${line}|${receiverType ?? ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    refs.push({
      sourceSymbol,
      targetName,
      relationType,
      line,
      ...(receiverName ? { receiverName } : {}),
      ...(receiverType ? { receiverType } : {}),
    });
  };

  function visit(node: Parser.SyntaxNode): void {
    const line = node.startPosition.row + 1;

    if (node.type === "call_expression") {
      const fn = node.childForFieldName("function") ?? node.namedChildren[0];
      if (fn && fn.type !== "import") {
        let targetName: string | null = null;
        let receiverName: string | undefined;
        let receiverType: string | undefined;
        if (fn.type === "identifier") {
          targetName = fn.text;
        } else if (fn.type === "member_expression") {
          const obj = fn.childForFieldName("object");
          const prop = fn.childForFieldName("property");
          if (prop) targetName = prop.text;
          if (obj?.type === "identifier") {
            receiverName = obj.text;
            receiverType = varTypes.get(obj.text);
          }
        }
        if (targetName && targetName !== "require") {
          if (
            !(receiverName && !receiverType && localObjectVars.has(receiverName))
          ) {
            const sourceSymbol = findEnclosingSymbolName(line, symbols);
            if (sourceSymbol) {
              addRef(sourceSymbol, targetName, "CALLS", line, receiverName, receiverType);
            }
          }
        }
      }
    } else if (
      node.type === "class_declaration" ||
      node.type === "abstract_class_declaration" ||
      node.type === "class" ||
      node.type === "interface_declaration"
    ) {
      const nameNode =
        node.childForFieldName("name") ??
        node.namedChildren.find(
          (c) => c.type === "identifier" || c.type === "type_identifier"
        );
      if (nameNode) {
        const sourceSymbol = nameNode.text;
        for (const child of node.namedChildren) {
          if (
            child.type === "class_heritage" ||
            child.type === "extends_clause" ||
            child.type === "extends_type_clause" ||
            child.type === "implements_clause"
          ) {
            const clauses =
              child.type === "class_heritage" ? child.namedChildren : [child];
            for (const clause of clauses) {
              const relType: SymbolReference["relationType"] =
                clause.type === "implements_clause" ? "IMPLEMENTS" : "EXTENDS";
              for (const typeNode of clause.namedChildren) {
                const ident =
                  typeNode.type === "identifier" ||
                  typeNode.type === "type_identifier"
                    ? typeNode.text
                    : typeNode.namedChildren.find(
                        (c) =>
                          c.type === "identifier" ||
                          c.type === "type_identifier"
                      )?.text;
                if (ident) {
                  addRef(
                    sourceSymbol,
                    ident,
                    relType,
                    clause.startPosition.row + 1
                  );
                }
              }
            }
          }
        }
      }
    }

    for (const child of node.namedChildren) {
      visit(child);
    }
  }

  visit(root);
  return refs;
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
        if (node.type === "import_statement" || node.type === "export_statement") {
          const { importedNames, importAliases } = extractTreeSitterImportedNames(node);
          if (importedNames.length > 0) {
            entry.importedNames = importedNames;
          }
          if (Object.keys(importAliases).length > 0) {
            entry.importAliases = importAliases;
          }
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

function collectTsBindingNames(nameNode: ts.BindingName): string[] {
  if (ts.isIdentifier(nameNode)) {
    return [nameNode.text];
  }
  if (ts.isObjectBindingPattern(nameNode)) {
    return nameNode.elements.flatMap((el) => collectTsBindingNames(el.name));
  }
  if (ts.isArrayBindingPattern(nameNode)) {
    return nameNode.elements.flatMap((el) =>
      ts.isOmittedExpression(el) ? [] : collectTsBindingNames(el.name)
    );
  }
  return [];
}

function getTsLineRange(
  sourceFile: ts.SourceFile,
  node: ts.Node
): { startLine: number; endLine: number } {
  let startPos = node.getStart(sourceFile);
  if (ts.canHaveDecorators(node)) {
    const decorators = ts.getDecorators(node);
    if (decorators && decorators.length > 0) {
      const lastDecorator = decorators[decorators.length - 1];
      const afterDecorator = sourceFile.text.slice(lastDecorator.end);
      const triviaLen =
        afterDecorator.match(/^(?:\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*/)?.[0]
          .length ?? 0;
      const nextPos = lastDecorator.end + triviaLen;
      if (nextPos > startPos && nextPos <= node.end) {
        startPos = nextPos;
      }
    }
  }
  const startLine =
    sourceFile.getLineAndCharacterOfPosition(startPos).line + 1;
  const endLine =
    sourceFile.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
  return { startLine, endLine };
}

function getTsPropertyNameText(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) {
    return name.text;
  }
  return null;
}

function extractTsClassMethods(
  sourceFile: ts.SourceFile,
  classNode: ts.ClassLikeDeclaration,
  className: string,
  isExported: boolean,
  addSymbol: (name: string, kind: CodeSymbol["kind"], node: ts.Node, isExported: boolean) => void
): void {
  for (const member of classNode.members) {
    if (ts.isConstructorDeclaration(member)) {
      if (member.body) {
        addSymbol(`${className}.constructor`, "function", member, isExported);
      }
      continue;
    }
    if (
      !ts.isMethodDeclaration(member) &&
      !ts.isGetAccessorDeclaration(member) &&
      !ts.isSetAccessorDeclaration(member)
    ) {
      continue;
    }
    if (
      ts.isMethodDeclaration(member) &&
      !member.body &&
      !hasModifier(member, ts.SyntaxKind.AbstractKeyword)
    ) {
      continue;
    }
    if (
      (ts.isGetAccessorDeclaration(member) || ts.isSetAccessorDeclaration(member)) &&
      !member.body
    ) {
      continue;
    }
    const methodName = getTsPropertyNameText(member.name);
    if (!methodName) {
      continue;
    }
    addSymbol(`${className}.${methodName}`, "function", member, isExported);
  }
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  if (!ts.canHaveModifiers(node)) {
    return false;
  }
  const modifiers = ts.getModifiers(node);
  return Boolean(modifiers?.some((m) => m.kind === kind));
}

function hasDefaultModifier(node: ts.Node): boolean {
  return hasModifier(node, ts.SyntaxKind.DefaultKeyword);
}

function hasExportModifier(node: ts.Node): boolean {
  return hasModifier(node, ts.SyntaxKind.ExportKeyword);
}

function extractTsSymbols(sourceFile: ts.SourceFile): CodeSymbol[] {
  const symbols: CodeSymbol[] = [];
  const exportedNames = new Set<string>();

  const addSymbol = (
    name: string,
    kind: CodeSymbol["kind"],
    node: ts.Node,
    isExported: boolean
  ) => {
    const { startLine, endLine } = getTsLineRange(sourceFile, node);
    symbols.push({ name, kind, startLine, endLine, isExported });
  };

  for (const stmt of sourceFile.statements) {
    if (ts.isImportDeclaration(stmt) || ts.isImportEqualsDeclaration(stmt)) {
      continue;
    }

    if (ts.isExportDeclaration(stmt)) {
      if (!stmt.moduleSpecifier && stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
        for (const el of stmt.exportClause.elements) {
          exportedNames.add(el.propertyName?.text ?? el.name.text);
        }
      }
      continue;
    }

    const isDefault = hasDefaultModifier(stmt);
    const isExported = hasExportModifier(stmt);

    if (ts.isFunctionDeclaration(stmt)) {
      if (!stmt.body) {
        continue;
      }
      const name = stmt.name?.text ?? (isDefault ? "default" : null);
      if (name) {
        addSymbol(name, "function", stmt, isExported);
      }
      continue;
    }

    if (ts.isClassDeclaration(stmt)) {
      const name = stmt.name?.text ?? (isDefault ? "default" : null);
      if (name) {
        addSymbol(name, "class", stmt, isExported);
        extractTsClassMethods(sourceFile, stmt, name, isExported, addSymbol);
      }
      continue;
    }

    if (ts.isInterfaceDeclaration(stmt)) {
      addSymbol(stmt.name.text, "interface", stmt, isExported);
      continue;
    }

    if (ts.isTypeAliasDeclaration(stmt) || ts.isEnumDeclaration(stmt)) {
      addSymbol(stmt.name.text, "type", stmt, isExported);
      continue;
    }

    if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) {
      const expr = stmt.expression;
      if (ts.isFunctionExpression(expr) || ts.isArrowFunction(expr)) {
        const name = (ts.isFunctionExpression(expr) ? expr.name?.text : undefined) ?? "default";
        addSymbol(name, "function", expr, true);
      } else if (ts.isClassExpression(expr)) {
        const name = expr.name?.text ?? "default";
        addSymbol(name, "class", expr, true);
        extractTsClassMethods(sourceFile, expr, name, true, addSymbol);
      } else if (ts.isIdentifier(expr)) {
        exportedNames.add(expr.text);
      }
      continue;
    }

    if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        const kind: CodeSymbol["kind"] =
          decl.initializer &&
          (ts.isArrowFunction(decl.initializer) ||
            ts.isFunctionExpression(decl.initializer))
            ? "function"
            : "variable";

        for (const name of collectTsBindingNames(decl.name)) {
          addSymbol(name, kind, decl, isExported);
        }
      }
    }
  }

  if (exportedNames.size > 0) {
    for (const sym of symbols) {
      const rootName = sym.name.split(".")[0];
      if (exportedNames.has(sym.name) || exportedNames.has(rootName)) {
        sym.isExported = true;
      }
    }
  }

  return symbols;
}

function extractTsImports(sourceFile: ts.SourceFile): CodeImport[] {
  const imports: CodeImport[] = [];

  function visit(node: ts.Node): void {
    if (ts.isImportDeclaration(node)) {
      if (ts.isStringLiteral(node.moduleSpecifier)) {
        const entry: CodeImport = {
          source: node.moduleSpecifier.text,
          startLine: getTsLineRange(sourceFile, node).startLine,
        };
        if (node.importClause?.isTypeOnly) {
          entry.isTypeOnly = true;
        }
        if (node.importClause) {
          const importedNames: string[] = [];
          const importAliases: Record<string, string> = {};
          if (node.importClause.name) {
            importedNames.push(node.importClause.name.text, "default");
            importAliases[node.importClause.name.text] = "default";
          }
          if (
            node.importClause.namedBindings &&
            ts.isNamedImports(node.importClause.namedBindings)
          ) {
            for (const el of node.importClause.namedBindings.elements) {
              if (el.propertyName) {
                importedNames.push(el.propertyName.text, el.name.text);
                importAliases[el.name.text] = el.propertyName.text;
              } else {
                importedNames.push(el.name.text);
              }
            }
          } else if (
            node.importClause.namedBindings &&
            ts.isNamespaceImport(node.importClause.namedBindings)
          ) {
            importedNames.push(node.importClause.namedBindings.name.text);
          }
          if (importedNames.length > 0) {
            entry.importedNames = importedNames;
          }
          if (Object.keys(importAliases).length > 0) {
            entry.importAliases = importAliases;
          }
        }
        imports.push(entry);
      }
    } else if (ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        const entry: CodeImport = {
          source: node.moduleSpecifier.text,
          startLine: getTsLineRange(sourceFile, node).startLine,
          isReExport: true,
        };
        if (node.isTypeOnly) {
          entry.isTypeOnly = true;
        }
        if (node.exportClause && ts.isNamedExports(node.exportClause)) {
          const importedNames: string[] = [];
          const importAliases: Record<string, string> = {};
          for (const el of node.exportClause.elements) {
            if (el.propertyName) {
              importedNames.push(el.propertyName.text, el.name.text);
              importAliases[el.name.text] = el.propertyName.text;
            } else {
              importedNames.push(el.name.text);
            }
          }
          if (importedNames.length > 0) entry.importedNames = importedNames;
          if (Object.keys(importAliases).length > 0) entry.importAliases = importAliases;
        }
        imports.push(entry);
      }
    } else if (ts.isCallExpression(node)) {
      const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire =
        ts.isIdentifier(node.expression) && node.expression.text === "require";
      if (
        (isDynamicImport || isRequire) &&
        node.arguments.length > 0 &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        imports.push({
          source: node.arguments[0].text,
          startLine: getTsLineRange(sourceFile, node).startLine,
          isDynamic: true,
        });
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return imports;
}

function extractTsReferences(
  sourceFile: ts.SourceFile,
  symbols: CodeSymbol[]
): SymbolReference[] {
  const refs: SymbolReference[] = [];
  const seen = new Set<string>();

  const varTypes = new Map<string, string>();
  const localObjectVars = new Set<string>();
  function collectTsVarTypes(n: ts.Node): void {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)) {
      if (n.type && ts.isTypeReferenceNode(n.type) && ts.isIdentifier(n.type.typeName)) {
        varTypes.set(n.name.text, n.type.typeName.text);
      } else if (n.initializer && ts.isNewExpression(n.initializer) && ts.isIdentifier(n.initializer.expression)) {
        varTypes.set(n.name.text, n.initializer.expression.text);
      } else if (n.initializer && ts.isObjectLiteralExpression(n.initializer)) {
        localObjectVars.add(n.name.text);
      }
    } else if (ts.isParameter(n) && ts.isIdentifier(n.name) && n.type && ts.isTypeReferenceNode(n.type) && ts.isIdentifier(n.type.typeName)) {
      varTypes.set(n.name.text, n.type.typeName.text);
    }
    ts.forEachChild(n, collectTsVarTypes);
  }
  collectTsVarTypes(sourceFile);

  const addRef = (
    sourceSymbol: string,
    targetName: string,
    relationType: SymbolReference["relationType"],
    line: number,
    receiverName?: string,
    receiverType?: string
  ) => {
    if (!targetName || targetName === sourceSymbol) return;
    const key = `${sourceSymbol}|${targetName}|${relationType}|${line}|${receiverType ?? ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    refs.push({
      sourceSymbol,
      targetName,
      relationType,
      line,
      ...(receiverName ? { receiverName } : {}),
      ...(receiverType ? { receiverType } : {}),
    });
  };

  function visit(node: ts.Node): void {
    if (ts.isCallExpression(node)) {
      const line = getTsLineRange(sourceFile, node).startLine;
      let targetName: string | null = null;
      let receiverName: string | undefined;
      let receiverType: string | undefined;
      if (ts.isIdentifier(node.expression)) {
        targetName = node.expression.text;
      } else if (ts.isPropertyAccessExpression(node.expression)) {
        targetName = node.expression.name.text;
        if (ts.isIdentifier(node.expression.expression)) {
          receiverName = node.expression.expression.text;
          receiverType = varTypes.get(receiverName);
        }
      }
      if (targetName && targetName !== "require") {
        if (
          !(receiverName && !receiverType && localObjectVars.has(receiverName))
        ) {
          const sourceSymbol = findEnclosingSymbolName(line, symbols);
          if (sourceSymbol) {
            addRef(sourceSymbol, targetName, "CALLS", line, receiverName, receiverType);
          }
        }
      }
    } else if (ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node)) {
      const sourceSymbol = node.name?.text;
      if (sourceSymbol && node.heritageClauses) {
        for (const clause of node.heritageClauses) {
          const relType: SymbolReference["relationType"] =
            clause.token === ts.SyntaxKind.ImplementsKeyword
              ? "IMPLEMENTS"
              : "EXTENDS";
          for (const typeNode of clause.types) {
            if (ts.isIdentifier(typeNode.expression)) {
              addRef(
                sourceSymbol,
                typeNode.expression.text,
                relType,
                getTsLineRange(sourceFile, clause).startLine
              );
            }
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return refs;
}

export function createTypeScriptCompilerAdapter(
  id = "typescript-compiler",
  extensions: readonly string[] = [".js", ".jsx", ".mjs", ".cjs", ".ts", ".mts", ".cts", ".tsx"],
  scriptKind: ts.ScriptKind = ts.ScriptKind.TSX
): LanguageParserAdapter {
  const virtualFileName =
    scriptKind === ts.ScriptKind.TSX
      ? "file.tsx"
      : scriptKind === ts.ScriptKind.JSX
        ? "file.jsx"
        : scriptKind === ts.ScriptKind.JS
          ? "file.js"
          : "file.ts";

  return {
    id,
    extensions,
    parse(source: string): ParsedCode {
      const sourceFile = ts.createSourceFile(
        virtualFileName,
        source,
        ts.ScriptTarget.Latest,
        true,
        scriptKind
      );
      const symbols = extractTsSymbols(sourceFile);
      const imports = extractTsImports(sourceFile);
      const references = extractTsReferences(sourceFile, symbols);

      const parseDiagnostics = (
        sourceFile as ts.SourceFile & { parseDiagnostics?: ts.DiagnosticWithLocation[] }
      ).parseDiagnostics;
      if (parseDiagnostics && parseDiagnostics.length > 0) {
        return {
          symbols,
          imports,
          references,
          parseError: "Syntax error detected during AST parsing",
        };
      }

      return { symbols, imports, references };
    },
  };
}

function createTreeSitterJsTsAdapter(
  ParserCtor: typeof Parser,
  id: string,
  extensions: readonly string[],
  language: Parameters<Parser["setLanguage"]>[0]
): LanguageParserAdapter {
  const parser = new ParserCtor();
  parser.setLanguage(language);

  return {
    id,
    extensions,
    parse(source: string): ParsedCode {
      const tree = parser.parse(source);
      const root = tree.rootNode;
      const symbols = extractSymbols(root);
      const imports = extractImports(root);
      const references = extractReferences(root, symbols);

      if (root.hasError) {
        return {
          symbols,
          imports,
          references,
          parseError: "Syntax error detected during AST parsing",
        };
      }

      return { symbols, imports, references };
    },
  };
}

export const parserRegistry = new ParserRegistry();

let registeredTreeSitter = false;
if (!process.env.VERCEL) {
  try {
    const ParserCtor = require("tree-sitter") as typeof Parser;
    const JavaScript = require("tree-sitter-javascript") as Parameters<
      Parser["setLanguage"]
    >[0];
    const TypeScript = require("@sengac/tree-sitter-typescript") as {
      typescript: Parameters<Parser["setLanguage"]>[0];
      tsx: Parameters<Parser["setLanguage"]>[0];
    };

    parserRegistry.register(
      createTreeSitterJsTsAdapter(
        ParserCtor,
        "javascript",
        [".js", ".jsx", ".mjs", ".cjs"],
        JavaScript
      ),
      { isDefault: true }
    );
    parserRegistry.register(
      createTreeSitterJsTsAdapter(
        ParserCtor,
        "typescript",
        [".ts", ".mts", ".cts"],
        TypeScript.typescript
      )
    );
    parserRegistry.register(
      createTreeSitterJsTsAdapter(ParserCtor, "tsx", [".tsx"], TypeScript.tsx)
    );
    registeredTreeSitter = true;
  } catch {
    registeredTreeSitter = false;
  }
}

if (!registeredTreeSitter) {
  parserRegistry.register(
    createTypeScriptCompilerAdapter(
      "javascript",
      [".js", ".jsx", ".mjs", ".cjs"],
      ts.ScriptKind.JSX
    ),
    { isDefault: true }
  );
  parserRegistry.register(
    createTypeScriptCompilerAdapter(
      "typescript",
      [".ts", ".mts", ".cts"],
      ts.ScriptKind.TS
    )
  );
  parserRegistry.register(
    createTypeScriptCompilerAdapter("tsx", [".tsx"], ts.ScriptKind.TSX)
  );
}

parserRegistry.register(createPythonParserAdapter());
parserRegistry.register(createGoParserAdapter());

export function parseCode(source: string, extension: string): ParsedCode {
  return parserRegistry.parse(source, extension);
}
