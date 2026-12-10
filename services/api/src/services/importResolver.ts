import path from "node:path";
import { existsSync, readFileSync } from "node:fs";
import type { WorkspacePackageInfo, ResolvedImport, CodeImport } from "@repograph/shared-types";
import type { SourceFile } from "./repositoryScanner.js";

export type { ResolvedImport };

const EXTENSIONS = [
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
];

const STATIC_ASSET_EXTENSIONS = new Set([
  ".css",
  ".scss",
  ".sass",
  ".less",
  ".svg",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
  ".json",
]);

export interface ResolvedTsConfig {
  configDir: string; // POSIX relative path from repo root ("" for root)
  baseUrl?: string; // POSIX relative path from repo root
  paths?: Record<string, string[]>;
}

export type TsConfigCache = Map<string, ResolvedTsConfig | null>;

export interface ResolveImportsOptions {
  rootDirectory?: string;
  filesByPath?: Set<string>;
  tsconfigCache?: TsConfigCache;
}

export function createTsConfigCache(): TsConfigCache {
  return new Map<string, ResolvedTsConfig | null>();
}

function normalizePath(filePath: string): string {
  const norm = path.posix.normalize(filePath.replace(/\\/g, "/"));
  return norm === "." ? "" : norm;
}

/**
 * Strips // line comments, /* block comments, and trailing commas while
 * preserving string literals.
 */
export function stripJsonCommentsAndTrailingCommas(raw: string): string {
  let out = "";
  let inString = false;
  let inLineComment = false;
  let inBlockComment = false;
  let escaped = false;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    const next = raw[i + 1];

    if (inLineComment) {
      if (ch === "\n") {
        inLineComment = false;
        out += ch;
      }
      continue;
    }

    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    if (ch === "/" && next === "/") {
      inLineComment = true;
      i += 1;
      continue;
    }

    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i += 1;
      continue;
    }

    out += ch;
  }

  // Remove trailing commas before } or ] outside strings
  return out.replace(/,\s*([}\]])/g, "$1");
}

interface RawTsConfig {
  extends?: string;
  compilerOptions?: {
    baseUrl?: string;
    paths?: Record<string, string[]>;
  };
}

function parseTsConfigFile(
  absoluteConfigPath: string,
  rootDirectory: string,
  depth = 0
): ResolvedTsConfig | null {
  if (depth > 8 || !existsSync(absoluteConfigPath)) {
    return null;
  }

  try {
    const raw = readFileSync(absoluteConfigPath, "utf8");
    const parsed = JSON.parse(
      stripJsonCommentsAndTrailingCommas(raw)
    ) as RawTsConfig;

    const absDir = path.dirname(absoluteConfigPath);
    const relDir = normalizePath(path.relative(rootDirectory, absDir));

    let baseConfig: ResolvedTsConfig | null = null;
    if (typeof parsed.extends === "string" && parsed.extends.startsWith(".")) {
      const parentCand = parsed.extends.endsWith(".json")
        ? path.resolve(absDir, parsed.extends)
        : path.resolve(absDir, `${parsed.extends}.json`);
      baseConfig = parseTsConfigFile(parentCand, rootDirectory, depth + 1);
    }

    const ownBaseUrl = parsed.compilerOptions?.baseUrl
      ? normalizePath(path.posix.join(relDir, parsed.compilerOptions.baseUrl))
      : undefined;

    const ownPaths = parsed.compilerOptions?.paths;
    const mergedPaths =
      baseConfig?.paths || ownPaths
        ? { ...baseConfig?.paths, ...ownPaths }
        : undefined;

    return {
      configDir: relDir,
      baseUrl: ownBaseUrl ?? baseConfig?.baseUrl,
      paths: mergedPaths,
    };
  } catch {
    return null;
  }
}

function findNearestTsConfig(
  importingFilePath: string,
  rootDirectory: string,
  cache: TsConfigCache
): ResolvedTsConfig | null {
  const normFile = normalizePath(importingFilePath);
  let currentDir = path.posix.dirname(normFile);
  if (currentDir === ".") {
    currentDir = "";
  }

  const visitedDirs: string[] = [];

  while (true) {
    if (cache.has(currentDir)) {
      const cached = cache.get(currentDir) ?? null;
      for (const dir of visitedDirs) {
        cache.set(dir, cached);
      }
      return cached;
    }

    visitedDirs.push(currentDir);
    const candidatePath = path.join(rootDirectory, currentDir, "tsconfig.json");
    if (existsSync(candidatePath)) {
      const resolved = parseTsConfigFile(candidatePath, rootDirectory);
      for (const dir of visitedDirs) {
        cache.set(dir, resolved);
      }
      return resolved;
    }

    if (currentDir === "") {
      break;
    }

    const parent = path.posix.dirname(currentDir);
    currentDir = parent === "." ? "" : parent;
  }

  for (const dir of visitedDirs) {
    cache.set(dir, null);
  }
  return null;
}

