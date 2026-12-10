import { Router, Request, Response } from 'express';
import crypto from 'node:crypto';
import type { Repository, RepositoryRevision } from '@repograph/shared-types';
import { resolveRepository } from '../services/workspaceResolver.js';
import { scanRepository } from '../services/repositoryScanner.js';
import { analyzeRepository, getOrAnalyzeRepository } from '../services/repositoryAnalyzer.js';
import { analyzeChangeImpact } from '../services/impactAnalyzer.js';
import { snapshotStore } from '../services/snapshotStore.js';
import { cloneRemoteRepository, RemoteRepoError } from '../services/remoteRepoService.js';
import { loadRootIgnoreMatcher } from '../services/ignoreMatcher.js';

import { isPathInside } from '../services/workspaceResolver.js';
import { config, shouldAllowServerToken } from '../config/index.js';
import { createRateLimiter } from '../middleware/rateLimiter.js';
import { readFile, stat, realpath } from 'node:fs/promises';
import path from 'node:path';

export const repositoriesRouter = Router();

const analyzeLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 30,
  keyPrefix: 'repo-analyze',
});

const cloneLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 10,
  keyPrefix: 'repo-clone',
});

const readLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 60,
  keyPrefix: 'repo-read',
});

export const MAX_REGISTERED_REPOSITORIES = 500;
const MAX_REVISIONS_PER_REPO = 50;
const REPO_NAME_REGEX = /^[A-Za-z0-9_.\-/\s]+$/;

// Storage for dynamically registered repositories
const registeredRepositories: Map<string, Repository> = new Map([
  [
    'repo-sample-01',
    {
      id: 'repo-sample-01',
      name: 'RepoGraph',
      provider: 'local',
      remoteUrl: '',
      defaultBranch: 'main',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  ],
]);

const registeredRevisions: Map<string, RepositoryRevision[]> = new Map();

function saveRegisteredRepository(repo: Repository): boolean {
  if (!registeredRepositories.has(repo.id) && registeredRepositories.size >= MAX_REGISTERED_REPOSITORIES) {
    return false;
  }
  registeredRepositories.set(repo.id, repo);
  return true;
}

export function clearRegisteredRepositoriesForTest(): void {
  for (const key of Array.from(registeredRepositories.keys())) {
    if (key !== 'repo-sample-01') {
      registeredRepositories.delete(key);
    }
  }
  for (const key of Array.from(registeredRevisions.keys())) {
    if (key !== 'repo-sample-01') {
      registeredRevisions.delete(key);
    }
  }
}

export function getRegisteredCountsForTest(): { repositories: number; revisions: number } {
  return {
    repositories: registeredRepositories.size,
    revisions: registeredRevisions.size,
  };
}

function appendRegisteredRevision(repoId: string, revision: RepositoryRevision): void {
  const existing = registeredRevisions.get(repoId) || [];
  registeredRevisions.set(repoId, [revision, ...existing].slice(0, MAX_REVISIONS_PER_REPO));
}

function handleRepositoryError(
  error: unknown,
  res: Response,
  operation: string
): void {
  if (error instanceof RemoteRepoError) {
    res.status(error.statusCode).json({
      error: error.message,
    });
    return;
  }

  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'ENOENT'
  ) {
    res.status(404).json({
      error: 'Repository path not found.',
    });
    return;
  }

  console.error(`${operation} failed:`, error);

  res.status(500).json({
    error: `${operation} failed.`,
  });
}

