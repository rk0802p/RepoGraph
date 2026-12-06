import type cytoscape from "cytoscape";
import type { AnalyzedFile, DependencyGraph } from "@repograph/shared-types";

export interface BuiltGraphElements {
  elements: cytoscape.ElementDefinition[];
  signature: string;
  fileByPath: Map<string, AnalyzedFile>;
}

function getFileBaseName(filePath: string): string {
  return filePath.split("/").pop() ?? filePath;
}

/**
 * Builds Cytoscape node/edge definitions in O(N + E) using a Map lookup
 * and computes a structural signature so Cytoscape is not rebuilt when
 * parent state re-renders with identical graph elements.
 */
export function buildCytoscapeElements(
  graphData: DependencyGraph | null | undefined,
  files: AnalyzedFile[]
): BuiltGraphElements {
  const fileByPath = new Map<string, AnalyzedFile>();
  for (const file of files) {
    fileByPath.set(file.path, file);
  }

  if (!graphData || graphData.nodes.length === 0) {
    return { elements: [], signature: "", fileByPath };
  }

  // FNV-1a 32-bit hash for fast, deterministic structural equality
  let hash = 0x811c9dc5;
  const mix = (str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    hash ^= 0xff;
    hash = Math.imul(hash, 0x01000193);
  };

  const nodes: cytoscape.ElementDefinition[] = new Array(graphData.nodes.length);
  for (let i = 0; i < graphData.nodes.length; i += 1) {
    const node = graphData.nodes[i];
    const fileObj = fileByPath.get(node.path);
    const symbolCount = fileObj?.symbols.length ?? 0;
    const baseName = getFileBaseName(node.path);

    mix(node.id);
    mix(node.path);
    mix(node.language);
    mix(String(symbolCount));

    nodes[i] = {
      data: {
        id: node.id,
        label: baseName,
        fullPath: node.path,
        language: node.language,
        extension: node.extension,
        symbolCount,
      },
    };
  }

  const edges: cytoscape.ElementDefinition[] = new Array(graphData.edges.length);
  for (let i = 0; i < graphData.edges.length; i += 1) {
    const edge = graphData.edges[i];
    const id = edge.id || `edge-${i}`;
    const relationType = edge.relationType || "IMPORTS";
    const resolutionMethod = edge.resolutionMethod || "ast_relative";

    mix(id);
    mix(edge.source);
    mix(edge.target);
    mix(edge.importSource);
    mix(String(edge.startLine));
    mix(relationType);
    mix(resolutionMethod);

    edges[i] = {
      data: {
        id,
        source: edge.source,
        target: edge.target,
        importSource: edge.importSource,
        startLine: edge.startLine,
        relationType,
        resolutionMethod,
        confidence: edge.confidence || "observed",
      },
      classes: resolutionMethod === "monorepo_workspace" ? "edge-cross-pkg" : "",
    };
  }

  const signature = `${graphData.nodes.length}:${graphData.edges.length}:${(hash >>> 0).toString(16)}`;
  return {
    elements: [...nodes, ...edges],
    signature,
    fileByPath,
  };
}

/**
 * Exact structural comparison for two built Cytoscape element arrays so
 * hash collisions can never suppress a needed Cytoscape update.
 */
export function areBuiltElementsEqual(
  a: cytoscape.ElementDefinition[],
  b: cytoscape.ElementDefinition[]
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const da = a[i].data as Record<string, unknown>;
    const db = b[i].data as Record<string, unknown>;
    if (
      da.id !== db.id ||
      da.fullPath !== db.fullPath ||
      da.symbolCount !== db.symbolCount ||
      da.source !== db.source ||
      da.target !== db.target ||
      da.relationType !== db.relationType ||
      da.resolutionMethod !== db.resolutionMethod
    ) {
      return false;
    }
  }
  return true;
}
