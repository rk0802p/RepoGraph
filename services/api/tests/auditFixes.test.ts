import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Request, Response } from "express";

import { scanRepository } from "../src/services/repositoryScanner.js";
import { resolveImports } from "../src/services/importResolver.js";
import { parseCode } from "../src/services/codeParser.js";
import { buildDependencyGraph } from "../src/services/dependencyGraph.js";
import { analyzeMultiFileChangeImpact } from "../src/services/impactAnalyzer.js";
import {
  analyzeRepository,
  getOrAnalyzeRepository,
} from "../src/services/repositoryAnalyzer.js";
import { snapshotStore } from "../src/services/snapshotStore.js";
import { searchIndex } from "../src/services/searchIndex.js";
import { createRateLimiter } from "../src/middleware/rateLimiter.js";
import { createApp } from "../src/app.js";

test("3.6: scanner discovers .mts and .cts files and resolver maps .mjs/.cjs/.jsx to TS", async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "repograph-mts-"));
  try {
    await writeFile(path.join(tmpDir, "mod.mts"), "export const x = 1;\n", "utf8");
    await writeFile(path.join(tmpDir, "cjs.cts"), "export const y = 2;\n", "utf8");
    await writeFile(path.join(tmpDir, "comp.tsx"), "export function Comp() { return null; }\n", "utf8");
    await writeFile(
      path.join(tmpDir, "entry.mts"),
      'import { x } from "./mod.mjs";\nimport { y } from "./cjs.cjs";\nimport { Comp } from "./comp.jsx";\n',
      "utf8"
    );

    const files = await scanRepository(tmpDir);
    const paths = files.map((f) => f.path);
    assert.ok(paths.includes("mod.mts"));
    assert.ok(paths.includes("cjs.cts"));
    assert.ok(paths.includes("entry.mts"));

    const entryFile = files.find((f) => f.path === "entry.mts")!;
    const resolved = resolveImports(
      entryFile,
      [
        { source: "./mod.mjs", startLine: 1 },
        { source: "./cjs.cjs", startLine: 2 },
        { source: "./comp.jsx", startLine: 3 },
      ],
      files
    );

    assert.equal(resolved[0]?.resolvedPath, "mod.mts");
    assert.equal(resolved[1]?.resolvedPath, "cjs.cts");
    assert.equal(resolved[2]?.resolvedPath, "comp.tsx");
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test("3.7: parseCode accurately distinguishes exported vs internal symbols", () => {
  const source = `
    function internalHelper() { return 1; }
    export function publicFn() { return internalHelper(); }
    const deferredExport = 42;
    export { deferredExport };
    export class MyService {
      run() {}
    }
    class PrivateClass {
      secret() {}
    }
  `;

  const parsed = parseCode(source, ".ts");
  const byName = new Map(parsed.symbols.map((s) => [s.name, s]));

  assert.equal(byName.get("internalHelper")?.isExported, false);
  assert.equal(byName.get("publicFn")?.isExported, true);
  assert.equal(byName.get("deferredExport")?.isExported, true);
  assert.equal(byName.get("MyService")?.isExported, true);
  assert.equal(byName.get("MyService.run")?.isExported, true);
  assert.equal(byName.get("PrivateClass")?.isExported, false);
  assert.equal(byName.get("PrivateClass.secret")?.isExported, false);
});

test("3.3 & 3.4: dependencyGraph promotes runtime import over typeOnly and preserves additionalEvidence", () => {
  const graph = buildDependencyGraph([
    {
      path: "src/consumer.ts",
      language: "TypeScript",
      extension: ".ts",
      symbols: [],
      imports: [],
      resolvedImports: [
        { source: "./shared", startLine: 1, resolvedPath: "src/shared.ts", isTypeOnly: true },
        { source: "./shared", startLine: 4, resolvedPath: "src/shared.ts", isTypeOnly: false },
      ],
      dependencies: ["src/shared.ts"],
    },
    {
      path: "src/typeOnlyConsumer.ts",
      language: "TypeScript",
      extension: ".ts",
      symbols: [],
      imports: [],
      resolvedImports: [
        { source: "./shared", startLine: 1, resolvedPath: "src/shared.ts", isTypeOnly: true },
      ],
      dependencies: ["src/shared.ts"],
    },
    {
      path: "src/shared.ts",
      language: "TypeScript",
      extension: ".ts",
      symbols: [],
      imports: [],
      resolvedImports: [],
      dependencies: [],
    },
  ]);

  const runtimeEdge = graph.edges.find((e) => e.source === "src/consumer.ts");
  assert.ok(runtimeEdge);
  assert.equal(runtimeEdge.isTypeOnly, false);
  assert.equal(runtimeEdge.startLine, 4);
  assert.equal(runtimeEdge.additionalEvidence?.length, 1);
  assert.equal(runtimeEdge.additionalEvidence?.[0]?.line, 1);

  const typeOnlyEdge = graph.edges.find((e) => e.source === "src/typeOnlyConsumer.ts");
  assert.ok(typeOnlyEdge);
  assert.equal(typeOnlyEdge.isTypeOnly, true);

  const impact = analyzeMultiFileChangeImpact(graph, ["src/shared.ts"]);
  assert.equal(impact.success, true);
  if (impact.success) {
    const consumerImpact = impact.report.impactedFiles.find((f) => f.path === "src/consumer.ts");
    const typeOnlyImpact = impact.report.impactedFiles.find((f) => f.path === "src/typeOnlyConsumer.ts");
    assert.equal(consumerImpact?.isTypeOnly, undefined);
    assert.equal(typeOnlyImpact?.isTypeOnly, true);
  }
});

test("3.2: analyzeMultiFileChangeImpact aggregates blast radius across multiple changed files", () => {
  const graph = buildDependencyGraph([
    {
      path: "src/a.ts",
      language: "TypeScript",
      extension: ".ts",
      symbols: [],
      imports: [],
      resolvedImports: [],
      dependencies: [],
    },
    {
      path: "src/b.ts",
      language: "TypeScript",
      extension: ".ts",
      symbols: [],
      imports: [],
      resolvedImports: [],
      dependencies: [],
    },
    {
      path: "src/usesA.ts",
      language: "TypeScript",
      extension: ".ts",
      symbols: [],
      imports: [],
      resolvedImports: [{ source: "./a", startLine: 1, resolvedPath: "src/a.ts" }],
      dependencies: ["src/a.ts"],
    },
    {
      path: "src/usesB.ts",
      language: "TypeScript",
      extension: ".ts",
      symbols: [],
      imports: [],
      resolvedImports: [{ source: "./b", startLine: 1, resolvedPath: "src/b.ts" }],
      dependencies: ["src/b.ts"],
    },
  ]);

  const impact = analyzeMultiFileChangeImpact(graph, ["src/a.ts", "src/b.ts"]);
  assert.equal(impact.success, true);
  if (impact.success) {
    assert.equal(impact.report.totalImpactedFiles, 2);
    const paths = impact.report.impactedFiles.map((f) => f.path).sort();
    assert.deepEqual(paths, ["src/usesA.ts", "src/usesB.ts"]);
  }
});

test("3.1 & 3.8: getOrAnalyzeRepository caches non-git repos and invalidates on file edit; enforces timeout", async () => {
  snapshotStore.clear();
  searchIndex.clear();
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "repograph-cache-"));
  try {
    await mkdir(path.join(tmpDir, "src"), { recursive: true });
    const fileA = path.join(tmpDir, "src", "a.ts");
    await writeFile(fileA, "export const alpha = 1;\n", "utf8");

    const first = await getOrAnalyzeRepository(tmpDir, "tmp-repo");
    const second = await getOrAnalyzeRepository(tmpDir, "tmp-repo");
    assert.equal(first.scanId, second.scanId);

    // Modify file and ensure stat fingerprint invalidates cache
    await new Promise((r) => setTimeout(r, 20));
    await writeFile(fileA, "export const alpha = 2;\nexport const beta = 3;\n", "utf8");
    const third = await getOrAnalyzeRepository(tmpDir, "tmp-repo");
    assert.notEqual(third.scanId, first.scanId);
    assert.equal(third.summary.totalSymbols, 2);

    // Timeout enforcement
    await assert.rejects(
      () =>
        analyzeRepository(tmpDir, "tmp-repo", {
          parserTimeoutSec: -1,
        }),
      /timed out/i
    );
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test("3.5 & 3.7: searchIndex serves search/citations and graph uses module kind + collision-free symbol IDs", async () => {
  const app = createApp();
  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const graphRes = await fetch(`${baseUrl}/api/repositories/repo-sample-01/graph?depth=2`);
    assert.equal(graphRes.status, 200);
    const graphBody = (await graphRes.json()) as {
      nodes: Array<{ id: string; kind: string }>;
    };
    assert.ok(graphBody.nodes.some((n) => n.id.startsWith("file:") && n.kind === "module"));
    assert.ok(
      graphBody.nodes.some((n) => /^sym:.+:.+:.+:\d+$/.test(n.id)),
      "Expected collision-free symbol IDs with kind and startLine"
    );

    const searchRes = await fetch(`${baseUrl}/api/repositories/repo-sample-01/search?q=ParserRegistry`);
    assert.equal(searchRes.status, 200);
    const searchBody = (await searchRes.json()) as { results: Array<{ symbolName?: string }> };
    assert.ok(searchBody.results.some((r) => r.symbolName === "ParserRegistry"));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("3.9: createRateLimiter blocks excessive requests with 429 and Retry-After header", () => {
  const limiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 2,
    keyPrefix: "test-rl",
    enabled: true,
  });

  const makeReq = () => ({ ip: "127.0.0.1", socket: { remoteAddress: "127.0.0.1" } }) as unknown as Request;
  let statusCode = 200;
  let headers: Record<string, string> = {};
  let body: unknown = null;
  let nextCount = 0;

  const res = {
    setHeader(k: string, v: string) {
      headers[k] = v;
    },
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: unknown) {
      body = payload;
      return this;
    },
  } as unknown as Response;

  limiter(makeReq(), res, () => { nextCount += 1; });
  limiter(makeReq(), res, () => { nextCount += 1; });
  assert.equal(nextCount, 2);

  limiter(makeReq(), res, () => { nextCount += 1; });
  assert.equal(nextCount, 2);
  assert.equal(statusCode, 429);
  assert.ok(Number(headers["Retry-After"]) >= 1);
  assert.ok(body && typeof body === "object" && "error" in body);
});
