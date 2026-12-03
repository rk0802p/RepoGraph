import type { RepositoryAnalysis } from './repositoryAnalyzer.js';
import { analyzeMultiFileChangeImpact } from './impactAnalyzer.js';
import { analyzeGraphDiagnostics } from './graphDiagnostics.js';
import { searchIndex } from './searchIndex.js';

export interface ContextPackRequest {
  filePath?: string;
  query?: string;
  tokenBudget?: number;
}

export interface AgentContextPack {
  repository: string;
  scanId: string;
  estimatedTokens: number;
  truncated: boolean;
  summary: RepositoryAnalysis['summary'];
  focusFile?: {
    path: string;
    language: string;
    symbols: Array<{ name: string; kind: string; lines: string; isExported: boolean }>;
    dependencies: string[];
    directDependents: string[];
    transitiveDependentCount: number;
  };
  searchMatches: Array<{
    filePath: string;
    symbolName?: string;
    lines: string;
    snippet: string;
  }>;
  diagnostics: {
    circularDependencyCount: number;
    orphanModuleCount: number;
    topHubs: Array<{ path: string; totalDegree: number }>;
  };
}

function estimateTokens(obj: unknown): number {
  return Math.ceil(JSON.stringify(obj).length / 4);
}

export function buildAgentContextPack(
  analysis: RepositoryAnalysis,
  options: ContextPackRequest = {}
): AgentContextPack {
  const tokenBudget = Math.max(500, Math.min(32_000, options.tokenBudget ?? 4000));
  const diag = analyzeGraphDiagnostics(analysis.graph);

  const pack: AgentContextPack = {
    repository: analysis.repository,
    scanId: analysis.scanId,
    estimatedTokens: 0,
    truncated: false,
    summary: analysis.summary,
    searchMatches: [],
    diagnostics: {
      circularDependencyCount: diag.circularDependencies.length,
      orphanModuleCount: diag.orphanModules.length,
      topHubs: diag.topHubs.slice(0, 5).map((h) => ({
        path: h.path,
        totalDegree: h.totalDegree,
      })),
    },
  };

  if (options.filePath) {
    const norm = options.filePath.replace(/\\/g, '/').replace(/^\.\/+/, '');
    const fileObj = analysis.files.find((f) => f.path === norm);
    if (fileObj) {
      const impact = analyzeMultiFileChangeImpact(analysis.graph, [norm]);
      const directDependents = impact.success
        ? impact.report.impactedFiles
            .filter((f) => f.relationship === 'direct')
            .map((f) => f.path)
        : [];
      const transitiveCount = impact.success
        ? impact.report.transitiveDependents
        : 0;

      pack.focusFile = {
        path: fileObj.path,
        language: fileObj.language,
        symbols: fileObj.symbols.map((s) => ({
          name: s.name,
          kind: s.kind,
          lines: `${s.startLine}-${s.endLine}`,
          isExported: Boolean(s.isExported),
        })),
        dependencies: fileObj.dependencies,
        directDependents,
        transitiveDependentCount: transitiveCount,
      };
    }
  }

  if (options.query && searchIndex.has(analysis.scanId)) {
    const searchRes = searchIndex.search(analysis.scanId, options.query, 15);
    for (const item of searchRes.results) {
      const candidate = {
        filePath: item.filePath,
        ...(item.symbolName ? { symbolName: item.symbolName } : {}),
        lines: `${item.lineSpan.start}-${item.lineSpan.end}`,
        snippet: item.snippet.slice(0, 400),
      };
      pack.searchMatches.push(candidate);
      if (estimateTokens(pack) > tokenBudget) {
        pack.searchMatches.pop();
        pack.truncated = true;
        break;
      }
    }
  }

  if (pack.focusFile && estimateTokens(pack) > tokenBudget) {
    pack.focusFile.symbols = pack.focusFile.symbols.slice(0, 20);
    pack.focusFile.directDependents = pack.focusFile.directDependents.slice(0, 20);
    pack.truncated = true;
  }

  pack.estimatedTokens = estimateTokens(pack);
  return pack;
}
