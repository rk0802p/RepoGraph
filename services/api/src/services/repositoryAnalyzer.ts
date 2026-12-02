import { readFile } from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import type {
  WorkspacePackageInfo,
  AnalyzedFile,
  AnalysisSummary,
  RepositoryAnalysis,
  DependencyGraph,
  ResolvedImport,
} from "@repograph/shared-types";

export type { AnalyzedFile, AnalysisSummary, RepositoryAnalysis };

import {
  scanRepository,
  type SourceFile,
} from "./repositoryScanner.js";
import {
  parseCode,
  type ParsedCode,
} from "./codeParser.js";
import {
  resolveImports,
  createTsConfigCache,
} from "./importResolver.js";
import {
  buildDependencyGraph,
} from "./dependencyGraph.js";
import {
  discoverWorkspacePackages,
  getRepositoryFingerprint,
} from "./workspaceResolver.js";
import { snapshotStore } from "./snapshotStore.js";

export interface AnalyzeOptions {
  repositoryId?: string;
  workspacePackages?: Map<string, WorkspacePackageInfo>;
  commitSha?: string;
  branch?: string;
}

const READ_CONCURRENCY = 32;
const SERVERLESS_MAX_FILES = 2000;

export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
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
  const scannedFiles = await scanRepository(rootDirectory);
  const isServerless = Boolean(process.env.VERCEL);
  const truncated = isServerless && scannedFiles.length > SERVERLESS_MAX_FILES;
  const sourceFiles = truncated ? scannedFiles.slice(0, SERVERLESS_MAX_FILES) : scannedFiles;
  const limitations = truncated
    ? [
        `Serverless file limit reached: analyzed ${SERVERLESS_MAX_FILES} of ${scannedFiles.length} discovered files.`,
      ]
    : [];

  const workspacePackages =
    options.workspacePackages ??
    (await discoverWorkspacePackages(rootDirectory));

  const fingerprint =
    options.commitSha
      ? { commitSha: options.commitSha, branch: options.branch ?? "main" }
      : await getRepositoryFingerprint(rootDirectory);

  const languages: Record<string, number> = {};
  let totalSymbols = 0;
  let parseErrors = 0;

  const parsedFiles = await mapWithConcurrency(
    sourceFiles,
    READ_CONCURRENCY,
    async (file) => {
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

      const parsed = parseCode(source, file.extension);
      if (parsed.parseError) {
        parseErrors += 1;
      }
      totalSymbols += parsed.symbols.length;

      return {
        ...file,
        lineCount: source.length === 0 ? 0 : source.split(/\r?\n/).length,
        ...parsed,
      };
    }
  );

  let crossPackageEdges = 0;
  const filesByPath = new Set(
    sourceFiles.map((file) => path.posix.normalize(file.path.replace(/\\/g, "/")))
  );
  const tsconfigCache = createTsConfigCache();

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

  return {
    scanId,
    repository: repositoryName,
    totalFiles: files.length,
    files,
    graph,
    summary,
    ...(truncated ? { truncated: true, limitations } : {}),
  };
}

/**
 * Returns a cached RepositoryAnalysis if (rootDirectory, workingTreeFingerprint) matches
 * a valid Git commit SHA in snapshotStore; otherwise runs analyzeRepository().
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

  if (fingerprint.commitSha && fingerprint.commitSha !== "HEAD") {
    const cached = snapshotStore.getByFingerprint(
      rootDirectory,
      fingerprint.commitSha
    );
    if (cached) {
      return {
        scanId: cached.scanId,
        repository: cached.repositoryName,
        totalFiles: cached.summary.totalFiles,
        files: cached.files,
        graph: cached.graph,
        summary: cached.summary,
      };
    }
  }

  return analyzeRepository(rootDirectory, repositoryName, {
    ...options,
    commitSha: fingerprint.commitSha,
    branch: fingerprint.branch,
  });
}
