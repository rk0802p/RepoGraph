
import type {
  DependencyEdge,
  DependencyGraph,
  ImpactedFile,
  ChangeImpactReport,
} from "@repograph/shared-types";

export type { ImpactedFile, ChangeImpactReport };

export type ImpactAnalysisResult =
  | {
      success: true;
      report: ChangeImpactReport;
    }
  | {
      success: false;
      error: string;
    };

type DependentEdge = {
  dependentPath: string;
  dependencyPath: string;
  edge: DependencyEdge;
};

export function analyzeChangeImpact(
  graph: DependencyGraph,
  changedFile: string
): ImpactAnalysisResult {
  const normalizedPath = changedFile.replace(/\\/g, "/").replace(/^\.\/+/, "");
  return analyzeMultiFileChangeImpact(graph, [normalizedPath]);
}

export function analyzeMultiFileChangeImpact(
  graph: DependencyGraph,
  changedFiles: string[]
): ImpactAnalysisResult {
  const normalizedInputs = Array.from(
    new Set(
      changedFiles
        .map((f) => f.replace(/\\/g, "/").replace(/^\.\/+/, ""))
        .filter((f) => f.length > 0)
    )
  );

  const nodePaths = new Set(graph.nodes.map((node) => node.path));
  const validChangedFiles = normalizedInputs.filter((f) => nodePaths.has(f));

  if (validChangedFiles.length === 0) {
    const label = normalizedInputs[0] ?? "";
    return {
      success: false,
      error: `File "${label}" was not found in the dependency graph.`,
    };
  }

  /*
   * Graph edges point from importer to dependency:
   *
   *   App.tsx -> api.ts
   *
   * If api.ts changes, App.tsx may be affected.
   * Therefore, impact analysis traverses edges in reverse.
   */
  const dependentsByDependency = new Map<string, DependentEdge[]>();

  for (const edge of graph.edges) {
    const dependentEdge: DependentEdge = {
      dependentPath: edge.source,
      dependencyPath: edge.target,
      edge,
    };

    const existing = dependentsByDependency.get(edge.target) ?? [];
    existing.push(dependentEdge);
    dependentsByDependency.set(edge.target, existing);
  }

  /*
   * Breadth-first search ensures the first discovered path to a file
   * has the shortest dependency distance. Store parent pointers to avoid
   * cloning dependencyChain arrays on every queued node.
   */
  const queue: Array<{
    path: string;
    distance: number;
    importLine: number;
    isTypeOnly: boolean;
  }> = validChangedFiles.map((filePath) => ({
    path: filePath,
    distance: 0,
    importLine: 0,
    isTypeOnly: false,
  }));

  const visited = new Set<string>(validChangedFiles);
  const parents = new Map<string, { parent: string; line: number; isTypeOnly: boolean }>();
  const discoveredByPath = new Map<
    string,
    { path: string; distance: number; importLine: number; isTypeOnly: boolean }
  >();

  for (let index = 0; index < queue.length; index += 1) {
    const current = queue[index];

    if (!current) {
      continue;
    }

    const dependentEdges =
      dependentsByDependency.get(current.path) ?? [];

    for (const dependentEdge of dependentEdges) {
      const dependentPath = dependentEdge.dependentPath;
      const edgeTypeOnly = Boolean(dependentEdge.edge.isTypeOnly);
      const pathTypeOnly =
        current.distance === 0 ? edgeTypeOnly : current.isTypeOnly || edgeTypeOnly;
      const distance = current.distance + 1;

      if (visited.has(dependentPath)) {
        // If we already visited at the same distance via a type-only path,
        // upgrade to a runtime path if one exists.
        const existing = discoveredByPath.get(dependentPath);
        if (existing && existing.distance === distance && existing.isTypeOnly && !pathTypeOnly) {
          existing.isTypeOnly = false;
          existing.importLine = dependentEdge.edge.startLine;
          parents.set(dependentPath, {
            parent: current.path,
            line: dependentEdge.edge.startLine,
            isTypeOnly: false,
          });
        }
        continue;
      }

      visited.add(dependentPath);

      parents.set(dependentPath, {
        parent: current.path,
        line: dependentEdge.edge.startLine,
        isTypeOnly: pathTypeOnly,
      });

      const entry = {
        path: dependentPath,
        distance,
        importLine: dependentEdge.edge.startLine,
        isTypeOnly: pathTypeOnly,
      };
      discoveredByPath.set(dependentPath, entry);

      queue.push(entry);
    }
  }

  const impactedFiles: ImpactedFile[] = Array.from(discoveredByPath.values()).map((item) => {
    const dependencyChain: string[] = [];
    let cursor: string | undefined = item.path;
    while (cursor !== undefined) {
      dependencyChain.push(cursor);
      cursor = parents.get(cursor)?.parent;
    }
    dependencyChain.reverse();

    return {
      path: item.path,
      distance: item.distance,
      relationship: item.distance === 1 ? "direct" : "transitive",
      dependencyChain,
      importLine: item.importLine,
      ...(item.isTypeOnly ? { isTypeOnly: true } : {}),
    };
  });

  impactedFiles.sort(
    (a, b) =>
      a.distance - b.distance ||
      a.path.localeCompare(b.path)
  );

  const directDependents = impactedFiles.filter(
    (file) => file.relationship === "direct"
  ).length;

  return {
    success: true,
    report: {
      changedFile: validChangedFiles[0],
      totalImpactedFiles: impactedFiles.length,
      directDependents,
      transitiveDependents:
        impactedFiles.length - directDependents,
      impactedFiles,
    },
  };
}
