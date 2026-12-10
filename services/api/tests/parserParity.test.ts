import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

import {
  parseCode,
  createTypeScriptCompilerAdapter,
} from "../src/services/codeParser.js";
import { resolveImports } from "../src/services/importResolver.js";
import { buildDependencyGraph } from "../src/services/dependencyGraph.js";
import type { AnalyzedFile } from "@repograph/shared-types";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.join(__dirname, "fixtures", "parser-parity");

function isTreeSitterAvailable(): boolean {
  if (process.env.VERCEL) {
    return false;
  }
  try {
    const req = createRequire(import.meta.url);
    req("tree-sitter");
    req("tree-sitter-javascript");
    req("@sengac/tree-sitter-typescript");
    return true;
  } catch {
    return false;
  }
}

describe("COR-05 parser parity (tree-sitter vs TS Compiler API fallback)", () => {
  const hasTreeSitter = isTreeSitterAvailable();
  const tsAdapter = createTypeScriptCompilerAdapter(
    "typescript",
    [".ts", ".mts", ".cts"],
    ts.ScriptKind.TS
  );

  const fixtureFiles = fs
    .readdirSync(FIXTURES_DIR)
    .filter((f) => f.endsWith(".ts"))
    .sort();

  for (const file of fixtureFiles) {
    it(`produces identical symbols, imports, and references for ${file}`, (t) => {
      if (!hasTreeSitter) {
        t.skip(
          "tree-sitter native parser is unavailable in this environment (skipping parity comparison)"
        );
        return;
      }

      const source = fs.readFileSync(path.join(FIXTURES_DIR, file), "utf8");
      const treeSitterResult = parseCode(source, ".ts");
      const tsCompilerResult = tsAdapter.parse(source);

      assert.equal(
        tsCompilerResult.parseError,
        treeSitterResult.parseError,
        `parseError mismatch for ${file}`
      );
      assert.deepEqual(
        tsCompilerResult.symbols,
        treeSitterResult.symbols,
        `symbols mismatch for ${file}`
      );
      assert.deepEqual(
        tsCompilerResult.imports,
        treeSitterResult.imports,
        `imports mismatch for ${file}`
      );
      assert.deepEqual(
        tsCompilerResult.references,
        treeSitterResult.references,
        `references mismatch for ${file}`
      );
    });
  }

  it("extracts abstract classes, abstract methods, and heritage/call references", () => {
    const source = [
      "abstract class BaseTask {",
      "  abstract run(id: string): string;",
      "  execute(id: string): string {",
      "    return this.run(id);",
      "  }",
      "}",
      "",
      "export abstract class ExportedTask extends BaseTask {",
      "  abstract verify(): boolean;",
      "}",
    ].join("\n");

    const parsed = parseCode(source, ".ts");

    assert.ok(
      parsed.symbols.some(
        (s) => s.name === "BaseTask" && s.kind === "class" && s.isExported === false
      )
    );
    assert.ok(
      parsed.symbols.some(
        (s) =>
          s.name === "BaseTask.run" && s.kind === "function" && s.isExported === false
      )
    );
    assert.ok(
      parsed.symbols.some(
        (s) =>
          s.name === "BaseTask.execute" &&
          s.kind === "function" &&
          s.isExported === false
      )
    );
    assert.ok(
      parsed.symbols.some(
        (s) =>
          s.name === "ExportedTask" && s.kind === "class" && s.isExported === true
      )
    );
    assert.ok(
      parsed.symbols.some(
        (s) =>
          s.name === "ExportedTask.verify" &&
          s.kind === "function" &&
          s.isExported === true
      )
    );
    assert.ok(
      parsed.references?.some(
        (r) =>
          r.sourceSymbol === "ExportedTask" &&
          r.targetName === "BaseTask" &&
          r.relationType === "EXTENDS"
      )
    );
    assert.ok(
      parsed.references?.some(
        (r) =>
          r.sourceSymbol === "BaseTask.execute" &&
          r.targetName === "run" &&
          r.relationType === "CALLS"
      )
    );
  });

  it("produces identical dependency graph edges from tree-sitter and TS Compiler fallback", (t) => {
    if (!hasTreeSitter) {
      t.skip(
        "tree-sitter native parser is unavailable in this environment (skipping edge parity comparison)"
      );
      return;
    }

    const sources: Record<string, string> = {
      "ns.ts": "export function ping(): void {}",
      "mod.ts":
        "export default function defVal(a: number, b: number): number { return a + b; }\nexport function namedA(): number { return 1; }\nexport function namedB(x: unknown): number { return Number(x); }",
      "types.ts": "export interface MyType { id: string }\nexport type ReexportedType = MyType;",
      "reexport-source.ts": "export const foo = 1;\nexport const bar = 2;",
      "wildcard-source.ts": "export const extra = 3;",
    };

    for (const file of fixtureFiles) {
      sources[file] = fs.readFileSync(path.join(FIXTURES_DIR, file), "utf8");
    }

    const sourceFiles = Object.keys(sources).map((p) => ({
      path: p,
      language: "TypeScript",
      extension: ".ts",
    }));

    const buildGraphWith = (useFallback: boolean) => {
      const analyzedFiles: AnalyzedFile[] = sourceFiles.map((file) => {
        const parsed = useFallback
          ? tsAdapter.parse(sources[file.path])
          : parseCode(sources[file.path], ".ts");
        const resolvedImports = resolveImports(file, parsed.imports, sourceFiles);
        return {
          ...file,
          ...parsed,
          resolvedImports,
          dependencies: [
            ...new Set(
              resolvedImports
                .map((i) => i.resolvedPath)
                .filter((p): p is string => p !== null)
            ),
          ],
        };
      });
      return buildDependencyGraph(analyzedFiles);
    };

    const treeSitterGraph = buildGraphWith(false);
    const tsCompilerGraph = buildGraphWith(true);

    assert.equal(treeSitterGraph.edges.length, 5);
    assert.deepEqual(tsCompilerGraph.edges, treeSitterGraph.edges);
  });
});
