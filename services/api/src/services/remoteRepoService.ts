import crypto from 'node:crypto';
import { createWriteStream, existsSync, readFileSync } from 'node:fs';
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { createGunzip } from 'node:zlib';
import tar from 'tar-stream';
import { validateGitHubRepoUrlInput } from '@repograph/shared-types';
import { config } from '../config/index.js';
import { isPathInside } from './workspaceResolver.js';

export const CLONE_CACHE_ROOT = path.join(os.tmpdir(), 'repograph-clones');
export const DEFAULT_CLONE_TTL_MS = 30 * 60 * 1000; // 30 minutes
export const DEFAULT_MAX_CACHED_CLONES = 10;
export const CLONE_TIMEOUT_MS = 30_000;
export const CLONE_META_FILENAME = '.repograph-meta.json';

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
  skippedSymlinks?: number;
  createdAt: number;
  lastAccessedAt: number;
}

export interface CloneRemoteOptions {
  ttlMs?: number;
  maxEntries?: number;
  maxRepoSizeMb?: number;
  maxFiles?: number;
  allowPrivateToken?: boolean;
  fetchFn?: typeof fetch;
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
  const result = validateGitHubRepoUrlInput(rawUrl);
  if (!result.ok) {
    throw new RemoteRepoError(result.error, result.statusCode);
  }

  const { owner, repo, canonicalUrl, sanitizedUrl } = result;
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

function computeRepoHash(owner: string, repo: string): string {
  return crypto
    .createHash('sha256')
    .update(`${owner.toLowerCase()}/${repo.toLowerCase()}`)
    .digest('hex')
    .slice(0, 16);
}

function rehydrateCloneEntry(idOrName: string): CachedCloneEntry | undefined {
  let candidateHash: string | null = null;
  if (idOrName.startsWith('repo-gh-')) {
    const suffix = idOrName.slice('repo-gh-'.length);
    if (/^[a-f0-9]{16}$/i.test(suffix)) {
      candidateHash = suffix.toLowerCase();
    }
  } else if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(idOrName)) {
    const [owner, repo] = idOrName.split('/');
    candidateHash = computeRepoHash(owner, repo);
  }

  if (!candidateHash) {
    return undefined;
  }

  const targetDir = path.join(CLONE_CACHE_ROOT, candidateHash);
  const metaPath = path.join(targetDir, CLONE_META_FILENAME);
  if (!existsSync(targetDir) || !existsSync(metaPath)) {
    return undefined;
  }

