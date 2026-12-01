import type {
  AnalyzedFile,
  EdgeEvidence,
  DependencyNode,
  DependencyEdge,
  DependencyGraph,
} from "@repograph/shared-types";

export type { EdgeEvidence, DependencyNode, DependencyEdge, DependencyGraph };

export function buildDependencyGraph(
  files: AnalyzedFile[]
): DependencyGraph {
  const nodes: DependencyNode[] = files.map((file) => {
    let pkg: string | undefined;
    if (file.path.startsWith("packages/")) {
      pkg = file.path.split("/").slice(0, 2).join("/");
    } else if (file.path.startsWith("services/")) {
      pkg = file.path.split("/").slice(0, 2).join("/");
    } else if (file.path.startsWith("apps/")) {
      pkg = file.path.split("/").slice(0, 2).join("/");
    }

    return {
      id: file.path,
      path: file.path,
      language: file.language,
      extension: file.extension,
      ...(pkg ? { package: pkg } : {}),
    };
  });

  const filePaths = new Set(nodes.map((node) => node.path));
  const edgesMap = new Map<string, DependencyEdge>();

  for (const file of files) {
    for (const item of file.resolvedImports) {
      if (
        item.resolvedPath === null ||
        !filePaths.has(item.resolvedPath)
      ) {
        continue;
      }

      const relationType = item.isReExport
        ? "EXPORTS_FROM"
        : item.isDynamic
          ? "DYNAMIC_IMPORT"
          : "IMPORTS";

      const resolutionMethod: DependencyEdge["resolutionMethod"] =
        item.resolutionMethod === "monorepo_workspace"
          ? "monorepo_workspace"
          : item.resolutionMethod === "tsconfig_alias"
            ? "tsconfig_alias"
            : item.resolutionMethod === "heuristic"
              ? "heuristic"
              : "ast_relative";

      const edgeKey = `${file.path}->${item.resolvedPath}`;

      if (!edgesMap.has(edgeKey)) {
        edgesMap.set(edgeKey, {
          id: edgeKey,
          source: file.path,
          target: item.resolvedPath,
          importSource: item.source,
          startLine: item.startLine,
          relationType,
          resolutionMethod,
          confidence: item.isDynamic ? "likely" : "observed",
          evidence: {
            specifier: item.source,
            line: item.startLine,
          },
        });
      }
    }
  }

  return { nodes, edges: Array.from(edgesMap.values()) };
}
