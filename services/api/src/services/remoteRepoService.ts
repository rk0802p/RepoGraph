import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { config } from '../config/index.js';

const execFileAsync = promisify(execFile);

export const CLONE_CACHE_ROOT = path.join(os.tmpdir(), 'repograph-clones');
export const DEFAULT_CLONE_TTL_MS = 30 * 60 * 1000; // 30 minutes
export const DEFAULT_MAX_CACHED_CLONES = 10;
export const CLONE_TIMEOUT_MS = 60_000;

const GITHUB_SEGMENT_REGEX = /^[A-Za-z0-9_.-]+$/;
const SHELL_META_REGEX = /[;&|`$(){}<>\n\r\t\0\\'\s"]/;

export class RemoteRepoError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'RemoteRepoError';
    this.statusCode = statusCode;
  }
}

export interface ValidatedGitHubUrl {
  owner: string;
  repo: string;
  repoName: string;
  canonicalUrl: string;
  sanitizedUrl: string;
  hash: string;
  id: string;
}

export interface CachedCloneEntry {
  id: string;
  hash: string;
  owner: string;
  repo: string;
  repoName: string;
  canonicalUrl: string;
  sanitizedUrl: string;
  targetDir: string;
  fileCount: number;
  totalBytes: number;
  createdAt: number;
  lastAccessedAt: number;
}

export interface CloneRemoteOptions {
  ttlMs?: number;
  maxEntries?: number;
  maxRepoSizeMb?: number;
  maxFiles?: number;
  execFileFn?: (
    file: string,
    args: readonly string[],
    options: { timeout: number; maxBuffer: number; env: NodeJS.ProcessEnv }
  ) => Promise<{ stdout: string; stderr: string }>;
}

const cloneCache = new Map<string, CachedCloneEntry>();
const cloneById = new Map<string, CachedCloneEntry>();
const inFlightClones = new Map<string, Promise<CachedCloneEntry>>();

/**
 * Strictly validates that a URL is an HTTPS GitHub repository URL:
 *   https://github.com/<owner>/<repo>(.git)?
 * Rejects file://, ssh://, git://, http://, localhost, private IPs,
 * credentials, custom ports, query strings, fragments, and shell metacharacters.
 */
export function validateGitHubRepoUrl(rawUrl: unknown): ValidatedGitHubUrl {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    throw new RemoteRepoError('A GitHub repository URL is required in the "url" field.', 400);
  }

  const trimmed = rawUrl.trim();

  if (SHELL_META_REGEX.test(trimmed)) {
    throw new RemoteRepoError('Repository URL contains disallowed characters.', 400);
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new RemoteRepoError('Invalid repository URL format.', 400);
  }

  if (parsed.protocol !== 'https:') {
    throw new RemoteRepoError(
      'Only HTTPS GitHub repository URLs (https://github.com/<owner>/<repo>) are allowed.',
      403
    );
  }

  if (parsed.username || parsed.password || parsed.port) {
    throw new RemoteRepoError(
      'Repository URL must not contain credentials or a custom port.',
      400
    );
  }

  if (parsed.hostname.toLowerCase() !== 'github.com') {
    throw new RemoteRepoError(
      'Only github.com repositories are allowed; local, private, and external hosts are blocked.',
      403
    );
  }

  if (parsed.search || parsed.hash) {
    throw new RemoteRepoError(
      'Repository URL must not contain query parameters or fragments.',
      400
    );
  }

  const pathname = parsed.pathname.replace(/^\/+/, '');
  const segments = pathname.split('/');
  if (segments.length !== 2) {
    throw new RemoteRepoError(
      'Repository URL must match https://github.com/<owner>/<repo>.',
      400
    );
  }

  const [owner, rawRepo] = segments;
  const repo = rawRepo.endsWith('.git') ? rawRepo.slice(0, -4) : rawRepo;

  if (
    !owner ||
    !repo ||
    owner === '.' ||
    owner === '..' ||
    repo === '.' ||
    repo === '..' ||
    !GITHUB_SEGMENT_REGEX.test(owner) ||
    !GITHUB_SEGMENT_REGEX.test(repo)
  ) {
    throw new RemoteRepoError(
      'Invalid GitHub owner or repository name in URL.',
      400
    );
  }

  const canonicalUrl = `https://github.com/${owner}/${repo}`;
  const sanitizedUrl = `${canonicalUrl}.git`;
  const repoName = `${owner}/${repo}`;
  const hash = crypto
    .createHash('sha256')
    .update(`${owner.toLowerCase()}/${repo.toLowerCase()}`)
    .digest('hex')
    .slice(0, 16);

  return {
    owner,
    repo,
    repoName,
    canonicalUrl,
    sanitizedUrl,
    hash,
    id: `repo-gh-${hash}`,
  };
}

