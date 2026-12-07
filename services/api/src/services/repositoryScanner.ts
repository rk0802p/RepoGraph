import { lstat, readdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { config } from "../config/index.js";
import { loadRootIgnoreMatcher, parseIgnoreFile, type IgnoreMatcher } from "./ignoreMatcher.js";

export type SourceFile = {
  path: string;
  language: string;
  extension: string;
};

const DEFAULT_MAX_FILE_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB

const SUPPORTED_EXTENSIONS: Record<string, string> = {
  ".js": "JavaScript",
  ".jsx": "JavaScript React",
  ".mjs": "JavaScript",
  ".cjs": "JavaScript",
  ".ts": "TypeScript",
  ".mts": "TypeScript",
  ".cts": "TypeScript",
  ".tsx": "TypeScript React",
  ".py": "Python",
  ".go": "Go",
};

const IGNORED_DIRECTORIES = new Set([
  ".git",
  ".next",
  ".nuxt",
  ".turbo",
  ".vite",
  ".cache",
  "node_modules",
  "dist",
  "build",
  "out",
  "target",
  "coverage",
  ".venv",
  "__pycache__",
]);

export interface ScanOptions {
  maxFiles?: number;
  maxDepth?: number;
  maxFileSizeBytes?: number;
}

export interface ScanRepositoryResult {
  files: SourceFile[];
  skippedSymlinks: number;
}

function isInsideRealRoot(realRoot: string, targetPath: string): boolean {
  const rel = path.relative(realRoot, targetPath);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export async function scanRepositoryDetailed(
  rootDirectory: string,
  options: ScanOptions = {}
): Promise<ScanRepositoryResult> {
  const root = path.resolve(rootDirectory);
  const realRoot = await realpath(root).catch(() => root);
  const results: SourceFile[] = [];
  const ignoreMatcher = await loadRootIgnoreMatcher(root);
  const visitedRealDirs = new Set<string>([realRoot]);
  let skippedSymlinks = 0;

  const maxFiles = options.maxFiles ?? config.limits.maxFiles;
  const maxDepth = options.maxDepth ?? config.limits.maxDepth;
  const maxFileSizeBytes = options.maxFileSizeBytes ?? DEFAULT_MAX_FILE_SIZE_BYTES;

  async function walk(
    currentDirectory: string,
    depth: number,
    matcher: IgnoreMatcher
  ): Promise<void> {
    if (depth > maxDepth || results.length >= maxFiles) {
      return;
    }

    let activeMatcher = matcher;
    if (depth > 0) {
      try {
        const nestedGitignore = await readFile(path.join(currentDirectory, ".gitignore"), "utf8");
        const relDir = path.relative(root, currentDirectory).split(path.sep).join("/");
        activeMatcher = matcher.extend(parseIgnoreFile(nestedGitignore, relDir));
      } catch {
        // No nested .gitignore
      }
    }

    const entries = await readdir(currentDirectory, {
      withFileTypes: true,
    });

    for (const entry of entries) {
      if (results.length >= maxFiles) {
        break;
      }

      const absolutePath = path.join(currentDirectory, entry.name);
      const relPosixPath = path.relative(root, absolutePath).split(path.sep).join("/");

      if (entry.isSymbolicLink()) {
        try {
          const linkStat = await lstat(absolutePath);
          if (linkStat.isSymbolicLink()) {
            const targetReal = await realpath(absolutePath);
            if (!isInsideRealRoot(realRoot, targetReal) || visitedRealDirs.has(targetReal)) {
              skippedSymlinks += 1;
              continue;
            }
            const targetStat = await stat(targetReal);
            if (targetStat.isDirectory()) {
              // Never traverse symlinked directories
              skippedSymlinks += 1;
              continue;
            }
          }
        } catch {
          // Broken/dangling symlink
          skippedSymlinks += 1;
          continue;
        }
        // Safe in-repo file symlink: skip without duplicating target
        continue;
      }

      if (entry.isDirectory()) {
        if (
          IGNORED_DIRECTORIES.has(entry.name) ||
          activeMatcher.isIgnored(relPosixPath, true)
        ) {
          continue;
        }

        const dirReal = await realpath(absolutePath).catch(() => absolutePath);
        if (visitedRealDirs.has(dirReal)) {
          skippedSymlinks += 1;
          continue;
        }
        visitedRealDirs.add(dirReal);
        await walk(absolutePath, depth + 1, activeMatcher);
        continue;
      }

      if (!entry.isFile()) {
        continue;
      }

      if (activeMatcher.isIgnored(relPosixPath, false)) {
        continue;
      }

      const extension = path.extname(entry.name).toLowerCase();
      const language = SUPPORTED_EXTENSIONS[extension];

      if (!language) {
        continue;
      }

      try {
        const fileStats = await stat(absolutePath);
        if (fileStats.size > maxFileSizeBytes) {
          continue;
        }
      } catch {
        continue;
      }

      results.push({
        path: relPosixPath,
        language,
        extension,
      });
    }
  }

  await walk(root, 0, ignoreMatcher);

  return {
    files: results.sort((a, b) => a.path.localeCompare(b.path)),
    skippedSymlinks,
  };
}

export async function scanRepository(
  rootDirectory: string,
  options: ScanOptions = {}
): Promise<SourceFile[]> {
  const { files } = await scanRepositoryDetailed(rootDirectory, options);
  return files;
}
