import { Router, Request, Response } from 'express';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import type {
  SearchResponse,
  SearchMode,
} from '@repograph/shared-types';
import { isPathInside, resolveRepositoryByParam } from '../services/workspaceResolver.js';
import { getOrAnalyzeRepository, mapWithConcurrency } from '../services/repositoryAnalyzer.js';
import { searchIndex } from '../services/searchIndex.js';

export const searchRouter = Router();

// GET /api/repositories/:id/search?q=...&mode=...
searchRouter.get('/:id/search', async (req: Request, res: Response) => {
  const startTime = Date.now();
  try {
    const resolved = await resolveRepositoryByParam(req.params.id as string);

    if ('error' in resolved) {
      res.status(resolved.status).json({ error: resolved.error });
      return;
    }

    const query = ((req.query.q as string) || '').trim();
    const mode = (req.query.mode as SearchMode) || 'hybrid';

    const analysis = await getOrAnalyzeRepository(resolved.rootDirectory, resolved.repository);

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
