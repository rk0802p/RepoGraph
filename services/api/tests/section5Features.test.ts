import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { runCli } from "../src/cli.js";
import { handleMcpMessage } from "../src/mcp.js";
import { searchIndex } from "../src/services/searchIndex.js";
import { scanRepository } from "../src/services/repositoryScanner.js";
import { parseCode } from "../src/services/codeParser.js";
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

test("lazy searchIndex hydration works in MCP even after searchIndex.clear()", async () => {
  searchIndex.clear();
  const resp = await handleMcpMessage({
    id: 99,
    method: "tools/call",
    params: {
      name: "repograph_search",
      arguments: { query: "ParserRegistry", repoPath: "." },
    },
  });
  assert.ok(resp && "result" in resp);
  const text = (resp.result as { content: Array<{ text: string }> }).content[0].text;
  const parsed = JSON.parse(text) as { totalMatches: number };
  assert.ok(parsed.totalMatches > 0);
});

test("nested .gitignore files inside subdirectories are respected by scanRepository", async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "repograph-nested-ignore-"));
  try {
    await mkdir(path.join(tmpDir, "packages", "sub", "generated"), { recursive: true });
    await writeFile(path.join(tmpDir, "packages", "sub", ".gitignore"), "generated/\n", "utf8");
    await writeFile(path.join(tmpDir, "packages", "sub", "index.ts"), "export const ok = 1;\n", "utf8");
    await writeFile(path.join(tmpDir, "packages", "sub", "generated", "out.ts"), "export const skip = 1;\n", "utf8");

    const files = await scanRepository(tmpDir);
    const paths = files.map((f) => f.path);
    assert.ok(paths.includes("packages/sub/index.ts"));
    assert.ok(!paths.includes("packages/sub/generated/out.ts"));
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test("multi-line Python def signature records accurate startLine and endLine", () => {
  const py = `
def complex_fn(
    arg1: str,
    arg2: int = 0
) -> bool:
    return True
`;
  const parsed = parseCode(py, ".py");
  const sym = parsed.symbols.find((s) => s.name === "complex_fn");
  assert.ok(sym);
  assert.equal(sym.startLine, 2);
  assert.equal(sym.endLine, 5);
});

test("REL-02: MCP returns -32602 for unknown tool and handles null JSON lines without crashing", async () => {
  const unknownToolResp = await handleMcpMessage({
    jsonrpc: "2.0",
    id: 42,
    method: "tools/call",
    params: { name: "nonexistent_tool", arguments: { repoPath: "/nonexistent/path" } },
  });
  assert.ok(unknownToolResp?.error);
  assert.equal(unknownToolResp.id, 42);
  assert.equal(unknownToolResp.error.code, -32602);

  const nullResp = await handleMcpMessage(null as unknown as Parameters<typeof handleMcpMessage>[0]);
  assert.ok(nullResp?.error);
  assert.equal(nullResp.id, null);
  assert.equal(nullResp.error.code, -32600);

  // Also verify stdio MCP loop survives a literal `null` JSON line without crashing
  const { spawnSync } = await import("node:child_process");
  const cliPath = path.resolve(process.cwd(), "src/cli.ts");
  const proc = spawnSync(process.execPath, ["--import", "tsx", cliPath, "mcp", "."], {
    input: 'null\n{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"bogus","arguments":{}}}\n',
    encoding: "utf8",
    timeout: 15000,
  });
  assert.equal(proc.status, 0, proc.stderr);
  const lines = proc.stdout.trim().split(/\r?\n/).map((l) => JSON.parse(l) as { id: number | null; error?: { code: number } });
  assert.equal(lines[0].error?.code, -32600);
  assert.equal(lines[1].id, 9);
  assert.equal(lines[1].error?.code, -32602);
});

test("CI-01: CLI impact accepts multiple files via --repo and preserves single-file [repoPath] usage", async () => {
  const { runCli } = await import("../src/cli.js");
  const singleRes = await runCli([
    "impact",
    "services/api/src/routes/health.ts",
    ".",
    "--format",
    "json",
  ]);
  assert.equal(singleRes.exitCode, 0, singleRes.stderr);

  const res = await runCli([
    "impact",
    "services/api/src/routes/health.ts",
    "services/api/src/routes/search.ts",
    "--repo",
    ".",
    "--format",
    "json",
  ]);
  assert.equal(res.exitCode, 0, res.stderr);
  const parsed = JSON.parse(res.stdout) as { changedFile: string; totalImpactedFiles: number };
  assert.ok(parsed.totalImpactedFiles >= 1);

  const ambiguousRes = await runCli([
    "impact",
    "services/api/src/routes/health.ts",
    "services/api/src/routes/search.ts",
  ]);
  assert.equal(ambiguousRes.exitCode, 1);
  assert.ok(ambiguousRes.stderr.includes("--repo"));
});

test("CLI rejects invalid formats, missing flag values, and strips --repo value from file args", async () => {
  const badImpactFmt = await runCli(["impact", "services/api/src/cli.ts", "--format", "xml"]);
  assert.equal(badImpactFmt.exitCode, 1);
  assert.ok(badImpactFmt.stderr.includes('Unsupported format "xml"'));

  const badAnalyzeFmt = await runCli(["analyze", ".", "--format", "sarif"]);
  assert.equal(badAnalyzeFmt.exitCode, 1);
  assert.ok(badAnalyzeFmt.stderr.includes('Unsupported format "sarif"'));

  const badDiagFmt = await runCli(["diagnostics", ".", "--format", "sarif"]);
  assert.equal(badDiagFmt.exitCode, 1);
  assert.ok(badDiagFmt.stderr.includes('Unsupported format "sarif"'));

  const missingFmtVal = await runCli(["analyze", ".", "--format"]);
  assert.equal(missingFmtVal.exitCode, 1);
  assert.ok(missingFmtVal.stderr.includes("--format"));

  const missingRepoVal = await runCli(["impact", "services/api/src/cli.ts", "--repo"]);
  assert.equal(missingRepoVal.exitCode, 1);
  assert.ok(missingRepoVal.stderr.includes("--repo"));

  const onlyRepoFlag = await runCli(["impact", "--repo", "."]);
  assert.equal(onlyRepoFlag.exitCode, 1);
  assert.ok(onlyRepoFlag.stderr.includes("Usage: repograph impact"));
});
