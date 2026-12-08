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
      const existing = edgesMap.get(edgeKey);
      const itemEvidence: EdgeEvidence = {
        specifier: item.source,
        line: item.startLine,
      };
      const itemIsTypeOnly = Boolean(item.isTypeOnly);

      const isHeuristicOrDynamic =
        Boolean(item.isDynamic) || resolutionMethod === "heuristic";

      if (!existing) {
        edgesMap.set(edgeKey, {
          id: edgeKey,
          source: file.path,
          target: item.resolvedPath,
          importSource: item.source,
          startLine: item.startLine,
          relationType,
          resolutionMethod,
          confidence: isHeuristicOrDynamic ? "likely" : "observed",
          evidence: itemEvidence,
          ...(itemIsTypeOnly ? { isTypeOnly: true } : {}),
        });
      } else {
        const additional = existing.additionalEvidence ?? [];
        const duplicateEvidence =
          (existing.evidence.line === itemEvidence.line &&
            existing.evidence.specifier === itemEvidence.specifier) ||
          additional.some(
            (ev) => ev.line === itemEvidence.line && ev.specifier === itemEvidence.specifier
          );

        if (existing.isTypeOnly && !itemIsTypeOnly) {
          // Promote runtime import as primary edge evidence while preserving prior type-only evidence
          if (!duplicateEvidence) {
            additional.push(existing.evidence);
          }
          existing.evidence = itemEvidence;
          existing.importSource = item.source;
          existing.startLine = item.startLine;
          existing.relationType = relationType;
          existing.resolutionMethod = resolutionMethod;
          existing.isTypeOnly = false;
        } else {
          if (!duplicateEvidence) {
            additional.push(itemEvidence);
          }
          if (relationType === "EXPORTS_FROM" && existing.relationType !== "IMPORTS") {
            existing.relationType = "EXPORTS_FROM";
          } else if (relationType === "IMPORTS" && existing.relationType === "DYNAMIC_IMPORT") {
            existing.relationType = "IMPORTS";
          }
        }

        if (!isHeuristicOrDynamic) {
          existing.confidence = "observed";
        }
        if (additional.length > 0) {
          existing.additionalEvidence = additional;
        }
      }
    }
  }

  return { nodes, edges: Array.from(edgesMap.values()) };
}
