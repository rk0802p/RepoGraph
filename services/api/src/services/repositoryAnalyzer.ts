import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { config } from "../config/index.js";
import type {
  WorkspacePackageInfo,
  AnalyzedFile,
  AnalysisSummary,
  RepositoryAnalysis,
} from "@repograph/shared-types";

export type { AnalyzedFile, AnalysisSummary, RepositoryAnalysis };

import {
  scanRepositoryDetailed,
  type SourceFile,
} from "./repositoryScanner.js";
import {
  parseCode,
  type ParsedCode,
} from "./codeParser.js";
import {
  resolveImports,
  createTsConfigCache,
  createGoModCache,
  createGoFileMetaCache,
  createGoFilesByDirIndex,
} from "./importResolver.js";
import {
  buildDependencyGraph,
} from "./dependencyGraph.js";
import {
  discoverWorkspacePackages,
  getRepositoryFingerprint,
} from "./workspaceResolver.js";
import { snapshotStore } from "./snapshotStore.js";
import { searchIndex } from "./searchIndex.js";
import { fileParseCache } from "./fileParseCache.js";

export interface AnalyzeOptions {
  repositoryId?: string;
  workspacePackages?: Map<string, WorkspacePackageInfo>;
  commitSha?: string;
  branch?: string;
  parserTimeoutSec?: number;
  preScannedFiles?: SourceFile[];
  skippedSymlinks?: number;
  scanSkippedSymlinks?: number;
}

const READ_CONCURRENCY = 32;
const SERVERLESS_MAX_FILES = 2000;
const inFlightAnalyses = new Map<string, Promise<RepositoryAnalysis>>();

