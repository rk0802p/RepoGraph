import { readdir, readFile, stat } from "node:fs/promises";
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
  "audit",
]);

export interface ScanOptions {
  maxFiles?: number;
  maxDepth?: number;
  maxFileSizeBytes?: number;
}

export async function scanRepository(
  rootDirectory: string,
  options: ScanOptions = {}
): Promise<SourceFile[]> {
  const root = path.resolve(rootDirectory);
  const results: SourceFile[] = [];
  const ignoreMatcher = await loadRootIgnoreMatcher(root);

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

      if (entry.isSymbolicLink()) {
        continue;
      }

      const absolutePath = path.join(currentDirectory, entry.name);
      const relPosixPath = path.relative(root, absolutePath).split(path.sep).join("/");

      if (entry.isDirectory()) {
        if (
          IGNORED_DIRECTORIES.has(entry.name) ||
          activeMatcher.isIgnored(relPosixPath, true)
        ) {
          continue;
        }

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

  return results.sort((a, b) => a.path.localeCompare(b.path));
}