  try {
    const raw = readFileSync(metaPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<CachedCloneEntry>;
    if (
      typeof parsed.id !== 'string' ||
      typeof parsed.hash !== 'string' ||
      typeof parsed.owner !== 'string' ||
      typeof parsed.repo !== 'string' ||
      typeof parsed.repoName !== 'string'
    ) {
      return undefined;
    }

    const entry: CachedCloneEntry = {
      id: parsed.id,
      hash: parsed.hash,
      owner: parsed.owner,
      repo: parsed.repo,
      repoName: parsed.repoName,
      canonicalUrl: parsed.canonicalUrl ?? `https://github.com/${parsed.owner}/${parsed.repo}`,
      sanitizedUrl: parsed.sanitizedUrl ?? `https://github.com/${parsed.owner}/${parsed.repo}.git`,
      targetDir,
      fileCount: typeof parsed.fileCount === 'number' ? parsed.fileCount : 0,
      totalBytes: typeof parsed.totalBytes === 'number' ? parsed.totalBytes : 0,
      createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : Date.now(),
      lastAccessedAt: Date.now(),
    };

    cloneCache.set(entry.hash, entry);
    cloneById.set(entry.id, entry);
    return entry;
  } catch {
    return undefined;
  }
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

  return rehydrateCloneEntry(idOrName);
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
 * Sweeps orphaned clone directories left on disk from previous process lifetimes.
 */
export async function sweepOrphanedCloneDirs(
  ttlMs: number = DEFAULT_CLONE_TTL_MS,
  cacheRoot: string = CLONE_CACHE_ROOT
): Promise<number> {
  if (!existsSync(cacheRoot)) {
    return 0;
  }

  let removed = 0;
  const now = Date.now();
  const activeDirs = new Set(Array.from(cloneCache.values()).map((e) => path.resolve(e.targetDir)));
  const entries = await readdir(cacheRoot, { withFileTypes: true });

  for (const dirEntry of entries) {
    if (!dirEntry.isDirectory()) continue;
    const fullDir = path.join(cacheRoot, dirEntry.name);
    if (activeDirs.has(path.resolve(fullDir))) continue;

    let shouldDelete = false;
    const metaPath = path.join(fullDir, CLONE_META_FILENAME);
    if (existsSync(metaPath)) {
      try {
        const parsed = JSON.parse(readFileSync(metaPath, 'utf8')) as { lastAccessedAt?: number };
        if (typeof parsed.lastAccessedAt === 'number' && now - parsed.lastAccessedAt > ttlMs) {
          shouldDelete = true;
        }
      } catch {
        // Corrupt metadata: only delete if directory itself is older than TTL
      }
    }

    if (!shouldDelete) {
      try {
        const st = await stat(fullDir);
        if (now - st.mtimeMs > ttlMs) {
          shouldDelete = true;
        }
      } catch {
        shouldDelete = false;
      }
    }

    if (shouldDelete) {
      await rm(fullDir, { recursive: true, force: true }).catch(() => undefined);
      removed += 1;
    }
  }

  return removed;
}

async function extractTarballStream(
  body: ReadableStream<Uint8Array>,
  targetDir: string,
  repoName: string,
  maxBytes: number,
  maxFiles: number
): Promise<{ fileCount: number; totalBytes: number; skippedSymlinks: number }> {
  let fileCount = 0;
  let totalBytes = 0;
  let skippedSymlinks = 0;

  const extract = tar.extract();
  const gunzip = createGunzip();
  const nodeReadable = Readable.fromWeb(body as NodeReadableStream<Uint8Array>);

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      nodeReadable.destroy();
      gunzip.destroy();
      extract.destroy();
      reject(err);
    };

    extract.on('entry', (header, stream, next) => {
      (async () => {
        if (header.type === 'symlink' || header.type === 'link') {
          stream.resume();
          skippedSymlinks += 1;
          next();
          return;
        }

        const rawName = header.name;
        if (
          rawName.includes('\0') ||
          rawName.startsWith('/') ||
          rawName.startsWith('\\') ||
          rawName.split(/[\\/]/).includes('..')
        ) {
          stream.resume();
          throw new RemoteRepoError(
            `Repository "${repoName}" contains unsafe archive path "${rawName}".`,
            400
          );
        }

        const normalized = rawName.replace(/\\/g, '/');
        const slashIdx = normalized.indexOf('/');
        if (slashIdx === -1) {
          stream.resume();
          next();
          return;
        }

        const relPath = normalized.slice(slashIdx + 1);
        if (!relPath) {
          stream.resume();
          next();
          return;
        }

        const destPath = path.resolve(targetDir, relPath);
        if (!isPathInside(targetDir, destPath)) {
          stream.resume();
          throw new RemoteRepoError(
            `Repository "${repoName}" archive entry escapes target directory.`,
            400
          );
        }

        if (header.type === 'directory') {
          await mkdir(destPath, { recursive: true });
          stream.resume();
          next();
          return;
        }

        if (header.type !== 'file') {
          stream.resume();
          next();
          return;
        }

        fileCount += 1;
        if (fileCount > maxFiles) {
          stream.resume();
          throw new RemoteRepoError(
            `Repository "${repoName}" exceeds configured safety limits (${fileCount} files; max ${maxFiles} files / ${(maxBytes / (1024 * 1024)).toFixed(0)} MB).`,
            413
          );
        }

        if (typeof header.size === 'number' && totalBytes + header.size > maxBytes) {
          stream.resume();
          throw new RemoteRepoError(
            `Repository "${repoName}" exceeds configured safety limits (${fileCount} files / ${((totalBytes + header.size) / (1024 * 1024)).toFixed(1)} MB; max ${maxFiles} files / ${(maxBytes / (1024 * 1024)).toFixed(0)} MB).`,
            413
          );
        }

        await mkdir(path.dirname(destPath), { recursive: true });
        await new Promise<void>((writeResolve, writeReject) => {
          const out = createWriteStream(destPath);
          stream.on('data', (chunk: unknown) => {
            totalBytes += Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(String(chunk));
            if (totalBytes > maxBytes) {
              const limitErr = new RemoteRepoError(
                `Repository "${repoName}" exceeds configured safety limits (${fileCount} files / ${(totalBytes / (1024 * 1024)).toFixed(1)} MB; max ${maxFiles} files / ${(maxBytes / (1024 * 1024)).toFixed(0)} MB).`,
                413
              );
              out.destroy();
              stream.destroy();
              writeReject(limitErr);
            }
          });
          stream.on('error', writeReject);
          out.on('error', writeReject);
          out.on('finish', writeResolve);
          stream.pipe(out);
        });

        next();
      })().catch(fail);
    });

    extract.on('finish', () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    });