function buildFileCandidates(basePath: string): string[] {
  const importExtension = path.posix.extname(basePath).toLowerCase();
  const mappedExtensions: string[] = [];
  if (importExtension === ".js") {
    mappedExtensions.push(basePath.slice(0, -3) + ".ts", basePath.slice(0, -3) + ".tsx");
  } else if (importExtension === ".jsx") {
    mappedExtensions.push(basePath.slice(0, -4) + ".tsx");
  } else if (importExtension === ".mjs") {
    mappedExtensions.push(basePath.slice(0, -4) + ".mts");
  } else if (importExtension === ".cjs") {
    mappedExtensions.push(basePath.slice(0, -4) + ".cts");
  }

  return [
    basePath,
    ...mappedExtensions,
    ...EXTENSIONS.map((extension) => basePath + extension),
    ...EXTENSIONS.map((extension) => path.posix.join(basePath, `index${extension}`)),
  ];
}

function resolveWithTsConfig(
  specifier: string,
  tsConfig: ResolvedTsConfig,
  filesByPath: Set<string>
): string | null {
  const baseDir = tsConfig.baseUrl ?? tsConfig.configDir;

  if (tsConfig.paths) {
    for (const [pattern, targets] of Object.entries(tsConfig.paths)) {
      const starIndex = pattern.indexOf("*");
      let matchedWildcard: string | null = null;

      if (starIndex === -1) {
        if (specifier !== pattern) {
          continue;
        }
        matchedWildcard = "";
      } else {
        const prefix = pattern.slice(0, starIndex);
        const suffix = pattern.slice(starIndex + 1);
        if (
          !specifier.startsWith(prefix) ||
          !specifier.endsWith(suffix) ||
          specifier.length < prefix.length + suffix.length
        ) {
          continue;
        }
        matchedWildcard = specifier.slice(
          prefix.length,
          specifier.length - suffix.length
        );
      }

      for (const target of targets) {
        const expanded =
          starIndex === -1 ? target : target.replace(/\*/g, matchedWildcard);
        const candidateBase = normalizePath(path.posix.join(baseDir, expanded));
        const matched = buildFileCandidates(candidateBase).find((c) =>
          filesByPath.has(c)
        );
        if (matched) {
          return matched;
        }
      }
    }
  }

  if (tsConfig.baseUrl) {
    const candidateBase = normalizePath(
      path.posix.join(tsConfig.baseUrl, specifier)
    );
    const matched = buildFileCandidates(candidateBase).find((c) =>
      filesByPath.has(c)
    );
    if (matched) {
      return matched;
    }
  }

  return null;
}

function extractExportTargetString(entry: unknown): string | null {
  if (typeof entry === "string") {
    return entry;
  }
  if (entry && typeof entry === "object" && !Array.isArray(entry)) {
    const record = entry as Record<string, unknown>;
    const priorityKeys = ["types", "import", "default", "node", "browser", "require"];
    for (const key of priorityKeys) {
      if (key in record) {
        const nested = extractExportTargetString(record[key]);
        if (nested) return nested;
      }
    }
    for (const val of Object.values(record)) {
      const nested = extractExportTargetString(val);
      if (nested) return nested;
    }
  }
  return null;
}