/**
 * Measures total disk size (all files) and source file count (excluding .git)
 * inside a cloned directory.
 */
async function measureDirectoryStats(
  rootDir: string
): Promise<{ totalBytes: number; fileCount: number }> {
  let totalBytes = 0;
  let fileCount = 0;

  async function walk(currentDir: string, insideGitDir: boolean): Promise<void> {
    const entries = await readdir(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) {
        continue;
      }
      const fullPath = path.join(currentDir, entry.name);
      const isGit = insideGitDir || entry.name === '.git';
      if (entry.isDirectory()) {
        await walk(fullPath, isGit);
      } else if (entry.isFile()) {
        const info = await stat(fullPath);
        totalBytes += info.size;
        if (!isGit) {
          fileCount += 1;
        }
      }
    }
  }

  await walk(rootDir, false);
  return { totalBytes, fileCount };
}

/**
 * Evicts expired (TTL) and least-recently-used (LRU) clones from the cache
 * and removes their directories from disk.
 */
export async function evictStaleClones(
  ttlMs: number = DEFAULT_CLONE_TTL_MS,
  maxEntries: number = DEFAULT_MAX_CACHED_CLONES
): Promise<void> {
  const now = Date.now();
  const toDelete: CachedCloneEntry[] = [];

  for (const [hash, entry] of cloneCache.entries()) {
    if (now - entry.lastAccessedAt > ttlMs || !existsSync(entry.targetDir)) {
      cloneCache.delete(hash);
      cloneById.delete(entry.id);
      toDelete.push(entry);
    }
  }

  while (cloneCache.size > maxEntries) {
    const oldestKey = cloneCache.keys().next().value;
    if (!oldestKey) break;
    const oldestEntry = cloneCache.get(oldestKey);
    cloneCache.delete(oldestKey);
    if (oldestEntry) {
      cloneById.delete(oldestEntry.id);
      toDelete.push(oldestEntry);
    }
  }

  await Promise.all(
    toDelete.map((entry) =>
      rm(entry.targetDir, { recursive: true, force: true }).catch(() => undefined)
    )
  );
}

/**
 * Looks up a cached cloned repository by its registered ID or `owner/repo` name.
 */
export function getClonedRepositoryById(idOrName: string): CachedCloneEntry | undefined {
  const byId = cloneById.get(idOrName);
  if (byId && existsSync(byId.targetDir)) {
    byId.lastAccessedAt = Date.now();
    // Refresh LRU order
    cloneCache.delete(byId.hash);
    cloneCache.set(byId.hash, byId);
    return byId;
  }

  const normalized = idOrName.toLowerCase();
  for (const entry of cloneCache.values()) {
    if (entry.repoName.toLowerCase() === normalized && existsSync(entry.targetDir)) {
      entry.lastAccessedAt = Date.now();
      cloneCache.delete(entry.hash);
      cloneCache.set(entry.hash, entry);
      return entry;
    }
  }

  return undefined;
}

/**
 * Clears all cached clones from memory and disk (used primarily in tests).
 */
export async function clearCloneCache(): Promise<void> {
  const entries = Array.from(cloneCache.values());
  cloneCache.clear();
  cloneById.clear();
  await Promise.all(
    entries.map((entry) =>
      rm(entry.targetDir, { recursive: true, force: true }).catch(() => undefined)
    )
  );
}

/**
 * Validates a GitHub URL, reuses an active cached clone if fresh, or performs a
 * hardened shallow clone via `execFile` (no shell interpolation) and enforces
 * `MAX_REPO_SIZE_MB` and `MAX_FILE_COUNT`.
 */
