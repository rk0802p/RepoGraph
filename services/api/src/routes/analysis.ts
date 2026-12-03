import { Router, Request, Response } from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import {
  isTestFile,
  mapCodeSymbolKind,
  type ImpactAnalysisReport,
  type AssistantQueryResponse,
  type ImpactFinding,
  type IndexedSymbol,
  type SavedImpactReport,
} from '@repograph/shared-types';
import { isPathInside, resolveRepositoryByParam } from '../services/workspaceResolver.js';
import { getOrAnalyzeRepository, mapWithConcurrency } from '../services/repositoryAnalyzer.js';
import { analyzeMultiFileChangeImpact } from '../services/impactAnalyzer.js';
import { snapshotStore } from '../services/snapshotStore.js';
import { searchIndex } from '../services/searchIndex.js';
import { createRateLimiter } from '../middleware/rateLimiter.js';
import { analyzeGraphDiagnostics } from '../services/graphDiagnostics.js';
import { buildAgentContextPack } from '../services/contextPack.js';

export const analysisRouter = Router();

const analysisLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 30,
  keyPrefix: 'analysis',
});

// Extract changed file paths from standard Unified Git Diff output
function extractChangedFilesFromDiff(diffText: string): string[] {
  const filePaths = new Set<string>();
  const lines = diffText.split(/\r?\n/);

  for (const line of lines) {
    if (line.startsWith('diff --git')) {
      const match = line.match(/diff --git a\/(.+) b\/(.+)/);
      if (match && match[2]) filePaths.add(match[2].trim());
    } else if (line.startsWith('+++ b/')) {
      filePaths.add(line.replace('+++ b/', '').trim());
    } else if (line.startsWith('--- a/')) {
      filePaths.add(line.replace('--- a/', '').trim());
    }
  }

  return Array.from(filePaths);
}

// POST /api/repositories/:id/ask (Dynamic Evidence-Grounded Q&A)
analysisRouter.post('/:id/ask', analysisLimiter, async (req: Request, res: Response) => {
  try {
    const resolved = await resolveRepositoryByParam(req.params.id as string);

    if ('error' in resolved) {
      res.status(resolved.status).json({ error: resolved.error });
      return;
    }

    const { question } = req.body;
    if (!question || typeof question !== 'string') {
      res.status(400).json({ error: 'Question is required' });
      return;
    }

    const analysis = await getOrAnalyzeRepository(resolved.rootDirectory, resolved.repository);

    // Filter stopwords to extract meaningful search keywords and word stems
    const stopWords = new Set(['what', 'where', 'how', 'when', 'is', 'the', 'a', 'an', 'in', 'to', 'for', 'of', 'and', 'or', 'does', 'do', 'can', 'before', 'after']);
    const rawKeywords = question
      .toLowerCase()
      .replace(/[^a-z0-9_\-\s]/g, '')
      .split(/\s+/)
      .filter((w) => w.length > 2 && !stopWords.has(w));

    const keywords = new Set<string>();
    for (const w of rawKeywords) {
      keywords.add(w);
      if (w.endsWith('ed')) {
        keywords.add(w.slice(0, -2));
        keywords.add(w.slice(0, -1));
      }
      if (w.endsWith('ing')) keywords.add(w.slice(0, -3));
      if (w.endsWith('s') && w.length > 3) keywords.add(w.slice(0, -1));
    }
    const keywordList = Array.from(keywords).filter((k) => k.length >= 3);

    if (!searchIndex.has(analysis.scanId)) {
      const indexedFiles = await mapWithConcurrency(analysis.files, 16, async (file) => {
        const fullPath = path.resolve(resolved.rootDirectory, file.path);
        if (!isPathInside(resolved.rootDirectory, fullPath)) {
          return { path: file.path, content: '', symbols: file.symbols };
        }
        try {
          const content = await readFile(fullPath, 'utf8');
          return { path: file.path, content, symbols: file.symbols };
        } catch {
          return { path: file.path, content: '', symbols: file.symbols };
        }
      });
      searchIndex.set(analysis.scanId, indexedFiles);
    }

    const { citations: matchedCitations, matchedSymbols } = searchIndex.queryCitations(
      analysis.scanId,
      keywordList
    );

    let answer = '';
    if (matchedCitations.length > 0) {
      const primaryCitation = matchedCitations[0];
      answer = `Based on static analysis of \`${resolved.repository}\`, relevant behavior was identified in \`${primaryCitation.filePath}\`${
        primaryCitation.symbolName ? ` around symbol \`${primaryCitation.symbolName}\`` : ''
      } (lines ${primaryCitation.startLine}-${primaryCitation.endLine}). ${
        matchedSymbols.length > 1
          ? `Related symbols participating in this flow include: ${matchedSymbols.slice(0, 4).map((s) => `\`${s}\``).join(', ')}.`
          : ''
      }`;
    } else {
      // General repository structural summary fallback
      answer = `Inspected repository \`${resolved.repository}\` across ${analysis.totalFiles} source files. No direct symbol matches were found for the query keywords (${keywordList.join(', ')}).`;
    }

    const response: AssistantQueryResponse = {
      answer,
      citations: matchedCitations,
      confidence: matchedCitations.length > 0 ? 'observed' : 'uncertain',
      caveats: [
        'Static analysis resolved symbols and imports using Tree-sitter AST syntax.',
        'Dynamic runtime dispatch, environment-based hooks, and eval are not statically inferred.',
      ],
    };

    res.status(200).json(response);
  } catch (error) {
    console.error('Q&A analysis failed:', error);
    res.status(500).json({ error: 'Failed to process Q&A query' });
  }
});

