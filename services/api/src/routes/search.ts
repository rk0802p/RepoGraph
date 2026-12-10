import { Router, Request, Response } from 'express';
import type {
  SearchResponse,
} from '@repograph/shared-types';
import { resolveRepositoryByParam } from '../services/workspaceResolver.js';
import { getOrAnalyzeRepository } from '../services/repositoryAnalyzer.js';
import { ensureSearchIndex, searchIndex } from '../services/searchIndex.js';
import { createRateLimiter } from '../middleware/rateLimiter.js';

export const searchRouter = Router();

const searchLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 60,
  keyPrefix: 'search',
});

// GET /api/repositories/:id/search?q=...&mode=...
searchRouter.get('/:id/search', searchLimiter, async (req: Request, res: Response) => {
  const startTime = Date.now();
  try {
    const resolved = await resolveRepositoryByParam(req.params.id as string);

    if ('error' in resolved) {
      res.status(resolved.status).json({ error: resolved.error });
      return;
    }

    const query = ((req.query.q as string) || '').trim();
    const rawMode = req.query.mode as string | undefined;
    if (rawMode !== undefined && rawMode !== '' && rawMode !== 'lexical') {
      res.status(400).json({
        error: `Unsupported search mode "${rawMode}". Only "lexical" search is supported.`,
      });
      return;
    }
    const mode = 'lexical' as const;

    const analysis = await getOrAnalyzeRepository(resolved.rootDirectory, resolved.repository, {
      workspacePackages: resolved.workspacePackages,
      commitSha: resolved.commitSha,
      branch: resolved.branch,
    });
    await ensureSearchIndex(resolved.rootDirectory, analysis.scanId, analysis.files);

    const { results, totalMatches } = searchIndex.search(analysis.scanId, query, 50);

    const response: SearchResponse = {
      results,
      totalMatches,
      executionTimeMs: Date.now() - startTime,
      modeUsed: mode,
    };

    res.status(200).json(response);
  } catch (error) {
    console.error('Search failed:', error);
    res.status(500).json({ error: 'Search failed' });
  }
});