function mapDistTargetToSource(target: string): string[] {
  const clean = target.replace(/^\.\//, "");
  const candidates = [clean];
  const srcMapped = clean
    .replace(/^dist\//, "src/")
    .replace(/^lib\//, "src/")
    .replace(/\.d\.ts$/, ".ts")
    .replace(/\.js$/, ".ts");
  if (srcMapped !== clean) {
    candidates.unshift(srcMapped);
  }
  return candidates;
}

function resolveWorkspaceSubpath(
  pkgInfo: WorkspacePackageInfo,
  subPath: string,
  filesByPath: Set<string>
): string | null {
  if (pkgInfo.exports) {
    const exportKey = `./${subPath}`;
    let targetRaw = extractExportTargetString(pkgInfo.exports[exportKey]);

    if (!targetRaw) {
      for (const [pattern, val] of Object.entries(pkgInfo.exports)) {
        if (!pattern.includes("*")) continue;
        const cleanPattern = pattern.replace(/^\.\//, "");
        const starIdx = cleanPattern.indexOf("*");
        const prefix = cleanPattern.slice(0, starIdx);
        const suffix = cleanPattern.slice(starIdx + 1);
        if (subPath.startsWith(prefix) && subPath.endsWith(suffix)) {
          const wildcard = subPath.slice(
            prefix.length,
            subPath.length - suffix.length
          );
          const extracted = extractExportTargetString(val);
          if (extracted) {
            targetRaw = extracted.replace(/\*/g, wildcard);
            break;
          }
        }
      }
    }

    if (targetRaw) {
      for (const mapped of mapDistTargetToSource(targetRaw)) {
        const candidateBase = normalizePath(
          path.posix.join(pkgInfo.directory, mapped)
        );
        const found = buildFileCandidates(candidateBase).find((c) =>
          filesByPath.has(c)
        );
        if (found) return found;
      }
    }
  }

  const directBase = normalizePath(path.posix.join(pkgInfo.directory, subPath));
  const srcBase = normalizePath(path.posix.join(pkgInfo.directory, "src", subPath));

  for (const base of [srcBase, directBase]) {
    const found = buildFileCandidates(base).find((c) => filesByPath.has(c));
    if (found) return found;
  }

  return null;
}

function resolvePythonModuleCandidate(
  candidateBase: string,
  filesByPath: Set<string>
): string | null {
  if (!candidateBase) {
    return null;
  }

  for (const cand of [
    `${candidateBase}.py`,
    path.posix.join(candidateBase, "__init__.py"),
  ]) {
    if (filesByPath.has(cand)) {
      return cand;
    }
  }

  return null;
}

function resolvePythonImportsForItem(
  importingFilePath: string,
  item: CodeImport,
  filesByPath: Set<string>
): ResolvedImport[] {
  const normalizedImportingPath = normalizePath(importingFilePath);
  const leadingDotsMatch = item.source.match(/^(\.+)(.*)$/);

  if (!leadingDotsMatch) {
    // Absolute Python import: preserve existing behavior
    const relModulePath = item.source.replace(/\./g, "/");
    const candidateBase = normalizePath(relModulePath);
    const resolved = resolvePythonModuleCandidate(candidateBase, filesByPath);
    if (resolved) {
      return [
        {
          ...item,
          resolvedPath: resolved,
          resolutionMethod: "ast_relative",
        },
      ];
    }
    return [
      {
        ...item,
        resolvedPath: null,
        resolutionMethod: "external_package",
      },
    ];
  }

  const dots = leadingDotsMatch[1].length;
  const modulePart = leadingDotsMatch[2];
  const importingDir = path.posix.dirname(normalizedImportingPath);
  const dirSegments =
    importingDir === "." || importingDir === "" ? [] : importingDir.split("/");
  const upLevels = dots - 1;

  // Dot count goes above the repo root -> no edge, do not throw
  if (upLevels > dirSegments.length) {
    return [
      {
        ...item,
        resolvedPath: null,
        resolutionMethod: "unresolved",
      },
    ];
  }

  const baseDir = dirSegments.slice(0, dirSegments.length - upLevels).join("/");

  // Relative import with an explicit module path: e.g. `from .pkg import y` or `from .mod import a as b`
  if (modulePart) {
    const relModulePath = modulePart.replace(/\./g, "/");
    const candidateBase = normalizePath(
      baseDir ? path.posix.join(baseDir, relModulePath) : relModulePath
    );
    const resolved = resolvePythonModuleCandidate(candidateBase, filesByPath);
    if (resolved) {
      return [
        {
          ...item,
          resolvedPath: resolved,
          resolutionMethod: "ast_relative",
          confidence: "observed",
        },
      ];
    }
    return [
      {
        ...item,
        resolvedPath: null,
        resolutionMethod: "unresolved",
      },
    ];
  }

  // Relative import without module path: e.g. `from . import x`, `from .. import z`, `from . import (a, b)`
  const packageInitPath = normalizePath(
    baseDir ? path.posix.join(baseDir, "__init__.py") : "__init__.py"
  );
  const canFallbackToInit =
    Boolean(packageInitPath) &&
    packageInitPath !== normalizedImportingPath &&
    filesByPath.has(packageInitPath);

  const importedNames = item.importedNames ?? [];
  if (importedNames.length === 0) {
    // e.g. `from . import *`
    if (canFallbackToInit) {
      return [
        {
          ...item,
          resolvedPath: packageInitPath,
          resolutionMethod: "ast_relative",
          confidence: "observed",
        },
      ];
    }
    return [
      {
        ...item,
        resolvedPath: null,
        resolutionMethod: "unresolved",
      },
    ];
  }

  return importedNames.map((name) => {
    const candidateBase = normalizePath(
      baseDir ? path.posix.join(baseDir, name) : name
    );
    const directTarget = resolvePythonModuleCandidate(candidateBase, filesByPath);
    if (directTarget) {
      return {
        ...item,
        importedNames: [name],
        resolvedPath: directTarget,
        resolutionMethod: "ast_relative",
        confidence: "observed",
      };
    }

    if (canFallbackToInit) {
      return {
        ...item,
        importedNames: [name],
        resolvedPath: packageInitPath,
        resolutionMethod: "heuristic",
        confidence: "likely",
      };
    }

    return {
      ...item,
      importedNames: [name],
      resolvedPath: null,
      resolutionMethod: "unresolved",
    };
  });
}

export function resolveImports(
  importingFile: SourceFile,
  imports: CodeImport[],
  repositoryFiles: SourceFile[],
  workspacePackages?: Map<string, WorkspacePackageInfo>,
  options?: ResolveImportsOptions
): ResolvedImport[] {
  const filesByPath =
    options?.filesByPath ??
    new Set(repositoryFiles.map((file) => normalizePath(file.path)));

  const tsConfig =
    options?.rootDirectory !== undefined
      ? findNearestTsConfig(
          importingFile.path,
          options.rootDirectory,
          options.tsconfigCache ?? createTsConfigCache()
        )
      : null;

  return imports.flatMap((item) => {
    // 0. Python module & relative imports (.py)
    if (importingFile.extension === ".py") {
      return resolvePythonImportsForItem(importingFile.path, item, filesByPath);
    }

    // 1. Relative imports
    if (item.source.startsWith(".")) {
      const basePath = normalizePath(
        path.posix.join(
          path.posix.dirname(normalizePath(importingFile.path)),
          item.source
        )
      );

      const importExtension = path.posix.extname(basePath).toLowerCase();

      if (STATIC_ASSET_EXTENSIONS.has(importExtension)) {
        return {
          ...item,
          resolvedPath: null,
          resolutionMethod: "static_asset",
        };
      }

      const resolvedPath =
        buildFileCandidates(basePath).find((candidate) =>
          filesByPath.has(candidate)
        ) ?? null;

      return {
        ...item,
        resolvedPath,
        resolutionMethod: resolvedPath !== null ? "ast_relative" : "unresolved",
      };
    }

    // 2. Internal monorepo packages
    if (workspacePackages && workspacePackages.size > 0) {
      const directMatch = workspacePackages.get(item.source);
      if (directMatch) {
        const normEntry = normalizePath(directMatch.entryPoint);
        let matchedPath: string | undefined = filesByPath.has(normEntry)
          ? normEntry
          : undefined;

        if (!matchedPath && directMatch.exports && "." in directMatch.exports) {
          const rootExport = extractExportTargetString(directMatch.exports["."]);
          if (rootExport) {
            for (const mapped of mapDistTargetToSource(rootExport)) {
              const cand = normalizePath(path.posix.join(directMatch.directory, mapped));
              const found = buildFileCandidates(cand).find((c) => filesByPath.has(c));
              if (found) {
                matchedPath = found;
                break;
              }
            }
          }
        }

        if (!matchedPath) {
          for (const fallbackBase of [
            normalizePath(path.posix.join(directMatch.directory, "src")),
            normalizePath(directMatch.directory),
          ]) {
            const found = buildFileCandidates(fallbackBase).find((c) => filesByPath.has(c));
            if (found) {
              matchedPath = found;
              break;
            }
          }
        }

        if (matchedPath) {
          return {
            ...item,
            resolvedPath: matchedPath,
            resolutionMethod: "monorepo_workspace",
          };
        }
      }

      for (const [pkgName, pkgInfo] of workspacePackages.entries()) {
        if (item.source.startsWith(pkgName + "/")) {
          const subPath = item.source.slice(pkgName.length + 1);
          const resolvedSub = resolveWorkspaceSubpath(
            pkgInfo,
            subPath,
            filesByPath
          );
          if (resolvedSub) {
            return {
              ...item,
              resolvedPath: resolvedSub,
              resolutionMethod: "monorepo_workspace",
            };
          }
        }
      }
    }

    // 3. Nearest tsconfig.json baseUrl / paths alias resolution
    if (tsConfig) {
      const aliasResolved = resolveWithTsConfig(
        item.source,
        tsConfig,
        filesByPath
      );
      if (aliasResolved) {
        return {
          ...item,
          resolvedPath: aliasResolved,
          resolutionMethod: "tsconfig_alias",
        };
      }
    }

    // 4. External third-party packages
    return {
      ...item,
      resolvedPath: null,
      resolutionMethod: "external_package",
    };
  });
}