export async function cloneRemoteRepository(
  rawUrl: unknown,
  options: CloneRemoteOptions = {}
): Promise<CachedCloneEntry> {
  const validated = validateGitHubRepoUrl(rawUrl);
  const ttlMs = options.ttlMs ?? DEFAULT_CLONE_TTL_MS;
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_CACHED_CLONES;
  const maxRepoSizeMb = options.maxRepoSizeMb ?? config.limits.maxRepoSizeMb;
  const maxFiles = options.maxFiles ?? config.limits.maxFiles;
  const runExecFile = options.execFileFn ?? execFileAsync;

  await evictStaleClones(ttlMs, maxEntries);

  const existing = cloneCache.get(validated.hash);
  if (existing && existsSync(existing.targetDir)) {
    existing.lastAccessedAt = Date.now();
    cloneCache.delete(validated.hash);
    cloneCache.set(validated.hash, existing);
    return existing;
  }

  const inflight = inFlightClones.get(validated.hash);
  if (inflight) {
    return inflight;
  }

  const clonePromise = (async (): Promise<CachedCloneEntry> => {
    await mkdir(CLONE_CACHE_ROOT, { recursive: true });
    const targetDir = path.join(CLONE_CACHE_ROOT, validated.hash);

    // Ensure clean target directory before cloning
    await rm(targetDir, { recursive: true, force: true });

    try {
      await runExecFile(
        'git',
        [
          'clone',
          '--depth=1',
          '--single-branch',
          '--no-tags',
          '-c',
          'core.symlinks=false',
          '--filter=blob:limit=2m',
          '--',
          validated.sanitizedUrl,
          targetDir,
        ],
        {
          timeout: CLONE_TIMEOUT_MS,
          maxBuffer: 10 * 1024 * 1024,
          env: {
            ...process.env,
            GIT_TERMINAL_PROMPT: '0',
          },
        }
      );
    } catch (err: unknown) {
      await rm(targetDir, { recursive: true, force: true }).catch(() => undefined);

      const errObj = err as { killed?: boolean; code?: string | number; stderr?: string; message?: string };
      if (errObj.killed || errObj.code === 'ETIMEDOUT') {
        throw new RemoteRepoError('Git clone timed out after 60 seconds.', 504);
      }

      const stderr = typeof errObj.stderr === 'string' ? errObj.stderr.toLowerCase() : '';
      if (stderr.includes('not found') || stderr.includes('repository') && stderr.includes('not found')) {
        throw new RemoteRepoError(`GitHub repository "${validated.repoName}" was not found or is private.`, 404);
      }

      throw new RemoteRepoError(
        `Failed to clone GitHub repository "${validated.repoName}". Ensure it is a public repository.`,
        502
      );
    }

    const { totalBytes, fileCount } = await measureDirectoryStats(targetDir);
    const maxBytes = maxRepoSizeMb * 1024 * 1024;

    if (totalBytes > maxBytes || fileCount > maxFiles) {
      await rm(targetDir, { recursive: true, force: true }).catch(() => undefined);
      throw new RemoteRepoError(
        `Repository "${validated.repoName}" exceeds configured safety limits (${fileCount} files / ${(totalBytes / (1024 * 1024)).toFixed(1)} MB; max ${maxFiles} files / ${maxRepoSizeMb} MB).`,
        413
      );
    }

    const now = Date.now();
    const entry: CachedCloneEntry = {
      id: validated.id,
      hash: validated.hash,
      owner: validated.owner,
      repo: validated.repo,
      repoName: validated.repoName,
      canonicalUrl: validated.canonicalUrl,
      sanitizedUrl: validated.sanitizedUrl,
      targetDir,
      fileCount,
      totalBytes,
      createdAt: now,
      lastAccessedAt: now,
    };

    cloneCache.set(validated.hash, entry);
    cloneById.set(entry.id, entry);
    await evictStaleClones(ttlMs, maxEntries);

    return entry;
  })();

  inFlightClones.set(validated.hash, clonePromise);
  try {
    return await clonePromise;
  } finally {
    inFlightClones.delete(validated.hash);
  }
}