// POST /api/repositories/:id/impact-analysis (Dynamic Change-Impact Analysis)
analysisRouter.post('/:id/impact-analysis', analysisLimiter, async (req: Request, res: Response) => {
  try {
    const resolved = await resolveRepositoryByParam(req.params.id as string);

    if ('error' in resolved) {
      res.status(resolved.status).json({ error: resolved.error });
      return;
    }

    const diffText = (req.body?.diffText as string) || '';
    const specifiedFile = (req.body?.file as string) || '';

    // Determine target files to analyze
    const changedFiles = specifiedFile.trim()
      ? [specifiedFile.trim()]
      : extractChangedFilesFromDiff(diffText);

    if (changedFiles.length === 0) {
      res.status(400).json({
        error: 'A target file path in "file" or a valid unified git diff in "diffText" is required.',
      });
      return;
    }

    const analysis = await getOrAnalyzeRepository(resolved.rootDirectory, resolved.repository);
    const impactResult = analyzeMultiFileChangeImpact(analysis.graph, changedFiles);

    if (!impactResult.success) {
      res.status(404).json({ error: impactResult.error });
      return;
    }

    const changedSet = new Set(
      changedFiles.map((f) => f.replace(/\\/g, '/').replace(/^\.\/+/, ''))
    );
    const changedSymbols: IndexedSymbol[] = [];
    for (const fileObj of analysis.files) {
      if (!changedSet.has(fileObj.path)) continue;
      for (const s of fileObj.symbols) {
        changedSymbols.push({
          id: `sym:${fileObj.path}:${s.name}:${s.kind}:${s.startLine}`,
          fileId: fileObj.path,
          revisionId: 'HEAD',
          name: s.name,
          qualifiedName: `${fileObj.path}::${s.name}`,
          kind: mapCodeSymbolKind(s.kind),
          span: { startLine: s.startLine, startColumn: 0, endLine: s.endLine, endColumn: 0 },
          isExported: s.isExported ?? false,
        });
      }
    }

    const findings: ImpactFinding[] = impactResult.report.impactedFiles.map((f, idx) => {
      const isTest = isTestFile(f.path);
      const isDirect = f.relationship === 'direct';
      const isTypeOnly = Boolean(f.isTypeOnly);
      const rootChangedFile = f.dependencyChain[0] ?? changedFiles[0];

      const priority: ImpactFinding['priority'] = isTypeOnly
        ? isDirect
          ? 'medium'
          : 'needs_inspection'
        : isDirect
          ? 'high'
          : 'medium';

      return {
        id: `finding-${idx + 1}`,
        targetSymbolId: `file:${f.path}`,
        targetSymbolName: f.path.split('/').pop() || f.path,
        targetFilePath: f.path,
        priority,
        confidenceLabel: isDirect && !isTypeOnly ? 'observed' : 'likely',
        dependencyPath: f.dependencyChain,
        rationale: isDirect
          ? `Direct consumer importing "${rootChangedFile}" at line ${f.importLine}${isTypeOnly ? ' (type-only import)' : ''}`
          : `Transitive dependent (distance: ${f.distance}) via path: ${f.dependencyChain.join(' ➔ ')}${isTypeOnly ? ' (type-only)' : ''}`,
        suggestedTests: isTest
          ? [
              {
                symbolId: `file:${f.path}`,
                name: f.path.split('/').pop() || f.path,
                filePath: f.path,
                isConfirmed: true,
              },
            ]
          : [],
      };
    });

    const highCount = findings.filter((f) => f.priority === 'high').length;
    const medCount = findings.filter((f) => f.priority === 'medium').length;
    const needsInspectionCount = findings.filter((f) => f.priority === 'needs_inspection').length;

    const report: ImpactAnalysisReport = {
      id: `analysis-${Date.now()}`,
      repositoryId: resolved.repository,
      baseRevisionSha: (req.body?.baseRevisionSha as string) || 'HEAD~1',
      targetRevisionSha: 'HEAD',
      createdAt: new Date().toISOString(),
      summary: {
        totalChangedFiles: changedFiles.length,
        totalChangedSymbols: changedSymbols.length,
        highImpactCount: highCount,
        mediumImpactCount: medCount,
        needsInspectionCount,
      },
      changedSymbols,
      findings,
      limitations: [
        'Breadth-first search traverses static import statements extracted by Tree-sitter.',
        'Dynamic imports using variables or runtime reflection are not included.',
      ],
    };

    res.status(200).json(report);
  } catch (error) {
    console.error('Impact analysis failed:', error);
    res.status(500).json({ error: 'Failed to execute change-impact analysis' });
  }
});

