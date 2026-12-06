import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { scanRepository } from "../src/services/repositoryScanner.js";
import { parseCode } from "../src/services/codeParser.js";
import { resolveImports } from "../src/services/importResolver.js";
import { analyzeRepository } from "../src/services/repositoryAnalyzer.js";
import { fileParseCache } from "../src/services/fileParseCache.js";
import { analyzeGraphDiagnostics } from "../src/services/graphDiagnostics.js";
import { buildDependencyGraph } from "../src/services/dependencyGraph.js";
import { createAnalysisStore } from "../src/services/snapshotStore.js";
import { createApp } from "../src/app.js";

test("4.4: scanner respects .gitignore and .repographignore rules including negation", async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "repograph-ignore-"));
  try {
    await writeFile(
      path.join(tmpDir, ".gitignore"),
      "vendor/\n*.generated.ts\n!important.generated.ts\n",
      "utf8"
    );
    await writeFile(path.join(tmpDir, ".repographignore"), "scratch/\n", "utf8");

    await mkdir(path.join(tmpDir, "vendor"), { recursive: true });
    await mkdir(path.join(tmpDir, "scratch"), { recursive: true });
    await mkdir(path.join(tmpDir, "src"), { recursive: true });

    await writeFile(path.join(tmpDir, "vendor", "lib.ts"), "export const v = 1;\n", "utf8");
    await writeFile(path.join(tmpDir, "scratch", "tmp.ts"), "export const s = 1;\n", "utf8");
    await writeFile(path.join(tmpDir, "src", "api.generated.ts"), "export const g = 1;\n", "utf8");
    await writeFile(path.join(tmpDir, "src", "important.generated.ts"), "export const imp = 1;\n", "utf8");
    await writeFile(path.join(tmpDir, "src", "main.ts"), "export const m = 1;\n", "utf8");

    const files = await scanRepository(tmpDir);
    const paths = files.map((f) => f.path);

    assert.ok(!paths.includes("vendor/lib.ts"));
    assert.ok(!paths.includes("scratch/tmp.ts"));
    assert.ok(!paths.includes("src/api.generated.ts"));
    assert.ok(paths.includes("src/important.generated.ts"));
    assert.ok(paths.includes("src/main.ts"));
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test("4.1: incremental content-hash cache populates contentHash and reuses parsed AST for unchanged files", async () => {
  fileParseCache.clear();
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "repograph-inc-"));
  try {
    await writeFile(path.join(tmpDir, "a.ts"), "export function alpha() { return 1; }\n", "utf8");
    await writeFile(path.join(tmpDir, "b.ts"), "export function beta() { return 2; }\n", "utf8");

    const first = await analyzeRepository(tmpDir, "inc-repo");
    assert.equal(first.files.length, 2);
    assert.ok(first.files.every((f) => typeof f.contentHash === "string" && f.contentHash.length === 16));
    assert.equal(fileParseCache.size(), 2);

    // Modify only b.ts; a.ts keeps the same contentHash
    await writeFile(path.join(tmpDir, "b.ts"), "export function beta() { return 3; }\nexport function gamma() {}\n", "utf8");
    const second = await analyzeRepository(tmpDir, "inc-repo");

    const firstA = first.files.find((f) => f.path === "a.ts")!;
    const secondA = second.files.find((f) => f.path === "a.ts")!;
    assert.equal(firstA.contentHash, secondA.contentHash);
    assert.equal(fileParseCache.size(), 3); // a.ts + old b.ts + new b.ts
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test("4.2: extracts symbol CALLS, EXTENDS, IMPLEMENTS and resolves cross-file edges in /graph", async () => {
  const parsed = parseCode(
    `
    import { BaseService, helperFn } from "./base";
    export interface Runnable { run(): void; }
    export class MyService extends BaseService implements Runnable {
      run() {
        helperFn();
      }
    }
    `,
    ".ts"
  );

  const refs = parsed.references ?? [];
  assert.ok(refs.some((r) => r.sourceSymbol === "MyService" && r.targetName === "BaseService" && r.relationType === "EXTENDS"));
  assert.ok(refs.some((r) => r.sourceSymbol === "MyService" && r.targetName === "Runnable" && r.relationType === "IMPLEMENTS"));
  assert.ok(refs.some((r) => r.sourceSymbol === "MyService.run" && r.targetName === "helperFn" && r.relationType === "CALLS"));

  const app = createApp();
  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const res = await fetch(`${baseUrl}/api/repositories/repo-sample-01/graph?depth=3`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { edges: Array<{ relationType: string }> };
    assert.ok(body.edges.some((e) => e.relationType === "CALLS"));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("4.3: graphDiagnostics detects circular dependencies, orphan modules, and hub metrics", async () => {
  const graph = buildDependencyGraph([
    {
      path: "src/index.ts",
      language: "TypeScript",
      extension: ".ts",
      symbols: [],
      imports: [],
      resolvedImports: [{ source: "./a", startLine: 1, resolvedPath: "src/a.ts" }],
      dependencies: ["src/a.ts"],
    },
    {
      path: "src/a.ts",
      language: "TypeScript",
      extension: ".ts",
      symbols: [],
      imports: [],
      resolvedImports: [{ source: "./b", startLine: 1, resolvedPath: "src/b.ts" }],
      dependencies: ["src/b.ts"],
    },
    {
      path: "src/b.ts",
      language: "TypeScript",
      extension: ".ts",
      symbols: [],
      imports: [],
      resolvedImports: [{ source: "./a", startLine: 1, resolvedPath: "src/a.ts" }],
      dependencies: ["src/a.ts"],
    },
    {
      path: "src/unused.ts",
      language: "TypeScript",
      extension: ".ts",
      symbols: [],
      imports: [],
      resolvedImports: [],
      dependencies: [],
    },
  ]);

  const diag = analyzeGraphDiagnostics(graph);
  assert.deepEqual(diag.circularDependencies, [["src/a.ts", "src/b.ts"]]);
  assert.deepEqual(diag.orphanModules, ["src/unused.ts"]);
  assert.equal(diag.topHubs[0]?.path, "src/a.ts");
  assert.equal(diag.topHubs[0]?.inDegree, 2);

  const app = createApp();
  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const res = await fetch(`${baseUrl}/api/repositories/repo-sample-01/diagnostics`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      totalNodes: number;
      circularDependencies: string[][];
      topHubs: Array<{ path: string }>;
    };
    assert.ok(body.totalNodes > 0);
    assert.ok(Array.isArray(body.circularDependencies));
    assert.ok(body.topHubs.length > 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("4.5: Python and Go adapters extract symbols, imports, calls, and resolve relative Python imports", () => {
  const pyCode = `
from .utils import helper
import os

class BaseHandler:
    pass

class UserHandler(BaseHandler):
    def handle(self):
        helper()
    def _internal(self):
        pass
`;
  const pyParsed = parseCode(pyCode, ".py");
  assert.ok(pyParsed.imports.some((i) => i.source === ".utils" && i.importedNames?.includes("helper")));
  assert.ok(pyParsed.symbols.some((s) => s.name === "UserHandler" && s.kind === "class" && s.isExported === true));
  assert.ok(pyParsed.symbols.some((s) => s.name === "UserHandler.handle" && s.isExported === true));
  assert.ok(pyParsed.symbols.some((s) => s.name === "UserHandler._internal" && s.isExported === false));
  assert.ok(pyParsed.references?.some((r) => r.sourceSymbol === "UserHandler" && r.targetName === "BaseHandler" && r.relationType === "EXTENDS"));
  assert.ok(pyParsed.references?.some((r) => r.sourceSymbol === "UserHandler.handle" && r.targetName === "helper" && r.relationType === "CALLS"));

  const resolvedPy = resolveImports(
    { path: "pkg/handler.py", language: "Python", extension: ".py" },
    pyParsed.imports,
    [
      { path: "pkg/handler.py", language: "Python", extension: ".py" },
      { path: "pkg/utils.py", language: "Python", extension: ".py" },
    ]
  );
  assert.equal(resolvedPy[0]?.resolvedPath, "pkg/utils.py");

  const goCode = `
package main

import (
  "fmt"
  "net/http"
)

type Server struct {
  port int
}

func (s *Server) Start() {
  listen()
}

func listen() {}
`;
  const goParsed = parseCode(goCode, ".go");
  assert.equal(goParsed.imports.length, 2);
  assert.ok(goParsed.symbols.some((s) => s.name === "Server" && s.kind === "class" && s.isExported === true));
  assert.ok(goParsed.symbols.some((s) => s.name === "Server.Start" && s.isExported === true));
  assert.ok(goParsed.symbols.some((s) => s.name === "listen" && s.isExported === false));
  assert.ok(goParsed.references?.some((r) => r.sourceSymbol === "Server.Start" && r.targetName === "listen" && r.relationType === "CALLS"));
});

test("4.6: createAnalysisStore persists snapshots and impact reports to disk and rehydrates on restart", async () => {
  const persistDir = await mkdtemp(path.join(os.tmpdir(), "repograph-persist-"));
  try {
    const storeA = createAnalysisStore({ persistDir, maxSnapshots: 5 });
    storeA.save({
      scanId: "scan-persist-01",
      repositoryId: "repo-persist",
      repositoryName: "PersistRepo",
      rootDirectory: "/tmp/persist-repo",
      indexedAt: new Date().toISOString(),
      workingTreeFingerprint: "abc1234",
      summary: {
        totalFiles: 1,
        totalSymbols: 2,
        totalEdges: 0,
        crossPackageEdges: 0,
        parseErrors: 0,
        languages: { TypeScript: 1 },
      },
      limitations: [],
      graph: { nodes: [], edges: [] },
      files: [],
    });
    storeA.saveImpactReport({
      id: "impact-01",
      repositoryId: "repo-persist",
      repositoryName: "PersistRepo",
      createdAt: new Date().toISOString(),
      report: {
        changedFile: "src/index.ts",
        totalImpactedFiles: 0,
        directDependents: 0,
        transitiveDependents: 0,
        impactedFiles: [],
      },
    });

    // Simulate process restart with a new store instance pointing to the same persistDir
    const storeB = createAnalysisStore({ persistDir, maxSnapshots: 5 });
    const rehydrated = storeB.getById("scan-persist-01");
    assert.ok(rehydrated);
    assert.equal(rehydrated.repositoryName, "PersistRepo");
    assert.equal(storeB.listImpactReports("repo-persist").length, 1);
  } finally {
    await rm(persistDir, { recursive: true, force: true });
  }
});

test("REL-01: iterative Tarjan handles 20k-node linear chain without stack overflow", async () => {
  const { findCircularDependencies } = await import("../src/services/graphDiagnostics.js");
  const n = 20_000;
  const nodes = Array.from({ length: n }, (_, i) => ({
    id: `f${i}.ts`,
    path: `f${i}.ts`,
    language: "TypeScript",
    extension: ".ts",
  }));
  const edges = Array.from({ length: n - 1 }, (_, i) => ({
    id: `f${i}.ts->f${i + 1}.ts`,
    source: `f${i}.ts`,
    target: `f${i + 1}.ts`,
    importSource: `./f${i + 1}`,
    startLine: 1,
    relationType: "IMPORTS" as const,
    resolutionMethod: "ast_relative" as const,
    confidence: "observed" as const,
    evidence: { specifier: `./f${i + 1}`, line: 1 },
  }));

  const cycles = findCircularDependencies({ nodes, edges });
  assert.deepEqual(cycles, []);
});
