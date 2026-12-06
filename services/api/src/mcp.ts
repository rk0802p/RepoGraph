import readline from 'node:readline';
import { resolveRepository } from './services/workspaceResolver.js';
import { getOrAnalyzeRepository } from './services/repositoryAnalyzer.js';
import { analyzeMultiFileChangeImpact } from './services/impactAnalyzer.js';
import { analyzeGraphDiagnostics } from './services/graphDiagnostics.js';
import { buildAgentContextPack } from './services/contextPack.js';
import { ensureSearchIndex, searchIndex } from './services/searchIndex.js';

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

const MCP_TOOLS = [
  {
    name: 'repograph_search',
    description: 'Search symbols, identifiers, and file paths in the indexed repository.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Symbol name or keyword to search for' },
        repoPath: { type: 'string', description: 'Repository path or alias (default: ".")' },
        limit: { type: 'number', description: 'Maximum results (default: 20)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'repograph_impact',
    description: 'Compute reverse-dependency change-impact blast radius for one or more files.',
    inputSchema: {
      type: 'object',
      properties: {
        files: {
          type: 'array',
          items: { type: 'string' },
          description: 'Changed file paths relative to repository root',
        },
        repoPath: { type: 'string', description: 'Repository path or alias (default: ".")' },
      },
      required: ['files'],
    },
  },
  {
    name: 'repograph_diagnostics',
    description: 'Detect circular dependencies, orphan modules, and top architectural hubs.',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: { type: 'string', description: 'Repository path or alias (default: ".")' },
      },
    },
  },
  {
    name: 'repograph_context_pack',
    description: 'Build a token-budgeted context pack for a file and/or query.',
    inputSchema: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Optional focus file path' },
        query: { type: 'string', description: 'Optional search query' },
        tokenBudget: { type: 'number', description: 'Approximate token budget (default: 4000)' },
        repoPath: { type: 'string', description: 'Repository path or alias (default: ".")' },
      },
    },
  },
];

export async function handleMcpMessage(
  request: JsonRpcRequest,
  defaultRepoPath = '.'
): Promise<JsonRpcResponse | null> {
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    return {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'Invalid Request' },
    };
  }

  const id = request.id ?? null;

  if (request.method === 'notifications/initialized') {
    return null;
  }

  if (request.method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'repograph-mcp', version: '0.1.0' },
      },
    };
  }

  if (request.method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: { tools: MCP_TOOLS },
    };
  }

  if (request.method === 'tools/call') {
    const params = request.params ?? {};
    const toolName = String(params.name ?? '');
    const args = (params.arguments ?? {}) as Record<string, unknown>;

    if (!MCP_TOOLS.some((t) => t.name === toolName)) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32602, message: `Unknown tool: ${toolName}` },
      };
    }

    const repoPath = typeof args.repoPath === 'string' && args.repoPath.trim() ? args.repoPath : defaultRepoPath;

    const resolved = await resolveRepository(repoPath);
    if ('error' in resolved) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: resolved.error }],
        },
      };
    }

    const analysis = await getOrAnalyzeRepository(resolved.rootDirectory, resolved.repository, {
      workspacePackages: resolved.workspacePackages,
      commitSha: resolved.commitSha,
      branch: resolved.branch,
    });

    if (toolName === 'repograph_search') {
      const query = String(args.query ?? '');
      const limit = typeof args.limit === 'number' ? args.limit : 20;
      await ensureSearchIndex(resolved.rootDirectory, analysis.scanId, analysis.files);
      const res = searchIndex.search(analysis.scanId, query, limit);
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
        },
      };
    }

    if (toolName === 'repograph_impact') {
      const files = Array.isArray(args.files) ? args.files.map(String) : [];
      const impact = analyzeMultiFileChangeImpact(analysis.graph, files);
      return {
        jsonrpc: '2.0',
        id,
        result: {
          isError: !impact.success,
          content: [
            {
              type: 'text',
              text: impact.success ? JSON.stringify(impact.report, null, 2) : impact.error,
            },
          ],
        },
      };
    }

    if (toolName === 'repograph_diagnostics') {
      const diag = analyzeGraphDiagnostics(analysis.graph);
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(diag, null, 2) }],
        },
      };
    }

    if (toolName === 'repograph_context_pack') {
      await ensureSearchIndex(resolved.rootDirectory, analysis.scanId, analysis.files);
      const pack = buildAgentContextPack(analysis, {
        filePath: typeof args.filePath === 'string' ? args.filePath : undefined,
        query: typeof args.query === 'string' ? args.query : undefined,
        tokenBudget: typeof args.tokenBudget === 'number' ? args.tokenBudget : undefined,
      });
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(pack, null, 2) }],
        },
      };
    }
  }

  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${request.method}` },
  };
}

export async function startMcpStdioServer(defaultRepoPath = '.'): Promise<void> {
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let parsed: JsonRpcRequest | null = null;
    try {
      parsed = JSON.parse(trimmed) as JsonRpcRequest;
    } catch (err: unknown) {
      const errResp: JsonRpcResponse = {
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32700,
          message: err instanceof Error ? err.message : 'Parse error',
        },
      };
      process.stdout.write(JSON.stringify(errResp) + '\n');
      continue;
    }

    try {
      const response = await handleMcpMessage(parsed as JsonRpcRequest, defaultRepoPath);
      if (response) {
        process.stdout.write(JSON.stringify(response) + '\n');
      }
    } catch (err: unknown) {
      const errResp: JsonRpcResponse = {
        jsonrpc: '2.0',
        id: parsed?.id ?? null,
        error: {
          code: -32603,
          message: err instanceof Error ? err.message : 'Internal error',
        },
      };
      process.stdout.write(JSON.stringify(errResp) + '\n');
    }
  }
}