/**
 * POST /api/repositories/:id/impact-reports
 * Persists a ChangeImpactReport snapshot in the AnalysisStore
 * (interface hook for PostgreSQL analyses + impact_findings).
 */
analysisRouter.post('/:id/impact-reports', async (req: Request, res: Response) => {
  try {
    const resolved = await resolveRepositoryByParam(req.params.id as string);
    if ('error' in resolved) {
      res.status(resolved.status).json({ error: resolved.error });
      return;
    }

    const body = req.body as {
      report?: SavedImpactReport['report'];
    };

    if (!body?.report || typeof body.report.changedFile !== 'string') {
      res.status(400).json({
        error: 'Request body must include a valid "report" object with "changedFile".',
      });
      return;
    }

    const saved: SavedImpactReport = {
      id: `impact-${crypto.randomUUID().slice(0, 8)}`,
      repositoryId: resolved.repository,
      repositoryName: resolved.repository,
      createdAt: new Date().toISOString(),
      report: body.report,
    };

    snapshotStore.saveImpactReport(saved);
    res.status(201).json(saved);
  } catch (error) {
    console.error('Failed to save impact report:', error);
    res.status(500).json({ error: 'Failed to save impact report' });
  }
});

/**
 * GET /api/repositories/:id/impact-reports
 * Lists saved impact reports for a repository.
 */
analysisRouter.get('/:id/impact-reports', async (req: Request, res: Response) => {
  try {
    const resolved = await resolveRepositoryByParam(req.params.id as string);
    if ('error' in resolved) {
      res.status(resolved.status).json({ error: resolved.error });
      return;
    }

    const reports = snapshotStore.listImpactReports(resolved.repository);
    res.status(200).json({
      repository: resolved.repository,
      reports,
    });
  } catch (error) {
    console.error('Failed to list impact reports:', error);
    res.status(500).json({ error: 'Failed to list saved impact reports' });
  }
});

/**
 * GET /api/repositories/:id/diagnostics
 * Returns circular dependency cycles, orphan/dead modules, and hub centrality metrics.
 */
analysisRouter.get('/:id/diagnostics', async (req: Request, res: Response) => {
  try {
    const resolved = await resolveRepositoryByParam(req.params.id as string);
    if ('error' in resolved) {
      res.status(resolved.status).json({ error: resolved.error });
      return;
    }

    const analysis = await getOrAnalyzeRepository(resolved.rootDirectory, resolved.repository);
    const diagnostics = analyzeGraphDiagnostics(analysis.graph);

    res.status(200).json({
      repository: resolved.repository,
      scanId: analysis.scanId,
      ...diagnostics,
    });
  } catch (error) {
    console.error('Graph diagnostics failed:', error);
    res.status(500).json({ error: 'Failed to compute graph diagnostics' });
  }
});

/**
 * POST /api/repositories/:id/context
 * Returns a token-budgeted, citation-grounded context pack for AI coding agents.
 */
analysisRouter.post('/:id/context', analysisLimiter, async (req: Request, res: Response) => {
  try {
    const resolved = await resolveRepositoryByParam(req.params.id as string);
    if ('error' in resolved) {
      res.status(resolved.status).json({ error: resolved.error });
      return;
    }

    const analysis = await getOrAnalyzeRepository(resolved.rootDirectory, resolved.repository);
    const { filePath, query, tokenBudget } = (req.body ?? {}) as {
      filePath?: string;
      query?: string;
      tokenBudget?: number;
    };

    const pack = buildAgentContextPack(analysis, { filePath, query, tokenBudget });
    res.status(200).json(pack);
  } catch (error) {
    console.error('Context pack generation failed:', error);
    res.status(500).json({ error: 'Failed to generate agent context pack' });
  }
});