export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results = Array.from({ length: items.length }) as R[];
  let nextIndex = 0;

  async function worker(): Promise<void> {
    while (nextIndex < items.length) {
      const current = nextIndex;
      nextIndex += 1;
      results[current] = await fn(items[current]);
    }
  }

  const workerCount = Math.min(concurrency, items.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

export async function analyzeRepository(
  rootDirectory: string,
  repositoryName: string,
  options: AnalyzeOptions = {}
): Promise<RepositoryAnalysis> {
  const fingerprint =
    options.commitSha
      ? { commitSha: options.commitSha, branch: options.branch ?? "main" }
      : await getRepositoryFingerprint(rootDirectory);

  const normalizedRoot =
    process.platform === "win32"
      ? path.resolve(rootDirectory).toLowerCase()
      : path.resolve(rootDirectory);
  const inflightKey = `${normalizedRoot}::${fingerprint.commitSha}::${options.repositoryId ?? ""}`;
  const existingFlight = inFlightAnalyses.get(inflightKey);
  if (existingFlight) {
    return existingFlight;
  }

  const flight = runAnalyzeRepository(
    rootDirectory,
    repositoryName,
    options,
    fingerprint
  ).finally(() => {
    inFlightAnalyses.delete(inflightKey);
  });

  inFlightAnalyses.set(inflightKey, flight);
  return flight;
}

async function runAnalyzeRepository(
  rootDirectory: string,
  repositoryName: string,
  options: AnalyzeOptions,
  fingerprint: { commitSha: string; branch: string }
): Promise<RepositoryAnalysis> {
  const scanResult = options.preScannedFiles
    ? { files: options.preScannedFiles, skippedSymlinks: 0 }
    : await scanRepositoryDetailed(rootDirectory);
  const scannedFiles = scanResult.files;
  const extractedSkipped = options.skippedSymlinks ?? 0;
  const scanSkipped = (options.scanSkippedSymlinks ?? 0) + scanResult.skippedSymlinks;
  const isServerless = Boolean(process.env.VERCEL);
  const truncated = isServerless && scannedFiles.length > SERVERLESS_MAX_FILES;
  const sourceFiles = truncated ? scannedFiles.slice(0, SERVERLESS_MAX_FILES) : scannedFiles;
  const limitations: string[] = [];
  if (truncated) {
    limitations.push(
      `Serverless file limit reached: analyzed ${SERVERLESS_MAX_FILES} of ${scannedFiles.length} discovered files.`
    );
  }
  if (extractedSkipped > 0) {
    limitations.push(
      `Skipped ${extractedSkipped} symlink(s) during repository extraction.`
    );
  }
  if (scanSkipped > 0) {
    limitations.push(
      `Skipped ${scanSkipped} unsafe or broken symlink(s) during repository scan.`
    );
  }

  const parserTimeoutSec = options.parserTimeoutSec ?? config.limits.parserTimeoutSec;
  const deadlineMs = Date.now() + parserTimeoutSec * 1000;

  const workspacePackages =
    options.workspacePackages ??
    (await discoverWorkspacePackages(rootDirectory));

  const languages: Record<string, number> = {};
  let totalSymbols = 0;
  let parseErrors = 0;

  const rawContentsByPath = new Map<string, string>();
  let processedCount = 0;

  const parsedFiles = await mapWithConcurrency(
    sourceFiles,
    READ_CONCURRENCY,
    async (file) => {
      if (Date.now() > deadlineMs) {
        throw new Error(
          `Repository parsing timed out after ${parserTimeoutSec}s (PARSER_WORKER_TIMEOUT_SEC).`
        );
      }

      processedCount += 1;
      if (processedCount % 8 === 0) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }

      languages[file.language] = (languages[file.language] ?? 0) + 1;

      const absolutePath = path.resolve(rootDirectory, file.path);
      let source = "";
      try {
        source = await readFile(absolutePath, "utf8");
      } catch (err: unknown) {
        parseErrors += 1;
        return {
          ...file,
          symbols: [],
          imports: [],
          parseError:
            err instanceof Error ? err.message : "Failed to read file",
        };
      }

      rawContentsByPath.set(file.path, source);
      const contentHash = crypto.createHash("sha256").update(source).digest("hex").slice(0, 16);
      const cachedParse = fileParseCache.get(file.path, file.extension, contentHash);

      let parsed: ParsedCode;
      let lineCount: number;
      if (cachedParse) {
        parsed = cachedParse.parsed;
        lineCount = cachedParse.lineCount;
      } else {
        parsed = parseCode(source, file.extension);
        lineCount = source.length === 0 ? 0 : source.split(/\r?\n/).length;
        fileParseCache.set(file.path, file.extension, {
          contentHash,
          lineCount,
          parsed,
        });
      }

      if (parsed.parseError) {
        parseErrors += 1;
      }
      totalSymbols += parsed.symbols.length;

      return {
        ...file,
        contentHash,
        lineCount,
        ...parsed,
      };
    }
  );

  let crossPackageEdges = 0;
  const filesByPath = new Set(
    sourceFiles.map((file) => path.posix.normalize(file.path.replace(/\\/g, "/")))
  );
  const tsconfigCache = createTsConfigCache();
  const goModCache = createGoModCache();
  const goFileMetaCache = createGoFileMetaCache();
  const goFilesByDir = createGoFilesByDirIndex(filesByPath);
  const limitationSet = new Set(limitations);

  const files: AnalyzedFile[] = parsedFiles.map((file) => {
    const resolvedImports = resolveImports(
      file,
      file.imports,
      sourceFiles,
      workspacePackages,
      {
        rootDirectory,
        filesByPath,
        tsconfigCache,
        goModCache,
        goFileMetaCache,
        goFilesByDir,
        onLimitation: (msg) => {
          if (!limitationSet.has(msg)) {
            limitationSet.add(msg);
            limitations.push(msg);
          }
        },
      }
    );

    const dependencies = [
      ...new Set(
        resolvedImports
          .map((item) => {
            if (item.resolutionMethod === "monorepo_workspace") {
              crossPackageEdges += 1;
            }
            return item.resolvedPath;
          })
          .filter((filePath): filePath is string => filePath !== null)
      ),
    ];

    return {
      ...file,
      resolvedImports,
      dependencies,
    };
  });

  const graph = buildDependencyGraph(files);

  const scanId = `scan-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
  const repositoryId =
    options.repositoryId ?? `repo-${repositoryName.toLowerCase()}`;

  const summary: AnalysisSummary = {
    totalFiles: files.length,
    totalSymbols,
    totalEdges: graph.edges.length,
    crossPackageEdges,
    parseErrors,
    languages,
  };

  snapshotStore.save({
    scanId,
    repositoryId,
    repositoryName,
    rootDirectory,
    indexedAt: new Date().toISOString(),
    workingTreeFingerprint: fingerprint.commitSha,
    summary,
    limitations,
    graph,
    files,
  });

  searchIndex.set(
    scanId,
    files.map((file) => ({
      path: file.path,
      content: rawContentsByPath.get(file.path) ?? "",
      symbols: file.symbols,
    }))
  );

  return {
    scanId,
    repository: repositoryName,
    totalFiles: files.length,
    files,
    graph,
    summary,
    ...(truncated ? { truncated: true } : {}),
    ...(limitations.length > 0 ? { limitations } : {}),
  };
}

interface WarmDirCacheEntry {
  fingerprint: string;
  dirs: Array<{ absPath: string; mtimeMs: number }>;
  files: Array<{ absPath: string; size: number; mtimeMs: number; ctimeMs: number }>;
  ignoreFiles: Array<{ absPath: string; size: number; mtimeMs: number; ctimeMs: number }>;
}

const MAX_WARM_DIR_CACHE = 50;
const localWarmDirCache = new Map<string, WarmDirCacheEntry>();

export function clearWarmDirCacheForTest(): void {
  localWarmDirCache.clear();
}

async function isWarmDirCacheValid(entry: WarmDirCacheEntry): Promise<boolean> {
  const dirOk = await mapWithConcurrency(entry.dirs, READ_CONCURRENCY, async (dir) => {
    try {
      const st = await stat(dir.absPath);
      return st.isDirectory() && Math.trunc(st.mtimeMs) === dir.mtimeMs;
    } catch {
      return false;
    }
  });
  if (dirOk.some((ok) => !ok)) {
    return false;
  }

  const ignoreOk = await mapWithConcurrency(entry.ignoreFiles, READ_CONCURRENCY, async (ig) => {
    try {
      const st = await stat(ig.absPath);
      return (
        st.size === ig.size &&
        Math.trunc(st.mtimeMs) === ig.mtimeMs &&
        Math.trunc(st.ctimeMs) === ig.ctimeMs
      );
    } catch {
      return false;
    }
  });
  if (ignoreOk.some((ok) => !ok)) {
    return false;
  }

  const fileOk = await mapWithConcurrency(entry.files, READ_CONCURRENCY, async (file) => {
    try {
      const st = await stat(file.absPath);
      return (
        st.size === file.size &&
        Math.trunc(st.mtimeMs) === file.mtimeMs &&
        Math.trunc(st.ctimeMs) === file.ctimeMs
      );
    } catch {
      return false;
    }
  });
  return fileOk.every(Boolean);
}

async function computeStatFingerprint(
  rootDirectory: string,
  files: SourceFile[]
): Promise<{ fingerprint: string; cacheEntry: WarmDirCacheEntry }> {
  const hash = crypto.createHash("sha256");
  const fileEntries: Array<{ absPath: string; size: number; mtimeMs: number; ctimeMs: number }> = [];
  const resolvedRoot = path.resolve(rootDirectory);
  const dirSet = new Set<string>([resolvedRoot]);

  const stats = await mapWithConcurrency(files, READ_CONCURRENCY, async (file) => {
    const absPath = path.resolve(rootDirectory, file.path);
    let currentDir = path.dirname(absPath);
    while (currentDir.length >= resolvedRoot.length && !dirSet.has(currentDir)) {
      dirSet.add(currentDir);
      const parent = path.dirname(currentDir);
      if (parent === currentDir) break;
      currentDir = parent;
    }
    try {
      const st = await stat(absPath);
      const mtimeMs = Math.trunc(st.mtimeMs);
      const ctimeMs = Math.trunc(st.ctimeMs);
      fileEntries.push({ absPath, size: st.size, mtimeMs, ctimeMs });
      return `${file.path}:${st.size}:${mtimeMs}:${ctimeMs}`;
    } catch {
      return `${file.path}:missing`;
    }
  });

  const dirList = Array.from(dirSet);
  const dirEntries = await mapWithConcurrency(dirList, READ_CONCURRENCY, async (dirPath) => {
    try {
      const st = await stat(dirPath);
      return { absPath: dirPath, mtimeMs: Math.trunc(st.mtimeMs) };
    } catch {
      return { absPath: dirPath, mtimeMs: -1 };
    }
  });

  const ignoreFiles: Array<{ absPath: string; size: number; mtimeMs: number; ctimeMs: number }> = [];
  await mapWithConcurrency(dirList, READ_CONCURRENCY, async (dirPath) => {
    const igPath = path.join(dirPath, ".gitignore");
    try {
      const st = await stat(igPath);
      if (st.isFile()) {
        ignoreFiles.push({
          absPath: igPath,
          size: st.size,
          mtimeMs: Math.trunc(st.mtimeMs),
          ctimeMs: Math.trunc(st.ctimeMs),
        });
      }
    } catch {
      // No .gitignore in this directory
    }
  });

  for (const entry of stats) {
    hash.update(entry);
    hash.update("\n");
  }
  const fingerprint = `stat-${hash.digest("hex").slice(0, 12)}`;
  return {
    fingerprint,
    cacheEntry: {
      fingerprint,
      dirs: dirEntries,
      files: fileEntries,
      ignoreFiles,
    },
  };
}

/**
 * Returns a cached RepositoryAnalysis if (rootDirectory, workingTreeFingerprint) matches
 * in snapshotStore; otherwise runs analyzeRepository().
 */
export async function getOrAnalyzeRepository(
  rootDirectory: string,
  repositoryName: string,
  options: AnalyzeOptions = {}
): Promise<RepositoryAnalysis> {
  const fingerprint =
    options.commitSha
      ? { commitSha: options.commitSha, branch: options.branch ?? "main" }
      : await getRepositoryFingerprint(rootDirectory);

  let effectiveFingerprint = fingerprint.commitSha;
  let preScannedFiles = options.preScannedFiles;
  let scanSkippedSymlinks = options.scanSkippedSymlinks ?? 0;

  if (!effectiveFingerprint || effectiveFingerprint === "HEAD") {
    const resolvedRoot = path.resolve(rootDirectory);
    const cachedDirEntry = !preScannedFiles ? localWarmDirCache.get(resolvedRoot) : undefined;
    if (cachedDirEntry && (await isWarmDirCacheValid(cachedDirEntry))) {
      effectiveFingerprint = cachedDirEntry.fingerprint;
    } else {
      if (!preScannedFiles) {
        const detailed = await scanRepositoryDetailed(rootDirectory);
        preScannedFiles = detailed.files;
        scanSkippedSymlinks += detailed.skippedSymlinks;
      }
      const computed = await computeStatFingerprint(rootDirectory, preScannedFiles);
      effectiveFingerprint = computed.fingerprint;
      if (localWarmDirCache.size >= MAX_WARM_DIR_CACHE) {
        const oldestKey = localWarmDirCache.keys().next().value;
        if (oldestKey !== undefined) localWarmDirCache.delete(oldestKey);
      }
      localWarmDirCache.set(resolvedRoot, computed.cacheEntry);
    }
  }

  const cached = snapshotStore.getByFingerprint(
    rootDirectory,
    effectiveFingerprint
  );
  if (cached) {
    return {
      scanId: cached.scanId,
      repository: cached.repositoryName,
      totalFiles: cached.summary.totalFiles,
      files: cached.files,
      graph: cached.graph,
      summary: cached.summary,
      ...(cached.limitations.length > 0 ? { limitations: cached.limitations } : {}),
    };
  }

  return analyzeRepository(rootDirectory, repositoryName, {
    ...options,
    commitSha: effectiveFingerprint,
    branch: fingerprint.branch,
    preScannedFiles,
    scanSkippedSymlinks,
  });
}
