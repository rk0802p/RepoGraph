import type { CodeImport, CodeSymbol, SymbolReference } from '@repograph/shared-types';
import type { LanguageParserAdapter, ParsedCode } from '../codeParser.js';

function stripCommentsAndStringsForCalls(line: string): string {
  return line
    .replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""')
    .replace(/#.*$/, '')
    .replace(/\/\/.*$/, '');
}

const CALL_IDENT_REGEX = /\b([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;
const PY_KEYWORDS = new Set([
  'if', 'elif', 'while', 'for', 'return', 'print', 'len', 'range', 'str', 'int',
  'float', 'bool', 'list', 'dict', 'set', 'tuple', 'super', 'isinstance', 'type',
  'def', 'class', 'with', 'assert', 'raise', 'except', 'lambda',
]);
const GO_KEYWORDS = new Set([
  'if', 'for', 'switch', 'select', 'return', 'func', 'make', 'new', 'len', 'cap',
  'append', 'copy', 'delete', 'close', 'panic', 'recover', 'print', 'println', 'defer', 'go',
]);

export function createPythonParserAdapter(): LanguageParserAdapter {
  return {
    id: 'python',
    extensions: ['.py'],
    parse(source: string): ParsedCode {
      const lines = source.split(/\r?\n/);
      const symbols: CodeSymbol[] = [];
      const imports: CodeImport[] = [];
      const references: SymbolReference[] = [];

      let currentClass: { name: string; indent: number } | null = null;
      let currentFn: { name: string; indent: number } | null = null;

      for (let i = 0; i < lines.length; i += 1) {
        const lineNum = i + 1;
        const raw = lines[i];
        const trimmed = raw.trim();
        if (!trimmed || trimmed.startsWith('#')) {
          continue;
        }

        const indent = raw.length - raw.trimStart().length;

        if (currentClass && indent <= currentClass.indent && !trimmed.startsWith('@')) {
          currentClass = null;
        }
        if (currentFn && indent <= currentFn.indent && !trimmed.startsWith('@')) {
          currentFn = null;
        }

        // Imports: `import a, b as c`
        const importMatch = trimmed.match(/^import\s+(.+)$/);
        if (importMatch) {
          const parts = importMatch[1].split(',').map((p) => p.trim()).filter(Boolean);
          for (const part of parts) {
            const [modName, alias] = part.split(/\s+as\s+/);
            const cleanMod = modName.trim();
            if (cleanMod) {
              imports.push({
                source: cleanMod,
                startLine: lineNum,
                importedNames: [alias ? alias.trim() : cleanMod.split('.').pop()!],
              });
            }
          }
          continue;
        }

        // Imports: `from pkg.sub import a, b as c` (including parenthesized multi-line)
        const fromMatch = trimmed.match(/^from\s+(\S+)\s+import\s+(.+)$/);
        if (fromMatch) {
          const modSource = fromMatch[1].trim();
          let importClause = fromMatch[2].replace(/#.*$/, '');
          if (importClause.includes('(') && !importClause.includes(')')) {
            for (let j = i + 1; j < Math.min(lines.length, i + 30); j += 1) {
              importClause += ' ' + lines[j].replace(/#.*$/, '').trim();
              if (lines[j].includes(')')) {
                i = j;
                break;
              }
            }
          }
          const importedNames = importClause
            .replace(/[()]/g, '')
            .split(',')
            .map((s) => s.trim().split(/\s+as\s+/)[0].trim())
            .filter((s) => s && s !== '*');
          imports.push({
            source: modSource,
            startLine: lineNum,
            ...(importedNames.length > 0 ? { importedNames } : {}),
          });
          continue;
        }

        // Class declaration: `class MyClass(Base1, Base2):`
        const classMatch = trimmed.match(/^class\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s*\(([^)]*)\))?\s*:/);
        if (classMatch) {
          const className = classMatch[1];
          const basesRaw = classMatch[2] ?? '';
          symbols.push({
            name: className,
            kind: 'class',
            startLine: lineNum,
            endLine: lineNum,
            isExported: !className.startsWith('_'),
          });
          currentClass = { name: className, indent };

          for (const base of basesRaw.split(',').map((b) => b.trim()).filter(Boolean)) {
            const baseIdent = base.split('.').pop()?.trim();
            if (baseIdent && baseIdent !== 'object') {
              references.push({
                sourceSymbol: className,
                targetName: baseIdent,
                relationType: 'EXTENDS',
                line: lineNum,
              });
            }
          }
          continue;
        }

        // Function / method declaration (supports single-line & multi-line signatures)
        const defMatch = trimmed.match(/^(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
        if (defMatch) {
          const fnName = defMatch[1];
          let endLine = lineNum;
          if (!trimmed.endsWith(':')) {
            for (let j = i + 1; j < Math.min(lines.length, i + 15); j += 1) {
              endLine = j + 1;
              if (lines[j].trim().endsWith(':')) break;
            }
          }
          const fullName =
            currentClass && indent > currentClass.indent
              ? `${currentClass.name}.${fnName}`
              : fnName;
          const isExported = currentClass
            ? !currentClass.name.startsWith('_') && !fnName.startsWith('_')
            : !fnName.startsWith('_');

          symbols.push({
            name: fullName,
            kind: 'function',
            startLine: lineNum,
            endLine,
            isExported,
          });
          currentFn = { name: fullName, indent };
          continue;
        }

        // Call references inside current function
        if (currentFn) {
          const sanitized = stripCommentsAndStringsForCalls(trimmed);
          let match: RegExpExecArray | null;
          CALL_IDENT_REGEX.lastIndex = 0;
          while ((match = CALL_IDENT_REGEX.exec(sanitized)) !== null) {
            const targetName = match[1];
            if (!PY_KEYWORDS.has(targetName) && targetName !== currentFn.name) {
              references.push({
                sourceSymbol: currentFn.name,
                targetName,
                relationType: 'CALLS',
                line: lineNum,
              });
            }
          }
        }
      }

      return { symbols, imports, references };
    },
  };
}

export function createGoParserAdapter(): LanguageParserAdapter {
  return {
    id: 'go',
    extensions: ['.go'],
    parse(source: string): ParsedCode {
      const lines = source.split(/\r?\n/);
      const symbols: CodeSymbol[] = [];
      const imports: CodeImport[] = [];
      const references: SymbolReference[] = [];

      let inImportBlock = false;
      let braceDepth = 0;
      let currentFn: string | null = null;

      for (let i = 0; i < lines.length; i += 1) {
        const lineNum = i + 1;
        const raw = lines[i];
        const trimmed = raw.trim();
        if (!trimmed || trimmed.startsWith('//')) {
          continue;
        }

        if (inImportBlock) {
          if (trimmed.startsWith(')')) {
            inImportBlock = false;
            continue;
          }
          const pkgMatch = trimmed.match(/^(?:[A-Za-z_.][A-Za-z0-9_]*\s+)?["`]([^"`]+)["`]/);
          if (pkgMatch) {
            imports.push({ source: pkgMatch[1], startLine: lineNum });
          }
          continue;
        }

        if (/^import\s*\(\s*(?:\/\/.*)?$/.test(trimmed)) {
          inImportBlock = true;
          continue;
        }

        const singleImport = trimmed.match(/^import\s+(?:[A-Za-z_.][A-Za-z0-9_]*\s+)?["`]([^"`]+)["`]/);
        if (singleImport) {
          imports.push({ source: singleImport[1], startLine: lineNum });
          continue;
        }

        // Type struct / interface / alias
        const typeMatch = trimmed.match(/^type\s+([A-Za-z_][A-Za-z0-9_]*)\s+(struct|interface|\S+)/);
        if (typeMatch && braceDepth === 0) {
          const name = typeMatch[1];
          const kindToken = typeMatch[2];
          const kind: CodeSymbol['kind'] =
            kindToken === 'struct'
              ? 'class'
              : kindToken === 'interface'
                ? 'interface'
                : 'type';
          symbols.push({
            name,
            kind,
            startLine: lineNum,
            endLine: lineNum,
            isExported: /^[A-Z]/.test(name),
          });
        }

        // Function or method declaration
        const funcMatch = trimmed.match(
          /^func\s+(?:\(\s*[A-Za-z_][A-Za-z0-9_]*\s+\*?([A-Za-z_][A-Za-z0-9_]*)\s*\)\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*\(/
        );
        if (funcMatch && braceDepth === 0) {
          const receiver = funcMatch[1];
          const fnName = funcMatch[2];
          const fullName = receiver ? `${receiver}.${fnName}` : fnName;
          symbols.push({
            name: fullName,
            kind: 'function',
            startLine: lineNum,
            endLine: lineNum,
            isExported: /^[A-Z]/.test(fnName),
          });
          currentFn = fullName;
        } else if (currentFn && braceDepth > 0) {
          const sanitized = stripCommentsAndStringsForCalls(trimmed);
          let match: RegExpExecArray | null;
          CALL_IDENT_REGEX.lastIndex = 0;
          while ((match = CALL_IDENT_REGEX.exec(sanitized)) !== null) {
            const targetName = match[1];
            if (!GO_KEYWORDS.has(targetName) && targetName !== currentFn) {
              references.push({
                sourceSymbol: currentFn,
                targetName,
                relationType: 'CALLS',
                line: lineNum,
              });
            }
          }
        }

        const sanitizedForBraces = stripCommentsAndStringsForCalls(trimmed);
        for (const ch of sanitizedForBraces) {
          if (ch === '{') braceDepth += 1;
          else if (ch === '}') {
            braceDepth = Math.max(0, braceDepth - 1);
            if (braceDepth === 0) {
              currentFn = null;
            }
          }
        }
      }

      return { symbols, imports, references };
    },
  };
}
