import path from "node:path";
import { readFile } from "node:fs/promises";
import ts from "typescript";
import { analyzeRepository } from "../services/api/src/services/repositoryAnalyzer.js";

interface EdgeMetrics {
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  precision: number;
  recall: number;
  f1: number;
  falsePositiveEdges: string[];
  falseNegativeEdges: string[];
}

const JS_TS_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
]);

function normalizePosix(p: string): string {
  return p.replace(/\\/g, "/");
}

function isTestPath(relPath: string): boolean {
  const lower = relPath.toLowerCase();
  return (
    lower.includes("/tests/") ||
    lower.includes("/__tests__/") ||
    lower.endsWith(".test.ts") ||
    lower.endsWith(".test.tsx") ||
    lower.endsWith(".spec.ts") ||
    lower.endsWith(".spec.tsx")
  );
}

function getCompilerGroundTruthEdges(
  repoRoot: string,
  sourceFiles: readonly string[],
  contentsByFile: ReadonlyMap<string, string>
): Set<string> {
  const sourceFileSet = new Set(sourceFiles);
  const edges = new Set<string>();

  const compilerOptions: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    jsx: ts.JsxEmit.ReactJSX,
    allowJs: true,
    paths: {
      "@repograph/shared-types": ["packages/shared-types/src/index.ts"],
    },
    baseUrl: repoRoot,
  };

  const host: ts.ModuleResolutionHost = {
    fileExists: (fileName) => {
      const rel = normalizePosix(path.relative(repoRoot, fileName));
      return sourceFileSet.has(rel) || ts.sys.fileExists(fileName);
    },
    readFile: (fileName) => {
      const rel = normalizePosix(path.relative(repoRoot, fileName));
      return contentsByFile.get(rel) ?? ts.sys.readFile(fileName);
    },
    directoryExists: (dirName) => ts.sys.directoryExists(dirName),
    getCurrentDirectory: () => repoRoot,
    getDirectories: (dirName) => ts.sys.getDirectories(dirName),
  };

  for (const relFile of sourceFiles) {
    const content = contentsByFile.get(relFile);
    if (!content) continue;

    const absFile = path.resolve(repoRoot, relFile);
    const preProcessed = ts.preProcessFile(content, true, true);

    for (const imp of preProcessed.importedFiles) {
      const specifier = imp.fileName;
      const resolved = ts.resolveModuleName(
        specifier,
        absFile,
        compilerOptions,
        host
      );

      const resolvedFileName = resolved.resolvedModule?.resolvedFileName;
      if (!resolvedFileName) continue;

      const targetRel = normalizePosix(path.relative(repoRoot, resolvedFileName));
      if (sourceFileSet.has(targetRel) && targetRel !== relFile) {
        edges.add(`${relFile} -> ${targetRel}`);
      }
    }
  }

  return edges;
}

function computeMetrics(
  predicted: ReadonlySet<string>,
  groundTruth: ReadonlySet<string>
): EdgeMetrics {
  const falsePositiveEdges: string[] = [];
  const falseNegativeEdges: string[] = [];
  let truePositives = 0;

  for (const edge of predicted) {
    if (groundTruth.has(edge)) {
      truePositives += 1;
    } else {
      falsePositiveEdges.push(edge);
    }
  }

  for (const edge of groundTruth) {
    if (!predicted.has(edge)) {
      falseNegativeEdges.push(edge);
    }
  }

  const falsePositives = falsePositiveEdges.length;
  const falseNegatives = falseNegativeEdges.length;
  const precision =
    truePositives + falsePositives > 0
      ? truePositives / (truePositives + falsePositives)
      : 1;
  const recall =
    truePositives + falseNegatives > 0
      ? truePositives / (truePositives + falseNegatives)
      : 1;
  const f1 =
    precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

  return {
    truePositives,
    falsePositives,
    falseNegatives,
    precision,
    recall,
    f1,
    falsePositiveEdges: falsePositiveEdges.sort(),
    falseNegativeEdges: falseNegativeEdges.sort(),
  };
}

async function main() {
  const targetArg = process.argv[2];
  const repoRoot = path.resolve(targetArg ?? process.cwd());
  const repoName = path.basename(repoRoot) || "RepoGraph";
  const isSelfRepo = !targetArg;

  const analysis = await analyzeRepository(repoRoot, repoName);

  const sourceFiles = analysis.files
    .map((f) => ({
      path: normalizePosix(f.path),
      ext: f.extension.toLowerCase(),
    }))
    .filter(({ path: p, ext }) => {
      if (!JS_TS_EXTENSIONS.has(ext) || isTestPath(p)) {
        return false;
      }
      if (isSelfRepo) {
        return (
          p.startsWith("services/api/src/") ||
          p.startsWith("apps/web/src/") ||
          p.startsWith("packages/shared-types/src/")
        );
      }
      return true;
    })
    .map(({ path: p }) => p)
    .sort();

  const sourceFileSet = new Set(sourceFiles);
  const contentsByFile = new Map<string, string>();
  for (const rel of sourceFiles) {
    contentsByFile.set(rel, await readFile(path.resolve(repoRoot, rel), "utf8"));
  }

  const predictedEdges = new Set<string>();
  for (const edge of analysis.graph.edges) {
    const src = normalizePosix(edge.source);
    const tgt = normalizePosix(edge.target);
    if (sourceFileSet.has(src) && sourceFileSet.has(tgt) && src !== tgt) {
      predictedEdges.add(`${src} -> ${tgt}`);
    }
  }

  const groundTruthEdges = getCompilerGroundTruthEdges(
    repoRoot,
    sourceFiles,
    contentsByFile
  );

  const metrics = computeMetrics(predictedEdges, groundTruthEdges);

  console.log(
    `${repoName} Edge Accuracy (vs. TypeScript Compiler Resolution)`
  );
  console.log("=".repeat(64));
  console.log(`Target Root:       ${repoRoot}`);
  console.log(`Total Repo Files:  ${analysis.files.length} (all supported languages)`);
  console.log(`JS/TS Scope:       ${sourceFiles.length} non-test JS/TS/TSX files`);
  console.log(`Predicted Edges:   ${predictedEdges.size}`);
  console.log(`Ground Truth:      ${groundTruthEdges.size}`);
  console.log(`True Positives:    ${metrics.truePositives}`);
  console.log(`False Positives:   ${metrics.falsePositives}`);
  console.log(`False Negatives:   ${metrics.falseNegatives}`);
  console.log(`Precision:         ${(metrics.precision * 100).toFixed(2)}%`);
  console.log(`Recall:            ${(metrics.recall * 100).toFixed(2)}%`);
  console.log(`F1 Score:          ${(metrics.f1 * 100).toFixed(2)}%`);

  if (metrics.falsePositiveEdges.length > 0) {
    console.log("\nFalse Positives:");
    for (const e of metrics.falsePositiveEdges) console.log(`  + ${e}`);
  }
  if (metrics.falseNegativeEdges.length > 0) {
    console.log("\nFalse Negatives:");
    for (const e of metrics.falseNegativeEdges) console.log(`  - ${e}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
