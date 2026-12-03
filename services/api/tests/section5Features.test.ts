import test from "node:test";
import assert from "node:assert/strict";

import { runCli } from "../src/cli.js";
import { handleMcpMessage } from "../src/mcp.js";
import { searchIndex } from "../src/services/searchIndex.js";
import { createApp } from "../src/app.js";

test("5.1: CLI analyze, diagnostics, and impact --format sarif produce valid structured output", async () => {
  const helpRes = await runCli(["--help"]);
  assert.equal(helpRes.exitCode, 0);
  assert.ok(helpRes.stdout.includes("repograph analyze"));

  const analyzeRes = await runCli(["analyze", ".", "--format", "json"]);
  assert.equal(analyzeRes.exitCode, 0);
  const parsedAnalysis = JSON.parse(analyzeRes.stdout) as { totalFiles: number; summary: { totalSymbols: number } };
  assert.ok(parsedAnalysis.totalFiles > 0);
  assert.ok(parsedAnalysis.summary.totalSymbols > 0);

  const diagRes = await runCli(["diagnostics", ".", "--format", "markdown"]);
  assert.equal(diagRes.exitCode, 0);
  assert.ok(diagRes.stdout.includes("# Graph Diagnostics"));

  const sarifRes = await runCli([
    "impact",
    "services/api/src/services/codeParser.ts",
    ".",
    "--format",
    "sarif",
  ]);
  assert.equal(sarifRes.exitCode, 0);
  const sarif = JSON.parse(sarifRes.stdout) as { version: string; runs: Array<{ results: unknown[] }> };
  assert.equal(sarif.version, "2.1.0");
  assert.ok(sarif.runs[0].results.length > 0);
});

test("5.2: MCP JSON-RPC server handles initialize, tools/list, and tools/call", async () => {
  const initResp = await handleMcpMessage({ id: 1, method: "initialize" });
  assert.ok(initResp && "result" in initResp);
  assert.equal((initResp.result as { serverInfo: { name: string } }).serverInfo.name, "repograph-mcp");

  const listResp = await handleMcpMessage({ id: 2, method: "tools/list" });
  assert.ok(listResp && "result" in listResp);
  const tools = (listResp.result as { tools: Array<{ name: string }> }).tools;
  assert.ok(tools.some((t) => t.name === "repograph_context_pack"));
  assert.ok(tools.some((t) => t.name === "repograph_impact"));

  const callResp = await handleMcpMessage({
    id: 3,
    method: "tools/call",
    params: {
      name: "repograph_diagnostics",
      arguments: { repoPath: "." },
    },
  });
  assert.ok(callResp && "result" in callResp);
  const text = (callResp.result as { content: Array<{ text: string }> }).content[0].text;
  const diag = JSON.parse(text) as { totalNodes: number };
  assert.ok(diag.totalNodes > 0);
});

test("5.2: POST /api/repositories/:id/context returns token-budgeted agent context pack", async () => {
  const app = createApp();
  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const res = await fetch(`${baseUrl}/api/repositories/repo-sample-01/context`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filePath: "services/api/src/services/codeParser.ts",
        query: "ParserRegistry",
        tokenBudget: 3000,
      }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      estimatedTokens: number;
      focusFile?: { path: string; directDependents: string[] };
      searchMatches: Array<{ symbolName?: string }>;
      diagnostics: { topHubs: unknown[] };
    };
    assert.ok(body.estimatedTokens > 0);
    assert.equal(body.focusFile?.path, "services/api/src/services/codeParser.ts");
    assert.ok((body.focusFile?.directDependents.length ?? 0) > 0);
    assert.ok(body.searchMatches.some((m) => m.symbolName === "ParserRegistry"));
    assert.ok(body.diagnostics.topHubs.length > 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("5.3: searchIndex inverted token postings retrieve exact and partial matches quickly", () => {
  searchIndex.set("scan-inv-test", [
    {
      path: "src/auth/tokenService.ts",
      content: "export function verifyJwtToken(token: string) { return true; }\n",
      symbols: [
        { name: "verifyJwtToken", kind: "function", startLine: 1, endLine: 1, isExported: true },
      ],
    },
    {
      path: "src/db/connection.ts",
      content: "export function connectPostgres() { return null; }\n",
      symbols: [
        { name: "connectPostgres", kind: "function", startLine: 1, endLine: 1, isExported: true },
      ],
    },
  ]);

  const exact = searchIndex.search("scan-inv-test", "verifyJwtToken");
  assert.ok(exact.totalMatches >= 1);
  assert.ok(exact.results.every((r) => r.filePath === "src/auth/tokenService.ts"));
  assert.equal(exact.results[0]?.symbolName, "verifyJwtToken");

  const partial = searchIndex.search("scan-inv-test", "postgres");
  assert.ok(partial.totalMatches >= 1);
  assert.ok(partial.results.every((r) => r.filePath === "src/db/connection.ts"));
  assert.equal(partial.results[0]?.symbolName, "connectPostgres");
});