// GET /api/repositories (Lists all available local & registered repositories)
repositoriesRouter.get('/', async (_req: Request, res: Response) => {
  try {
    const list: Repository[] = Array.from(registeredRepositories.values()).filter(
      (repo) => !(config.isServerless && repo.id === 'repo-sample-01')
    );

    // Also check if RepoGraph itself is available in workspace (non-serverless only)
    if (!config.isServerless) {
      const defaultResolution = await resolveRepository('RepoGraph');
      if (!('error' in defaultResolution)) {
        if (!list.some((r) => r.name === defaultResolution.repository)) {
          list.unshift({
            id: 'repo-repograph',
            name: defaultResolution.repository,
            provider: 'local',
            defaultBranch: 'main',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
        }
      }
    }

    res.status(200).json({
      repositories: list,
      total: list.length,
    });
  } catch {
    res.status(500).json({ error: 'Failed to list repositories' });
  }
});

// POST /api/repositories
repositoriesRouter.post('/', (req: Request, res: Response) => {
  try {
    const {
      name,
      remoteUrl,
      provider = 'github',
      defaultBranch = 'main',
    } = (req.body ?? {}) as Record<string, unknown>;

    if (typeof name !== 'string' || name.trim().length === 0) {
      res.status(400).json({ error: 'Repository name is required' });
      return;
    }

    const trimmedName = name.trim();
    if (trimmedName.length > 120 || !REPO_NAME_REGEX.test(trimmedName)) {
      res.status(400).json({ error: 'Repository name must be 1-120 safe characters.' });
      return;
    }

    if (remoteUrl !== undefined && typeof remoteUrl !== 'string') {
      res.status(400).json({ error: 'Invalid remoteUrl' });
      return;
    }

    const trimmedRemoteUrl = typeof remoteUrl === 'string' ? remoteUrl.trim() : undefined;
    if (trimmedRemoteUrl && trimmedRemoteUrl.length > 512) {
      res.status(400).json({ error: 'remoteUrl must be at most 512 characters.' });
      return;
    }
    if (trimmedRemoteUrl) {
      try {
        const parsedUrl = new URL(trimmedRemoteUrl);
        if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
          res.status(400).json({ error: 'remoteUrl must use http or https.' });
          return;
        }
      } catch {
        res.status(400).json({ error: 'Invalid remoteUrl format.' });
        return;
      }
    }

    const validProviders = ['github', 'gitlab', 'bitbucket', 'local'] as const;
    const normalizedProvider =
      typeof provider === 'string' && (validProviders as readonly string[]).includes(provider)
        ? (provider as Repository['provider'])
        : 'github';

    const normalizedBranch =
      typeof defaultBranch === 'string' && defaultBranch.trim().length > 0
        ? defaultBranch.trim().slice(0, 128)
        : 'main';

    const id = `repo-${crypto.randomUUID()}`;
    const newRepo: Repository = {
      id,
      name: trimmedName,
      remoteUrl: trimmedRemoteUrl,
      provider: normalizedProvider,
      defaultBranch: normalizedBranch,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    if (!saveRegisteredRepository(newRepo)) {
      res.status(429).json({
        error: `Repository registry capacity limit (${MAX_REGISTERED_REPOSITORIES}) reached.`,
      });
      return;
    }
    appendRegisteredRevision(id, {
      id: `rev-${crypto.randomUUID()}`,
      repositoryId: id,
      commitSha: 'HEAD',
      branch: normalizedBranch,
      status: 'ready',
      progressPercent: 100,
      totalFiles: 0,
      totalSymbols: 0,
      totalEdges: 0,
    });

    res.status(201).json(newRepo);
  } catch (error) {
    handleRepositoryError(error, res, 'Register repository');
  }
});

// POST /api/repositories/scan (Disk Scanner)
repositoriesRouter.post('/scan', analyzeLimiter, async (req: Request, res: Response) => {
  try {
    const resolved = await resolveRepository(req.body?.path);

    if ('error' in resolved) {
      res.status(resolved.status).json({
        error: resolved.error,
      });
      return;
    }

    const files = await scanRepository(resolved.rootDirectory);

    res.status(200).json({
      repository: resolved.repository,
      totalFiles: files.length,
      files,
    });
  } catch (error) {
    handleRepositoryError(error, res, 'Repository scan');
  }
});

// POST /api/repositories/analyze (AST + Dependency Graph Generator)
repositoriesRouter.post('/analyze', analyzeLimiter, async (req: Request, res: Response) => {
  try {
    const resolved = await resolveRepository(req.body?.path);

    if ('error' in resolved) {
      res.status(resolved.status).json({
        error: resolved.error,
      });
      return;
    }

    const analysis = await getOrAnalyzeRepository(
      resolved.rootDirectory,
      resolved.repository,
      {
        workspacePackages: 'workspacePackages' in resolved ? resolved.workspacePackages : undefined,
        commitSha: 'commitSha' in resolved ? resolved.commitSha : undefined,
        branch: 'branch' in resolved ? resolved.branch : undefined,
      }
    );

    res.status(200).json(analysis);
  } catch (error) {
    handleRepositoryError(error, res, 'Repository analysis');
  }
});

// POST /api/repositories/clone-analyze (Hardened Remote GitHub Clone + AST Analysis)
repositoriesRouter.post('/clone-analyze', cloneLimiter, async (req: Request, res: Response) => {
  try {
    const cloned = await cloneRemoteRepository(req.body?.url, {
      allowPrivateToken: shouldAllowServerToken({
        isAuthenticatedCaller: Boolean(res.locals.isAuthenticatedCaller),
        hasApiKey: Boolean(config.apiKey),
        allowServerTokenForAll: config.allowServerTokenForAll,
        isServerless: config.isServerless,
      }),
    });
    const resolved = await resolveRepository(cloned.id);

    if ('error' in resolved) {
      res.status(resolved.status).json({ error: resolved.error });
      return;
    }

    const analysis = await getOrAnalyzeRepository(
      resolved.rootDirectory,
      cloned.repoName,
      {
        repositoryId: cloned.id,
        workspacePackages: 'workspacePackages' in resolved ? resolved.workspacePackages : undefined,
        commitSha: 'commitSha' in resolved ? resolved.commitSha : undefined,
        branch: 'branch' in resolved ? resolved.branch : undefined,
        skippedSymlinks: cloned.skippedSymlinks,
      }
    );

    const nowIso = new Date().toISOString();
    const existingRepo = registeredRepositories.get(cloned.id);
    const defaultBranch = ('branch' in resolved && resolved.branch) ? resolved.branch : 'main';

    const savedRepo = saveRegisteredRepository({
      id: cloned.id,
      name: cloned.repoName,
      provider: 'github',
      remoteUrl: cloned.canonicalUrl,
      defaultBranch,
      createdAt: existingRepo?.createdAt || nowIso,
      updatedAt: nowIso,
    });

    if (savedRepo) {
      registeredRevisions.set(cloned.id, [
        {
          id: `rev-${crypto.randomUUID()}`,
          repositoryId: cloned.id,
          commitSha: ('commitSha' in resolved && resolved.commitSha) ? resolved.commitSha : 'HEAD',
          branch: defaultBranch,
          status: 'ready',
          progressPercent: 100,
          indexedAt: nowIso,
          totalFiles: analysis.totalFiles,
          totalSymbols: analysis.summary.totalSymbols,
          totalEdges: analysis.summary.totalEdges,
        },
      ]);
    }

    res.status(200).json({
      ...analysis,
      repositoryId: cloned.id,
      remoteUrl: cloned.canonicalUrl,
    });
  } catch (error) {
    handleRepositoryError(error, res, 'Remote repository clone');
  }
});

// POST /api/repositories/impact (Change-Impact Graph Traversal)
repositoriesRouter.post('/impact', analyzeLimiter, async (req: Request, res: Response) => {
  try {
    const { path: repositoryPath, file: changedFile } = req.body ?? {};

    if (
      typeof changedFile !== 'string' ||
      changedFile.trim().length === 0
    ) {
      res.status(400).json({
        error: 'A file path is required in the "file" field.',
      });
      return;
    }

    const resolved = await resolveRepository(repositoryPath);

    if ('error' in resolved) {
      res.status(resolved.status).json({
        error: resolved.error,
      });
      return;
    }

    const analysis = await getOrAnalyzeRepository(
      resolved.rootDirectory,
      resolved.repository,
      {
        workspacePackages: 'workspacePackages' in resolved ? resolved.workspacePackages : undefined,
        commitSha: 'commitSha' in resolved ? resolved.commitSha : undefined,
        branch: 'branch' in resolved ? resolved.branch : undefined,
      }
    );

    const result = analyzeChangeImpact(analysis.graph, changedFile);

    if (!result.success) {
      res.status(404).json({
        error: result.error,
      });
      return;
    }

    res.status(200).json({
      repository: analysis.repository,
      ...result.report,
    });
  } catch (error) {
    handleRepositoryError(error, res, 'Change-impact analysis');
  }
});

// GET /api/repositories/:id
repositoriesRouter.get('/:id', async (req: Request, res: Response) => {
  const repoId = req.params.id as string;
  let repo = config.isServerless && repoId === 'repo-sample-01'
    ? undefined
    : registeredRepositories.get(repoId);

  // If not in registered map, try to resolve as a directory name
  if (!repo) {
    const resolved = await resolveRepository(repoId);
    if (!('error' in resolved)) {
      repo = {
        id: repoId,
        name: resolved.repository,
        provider: 'local',
        defaultBranch: 'main',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    }
  }

  if (!repo) {
    res.status(404).json({ error: 'Repository not found' });
    return;
  }

  // Retrieve or compute real revision metrics
  let revisions = registeredRevisions.get(repo.id);
  if (!revisions) {
    try {
      const resolved = await resolveRepository(repo.name);
      if (!('error' in resolved)) {
        const files = await scanRepository(resolved.rootDirectory);
        revisions = [
          {
            id: `rev-${crypto.randomUUID()}`,
            repositoryId: repo.id,
            commitSha: 'HEAD',
            branch: repo.defaultBranch,
            status: 'ready',
            progressPercent: 100,
            indexedAt: new Date().toISOString(),
            totalFiles: files.length,
            totalSymbols: 0,
            totalEdges: 0,
          },
        ];
        if (registeredRevisions.has(repo.id) || registeredRevisions.size < MAX_REGISTERED_REPOSITORIES) {
          registeredRevisions.set(repo.id, revisions);
        }
      }
    } catch {
      revisions = [];
    }
  }

  res.status(200).json({
    repository: repo,
    revisions: revisions || [],
  });
});

// POST /api/repositories/:id/index
repositoriesRouter.post('/:id/index', analyzeLimiter, async (req: Request, res: Response) => {
  try {
    const repoId = req.params.id as string;
    const repo = registeredRepositories.get(repoId);

    if (!repo && repoId !== 'repo-sample-01') {
      res.status(404).json({ error: 'Repository not found' });
      return;
    }

    const requestedSha = req.body?.commitSha || 'latest';
    const requestedBranch = req.body?.branch || 'main';

    const targetPath = repo ? repo.name : repoId;
    const resolved = await resolveRepository(targetPath);
    if ('error' in resolved) {
      res.status(resolved.status).json({ error: resolved.error });
      return;
    }

    const analysis = await analyzeRepository(
      resolved.rootDirectory,
      resolved.repository,
      {
        repositoryId: repoId,
        workspacePackages: 'workspacePackages' in resolved ? resolved.workspacePackages : undefined,
        commitSha: requestedSha,
        branch: requestedBranch,
      }
    );

    const newRevision: RepositoryRevision = {
      id: `rev-${crypto.randomUUID()}`,
      repositoryId: repoId,
      commitSha: requestedSha,
      branch: requestedBranch,
      status: 'ready',
      progressPercent: 100,
      indexedAt: new Date().toISOString(),
      totalFiles: analysis.totalFiles,
      totalSymbols: analysis.summary.totalSymbols,
      totalEdges: analysis.summary.totalEdges,
    };

    appendRegisteredRevision(repoId, newRevision);

    res.status(200).json({
      message: 'Indexing completed successfully',
      revision: newRevision,
      summary: analysis.summary,
      ...(analysis.scanId ? { scanId: analysis.scanId } : {}),
    });
  } catch (error) {
    handleRepositoryError(error, res, 'Repository indexing');
  }
});

// GET /api/repositories/:id/snapshots
repositoriesRouter.get('/:id/snapshots', (req: Request, res: Response) => {
  const repoId = req.params.id as string;
  const list = snapshotStore.list(repoId);
  res.status(200).json({
    repositoryId: repoId,
    snapshots: list,
    total: list.length,
  });
});

// GET /api/repositories/:id/snapshots/:scanId
repositoriesRouter.get('/:id/snapshots/:scanId', (req: Request, res: Response) => {
  const { scanId } = req.params;
  const record = snapshotStore.getById(scanId as string);
  if (!record) {
    res.status(404).json({ error: `Snapshot "${scanId}" not found.` });
    return;
  }
  res.status(200).json(record);
});

const BLOCKED_FILE_SEGMENTS = new Set([
  '.git',
  '.env',
  '.npmrc',
  '.docker',
  '.aws',
  '.ssh',
  'node_modules',
]);
const BLOCKED_FILE_PATTERNS = [
  /^\.env(\..+)?$/i,
  /\.(pem|key|p12|pfx|crt|jks|keystore)$/i,
  /^id_(rsa|ed25519|ecdsa)(\..+)?$/i,
  /^(package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/i,
];

// GET /api/repositories/:id/file?path=... (Safe Source File Viewer)
repositoriesRouter.get('/:id/file', readLimiter, async (req: Request, res: Response) => {
  try {
    const repoId = req.params.id as string;
    const requestedPath = req.query.path;

    if (!requestedPath || typeof requestedPath !== 'string' || requestedPath.trim().length === 0) {
      res.status(400).json({ error: 'Query parameter "path" is required.' });
      return;
    }

    if (requestedPath.includes('\0')) {
      res.status(400).json({ error: 'Invalid file path.' });
      return;
    }

    const registered = registeredRepositories.get(repoId);
    const lookupKey = registered
      ? registered.provider === 'github'
        ? registered.id
        : registered.name
      : repoId;
    const resolved = await resolveRepository(lookupKey);
    if ('error' in resolved) {
      res.status(resolved.status).json({ error: resolved.error });
      return;
    }

    const cleanPath = requestedPath.trim();
    if (
      cleanPath.includes(':') ||
      /^[A-Za-z]:[\\/]/.test(cleanPath) ||
      cleanPath.startsWith('\\\\') ||
      cleanPath.startsWith('//')
    ) {
      res.status(403).json({ error: 'Access denied: path escapes repository boundary.' });
      return;
    }

    const candidatePath = path.resolve(resolved.rootDirectory, cleanPath);

    if (!isPathInside(resolved.rootDirectory, candidatePath)) {
      res.status(403).json({ error: 'Access denied: path escapes repository boundary.' });
      return;
    }

    const relPosix = path.relative(resolved.rootDirectory, candidatePath).replace(/\\/g, '/');
    const segments = relPosix.split('/').filter(Boolean);
    const baseName = segments[segments.length - 1] ?? '';

    if (
      segments.some((seg) => BLOCKED_FILE_SEGMENTS.has(seg.toLowerCase())) ||
      BLOCKED_FILE_PATTERNS.some((re) => re.test(baseName))
    ) {
      res.status(403).json({ error: 'Access denied: sensitive or non-previewable file.' });
      return;
    }

    const cachedSnapshot = resolved.commitSha
      ? snapshotStore.getByFingerprint(resolved.rootDirectory, resolved.commitSha)
      : snapshotStore.getLatest(resolved.repository);
    const inSnapshot = Boolean(cachedSnapshot?.files.some((f) => f.path === relPosix));
    if (!inSnapshot) {
      const ignoreMatcher = await loadRootIgnoreMatcher(resolved.rootDirectory);
      if (ignoreMatcher.isIgnored(relPosix, false)) {
        res.status(403).json({ error: 'Access denied: file is excluded by repository ignore rules.' });
        return;
      }
    }

    let fileStats;
    let realCandidatePath: string;
    try {
      realCandidatePath = await realpath(candidatePath);
      fileStats = await stat(realCandidatePath);
    } catch {
      res.status(404).json({ error: `File "${cleanPath}" was not found.` });
      return;
    }

    if (!isPathInside(resolved.rootDirectory, realCandidatePath)) {
      res.status(403).json({ error: 'Access denied: path escapes repository boundary via symlink.' });
      return;
    }

    if (!fileStats.isFile()) {
      res.status(400).json({ error: 'Requested path is not a file.' });
      return;
    }

    const maxPreviewBytes = config.isServerless ? Math.floor(3.5 * 1024 * 1024) : 5 * 1024 * 1024;
    if (fileStats.size > maxPreviewBytes) {
      res.status(413).json({
        error: config.isServerless
          ? 'File is too large to preview in serverless mode (>3.5MB).'
          : 'File is too large to preview (>5MB).',
      });
      return;
    }

    const content = await readFile(realCandidatePath, 'utf8');
    const lines = content.split(/\r?\n/).length;

    res.status(200).json({
      repository: resolved.repository,
      path: cleanPath.replace(/\\/g, '/'),
      content,
      lines,
      sizeBytes: fileStats.size,
      extension: path.extname(candidatePath).toLowerCase(),
    });
  } catch (error) {
    handleRepositoryError(error, res, 'File read');
  }
});