    nodeReadable.on('error', fail);
    gunzip.on('error', fail);
    extract.on('error', fail);

    nodeReadable.pipe(gunzip).pipe(extract);
  });

  return { fileCount, totalBytes, skippedSymlinks };
}

/**
 * Validates a GitHub URL, reuses an active cached clone if fresh, or streams
 * the repository tarball via the GitHub API and enforces `MAX_REPO_SIZE_MB`
 * and `MAX_FILE_COUNT` during extraction.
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
  const runFetch = options.fetchFn ?? fetch;

  const allowPrivateToken = Boolean(options.allowPrivateToken);
  const cacheKey = allowPrivateToken ? `priv:${validated.hash}` : validated.hash;
  const dirName = allowPrivateToken ? `priv-${validated.hash}` : validated.hash;
  const entryId = allowPrivateToken ? `repo-gh-priv-${validated.hash}` : validated.id;

  await evictStaleClones(ttlMs, maxEntries);

  const existing = cloneCache.get(cacheKey);
  if (existing && existsSync(existing.targetDir)) {
    existing.lastAccessedAt = Date.now();
    cloneCache.delete(cacheKey);
    cloneCache.set(cacheKey, existing);
    return existing;
  }

  const inflight = inFlightClones.get(cacheKey);
  if (inflight) {
    return inflight;
  }

  const clonePromise = (async (): Promise<CachedCloneEntry> => {
    await mkdir(CLONE_CACHE_ROOT, { recursive: true });
    const targetDir = path.join(CLONE_CACHE_ROOT, dirName);

    // Ensure clean target directory before extracting
    await rm(targetDir, { recursive: true, force: true });
    await mkdir(targetDir, { recursive: true });

    const githubToken = allowPrivateToken ? process.env.GITHUB_TOKEN?.trim() : undefined;
    const tarballUrl = githubToken
      ? `https://api.github.com/repos/${encodeURIComponent(validated.owner)}/${encodeURIComponent(validated.repo)}/tarball`
      : `https://codeload.github.com/${encodeURIComponent(validated.owner)}/${encodeURIComponent(validated.repo)}/tar.gz/HEAD`;
    const baseHeaders: Record<string, string> = {
      Accept: githubToken ? 'application/vnd.github+json' : 'application/gzip, application/octet-stream',
      'User-Agent': 'RepoGraph/1.0',
    };

    const allowedRedirectHosts = githubToken
      ? new Set(['github.com', 'codeload.github.com', 'api.github.com'])
      : new Set(['github.com', 'codeload.github.com']);
    const maxRedirects = 5;

    let fileCount = 0;
    let totalBytes = 0;
    let skippedSymlinks = 0;

    try {
      let currentUrl = tarballUrl;
      let response: Response | null = null;
      for (let hop = 0; hop <= maxRedirects; hop++) {
        const reqHeaders: Record<string, string> = { ...baseHeaders };
        if (githubToken && new URL(currentUrl).hostname.toLowerCase() === 'api.github.com') {
          reqHeaders.Authorization = `Bearer ${githubToken}`;
        }
        response = await runFetch(currentUrl, {
          headers: reqHeaders,
          redirect: 'manual',
          signal: AbortSignal.timeout(CLONE_TIMEOUT_MS),
        });

        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get('location');
          if (!location) {
            throw new RemoteRepoError(
              `GitHub redirect for "${validated.repoName}" was missing a Location header.`,
              502
            );
          }
          const nextUrl = new URL(location, currentUrl);
          if (
            nextUrl.protocol !== 'https:' ||
            !allowedRedirectHosts.has(nextUrl.hostname.toLowerCase())
          ) {
            throw new RemoteRepoError(
              `Blocked redirect to disallowed host "${nextUrl.hostname}" while fetching "${validated.repoName}".`,
              403
            );
          }
          if (hop === maxRedirects) {
            throw new RemoteRepoError(
              `Too many redirects while fetching "${validated.repoName}".`,
              502
            );
          }
          currentUrl = nextUrl.toString();
          continue;
        }
        break;
      }

      if (!response) {
        throw new RemoteRepoError(
          `Failed to fetch GitHub repository "${validated.repoName}".`,
          502
        );
      }

      if (!response.ok) {
        if (response.status === 404) {
          throw new RemoteRepoError(
            `GitHub repository "${validated.repoName}" was not found or is private.`,
            404
          );
        }
        if (response.status === 403 || response.status === 429) {
          const retryAfter = response.headers.get('retry-after')?.trim();
          const resetHeader = response.headers.get('x-ratelimit-reset')?.trim();
          let retryHint = '';
          if (retryAfter) {
            const sec = Number(retryAfter);
            retryHint = Number.isFinite(sec) && sec > 0
              ? ` Retry after ${Math.ceil(sec)}s.`
              : ` Retry after ${retryAfter}.`;
          } else if (resetHeader) {
            const resetEpoch = Number(resetHeader);
            if (Number.isFinite(resetEpoch) && resetEpoch > 0) {
              const waitSec = Math.max(1, Math.ceil(resetEpoch - Date.now() / 1000));
              retryHint = ` Rate limit resets in ~${waitSec}s.`;
            }
          }
          throw new RemoteRepoError(
            `GitHub rate limit or access denied while fetching "${validated.repoName}".${retryHint}`,
            response.status === 429 ? 429 : 502
          );
        }
        throw new RemoteRepoError(
          `Failed to fetch GitHub repository "${validated.repoName}" (HTTP ${response.status}).`,
          502
        );
      }

      if (!response.body) {
        throw new RemoteRepoError(
          `Empty response body while fetching GitHub repository "${validated.repoName}".`,
          502
        );
      }

      const maxBytes = maxRepoSizeMb * 1024 * 1024;
      const stats = await extractTarballStream(
        response.body as ReadableStream<Uint8Array>,
        targetDir,
        validated.repoName,
        maxBytes,
        maxFiles
      );
      fileCount = stats.fileCount;
      totalBytes = stats.totalBytes;
      skippedSymlinks = stats.skippedSymlinks;
    } catch (err: unknown) {
      await rm(targetDir, { recursive: true, force: true }).catch(() => undefined);

      if (err instanceof RemoteRepoError) {
        throw err;
      }

      const errObj = err as { name?: string; code?: string };
      if (errObj.name === 'TimeoutError' || errObj.name === 'AbortError' || errObj.code === 'ETIMEDOUT') {
        throw new RemoteRepoError('GitHub tarball download timed out after 30 seconds.', 504);
      }

      throw new RemoteRepoError(
        `Failed to download GitHub repository "${validated.repoName}". Ensure it is a public repository.`,
        502
      );
    }

    const now = Date.now();
    const entry: CachedCloneEntry = {
      id: entryId,
      hash: cacheKey,
      owner: validated.owner,
      repo: validated.repo,
      repoName: validated.repoName,
      canonicalUrl: validated.canonicalUrl,
      sanitizedUrl: validated.sanitizedUrl,
      targetDir,
      fileCount,
      totalBytes,
      skippedSymlinks,
      createdAt: now,
      lastAccessedAt: now,
    };

    await writeFile(
      path.join(targetDir, CLONE_META_FILENAME),
      JSON.stringify(entry),
      'utf8'
    );

    cloneCache.set(cacheKey, entry);
    cloneById.set(entry.id, entry);
    await evictStaleClones(ttlMs, maxEntries);

    return entry;
  })();

  inFlightClones.set(cacheKey, clonePromise);
  try {
    return await clonePromise;
  } finally {
    inFlightClones.delete(cacheKey);
  }
}
