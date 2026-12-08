import type cytoscape from "cytoscape";
import type { AnalyzedFile, DependencyGraph } from "@repograph/shared-types";

export const FOLDER_GROUPING_THRESHOLD = 500;
export const DEFAULT_MAX_CLUSTER_SIZE = 150;
export const DEFAULT_MAX_CLUSTER_DEPTH = 6;

export interface ClusterMembership {
  folderNodes: Map<string, Array<{ id: string; path: string; language: string; extension: string }>>;
  nodeIdToFolder: Map<string, string>;
  pathToFolder: Map<string, string>;
}

export interface BuiltGraphElements {
  elements: cytoscape.ElementDefinition[];
  signature: string;
  fileByPath: Map<string, AnalyzedFile>;
  isGrouped: boolean;
  folderCount: number;
  visibleNodeCount: number;
  clusterMembership: ClusterMembership | null;
}

export interface BuildGraphElementsOptions {
  expandedFolders?: Set<string>;
  groupingThreshold?: number;
  maxClusterSize?: number;
  maxClusterDepth?: number;
}

function getFileBaseName(filePath: string): string {
  return filePath.split("/").pop() ?? filePath;
}

function getDirParts(filePath: string): string[] {
  const normalized = filePath.replace(/\\/g, "/");
  const lastSlash = normalized.lastIndexOf("/");
  if (lastSlash <= 0) return [];
  return normalized.slice(0, lastSlash).split("/").filter(Boolean);
}

/**
 * Adaptively groups nodes by directory, recursively splitting any cluster
 * larger than `maxClusterSize` (default 150) up to `maxClusterDepth` (default 6).
 */
export function groupNodesByAdaptiveFolders<T extends { path: string }>(
  nodes: T[],
  maxClusterSize: number = DEFAULT_MAX_CLUSTER_SIZE,
  maxDepth: number = DEFAULT_MAX_CLUSTER_DEPTH
): Map<string, T[]> {
  const result = new Map<string, T[]>();

  function splitBucket(bucket: T[], depth: number, fallbackKey: string): void {
    if (bucket.length <= maxClusterSize || depth > maxDepth) {
      const existing = result.get(fallbackKey);
      if (existing) existing.push(...bucket);
      else result.set(fallbackKey, [...bucket]);
      return;
    }

    const subBuckets = new Map<string, T[]>();
    for (const item of bucket) {
      const dirParts = getDirParts(item.path);
      const subKey =
        dirParts.length === 0
          ? "(root)"
          : dirParts.slice(0, Math.min(depth, dirParts.length)).join("/");
      let arr = subBuckets.get(subKey);
      if (!arr) {
        arr = [];
        subBuckets.set(subKey, arr);
      }
      arr.push(item);
    }

    for (const [subKey, items] of subBuckets.entries()) {
      if (items.length > maxClusterSize && depth < maxDepth) {
        const hasDeeper = items.some((it) => getDirParts(it.path).length > depth);
        if (hasDeeper) {
          splitBucket(items, depth + 1, subKey);
          continue;
        }
      }
      const existing = result.get(subKey);
      if (existing) existing.push(...items);
      else result.set(subKey, items);
    }
  }

  splitBucket(nodes, 1, "(root)");
  return result;
}

/**
 * Builds the adaptive folder cluster membership maps once so element building,
 * impact summarization, and future auto-expand helpers share exact ownership.
 */
export function buildClusterMembership<
  T extends { id: string; path: string; language: string; extension: string },
>(
  nodes: T[],
  maxClusterSize: number = DEFAULT_MAX_CLUSTER_SIZE,
  maxDepth: number = DEFAULT_MAX_CLUSTER_DEPTH
): {
  folderNodes: Map<string, T[]>;
  nodeIdToFolder: Map<string, string>;
  pathToFolder: Map<string, string>;
} {
  const folderNodes = groupNodesByAdaptiveFolders(nodes, maxClusterSize, maxDepth);
  const nodeIdToFolder = new Map<string, string>();
  const pathToFolder = new Map<string, string>();
  for (const [folderKey, members] of folderNodes.entries()) {
    for (const node of members) {
      nodeIdToFolder.set(node.id, folderKey);
      pathToFolder.set(node.path, folderKey);
    }
  }
  return { folderNodes, nodeIdToFolder, pathToFolder };
}

/**
 * Returns the collapsed `folderKey` owning `filePath`, or `null` if the graph is
 * ungrouped, `filePath` is absent, or its cluster is already expanded.
 */
export function getCollapsedFolderForFile(
  clusterMembership: ClusterMembership | null | undefined,
  filePath: string | null | undefined,
  expandedFolders: Set<string>
): string | null {
  if (!clusterMembership || !filePath) return null;
  const folderKey = clusterMembership.pathToFolder.get(filePath);
  if (!folderKey || expandedFolders.has(folderKey)) return null;
  return folderKey;
}

/**
 * Transition-only auto-expand guard: returns the `folderKey` to expand only
 * when `nextPath` differs from `lastHandledPath` and lives in a collapsed cluster.
 */
export function resolveAutoExpandTransition(
  lastHandledPath: string | null,
  nextPath: string | null,
  clusterMembership: ClusterMembership | null | undefined,
  expandedFolders: Set<string>
): { nextHandledPath: string | null; folderToExpand: string | null } {
  if (lastHandledPath === nextPath) {
    return { nextHandledPath: lastHandledPath, folderToExpand: null };
  }
  return {
    nextHandledPath: nextPath,
    folderToExpand: getCollapsedFolderForFile(clusterMembership, nextPath, expandedFolders),
  };
}

/**
 * Builds Cytoscape node/edge definitions in O(N + E) using a Map lookup.
 * When `graphData.nodes.length > groupingThreshold` (default 500), collapses
 * folders by default and expands only folders in `expandedFolders`.
 */
export function buildCytoscapeElements(
  graphData: DependencyGraph | null | undefined,
  files: AnalyzedFile[],
  options: BuildGraphElementsOptions = {}
): BuiltGraphElements {
  const fileByPath = new Map<string, AnalyzedFile>();
  for (const file of files) {
    fileByPath.set(file.path, file);
  }

  if (!graphData || graphData.nodes.length === 0) {
    return {
      elements: [],
      signature: "",
      fileByPath,
      isGrouped: false,
      folderCount: 0,
      visibleNodeCount: 0,
      clusterMembership: null,
    };
  }

  const threshold = options.groupingThreshold ?? FOLDER_GROUPING_THRESHOLD;
  const expandedFolders = options.expandedFolders ?? new Set<string>();
  const isGrouped = graphData.nodes.length > threshold;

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

  if (!isGrouped) {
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
      const confidence = edge.confidence || "observed";

      mix(id);
      mix(edge.source);
      mix(edge.target);
      mix(edge.importSource);
      mix(String(edge.startLine));
      mix(relationType);
      mix(resolutionMethod);
      mix(confidence);

      edges[i] = {
        data: {
          id,
          source: edge.source,
          target: edge.target,
          importSource: edge.importSource,
          startLine: edge.startLine,
          relationType,
          resolutionMethod,
          confidence,
        },
        classes: resolutionMethod === "monorepo_workspace" ? "edge-cross-pkg" : "",
      };
    }

    const signature = `flat:${graphData.nodes.length}:${graphData.edges.length}:${(hash >>> 0).toString(16)}`;
    return {
      elements: [...nodes, ...edges],
      signature,
      fileByPath,
      isGrouped: false,
      folderCount: 0,
      visibleNodeCount: nodes.length,
      clusterMembership: null,
    };
  }

  // Grouped mode (> 500 nodes): adaptive folder clustering, collapsed by default
  const clusterMembership = buildClusterMembership(
    graphData.nodes,
    options.maxClusterSize ?? DEFAULT_MAX_CLUSTER_SIZE,
    options.maxClusterDepth ?? DEFAULT_MAX_CLUSTER_DEPTH
  );
  const { folderNodes, nodeIdToFolder } = clusterMembership;

  const elements: cytoscape.ElementDefinition[] = [];
  let visibleNodeCount = 0;

  for (const [folderKey, members] of folderNodes.entries()) {
    const folderId = `folder:${folderKey}`;
    const isExpanded = expandedFolders.has(folderKey);
    let totalSymbols = 0;
    const langCounts = new Map<string, number>();

    for (const m of members) {
      const f = fileByPath.get(m.path);
      totalSymbols += f?.symbols.length ?? 0;
      langCounts.set(m.language, (langCounts.get(m.language) ?? 0) + 1);
    }

    let dominantLanguage = "TypeScript";
    let maxLangCount = -1;
    for (const [lang, cnt] of langCounts.entries()) {
      if (cnt > maxLangCount) {
        maxLangCount = cnt;
        dominantLanguage = lang;
      }
    }

    if (!isExpanded) {
      mix(folderId);
      mix(`collapsed:${members.length}:${totalSymbols}`);
      visibleNodeCount += 1;
      elements.push({
        data: {
          id: folderId,
          label: `${folderKey} (${members.length})`,
          folderKey,
          isFolderCluster: true,
          fileCount: members.length,
          symbolCount: totalSymbols,
          language: dominantLanguage,
        },
        classes: "folder-cluster",
      });
    } else {
      mix(folderId);
      mix(`expanded:${members.length}`);
      elements.push({
        data: {
          id: folderId,
          label: `${folderKey} (${members.length})`,
          folderKey,
          isFolderExpanded: true,
          fileCount: members.length,
          symbolCount: totalSymbols,
          language: dominantLanguage,
        },
        classes: "folder-expanded",
      });

      for (const m of members) {
        const f = fileByPath.get(m.path);
        const symbolCount = f?.symbols.length ?? 0;
        mix(m.id);
        mix(m.path);
        mix(String(symbolCount));
        visibleNodeCount += 1;
        elements.push({
          data: {
            id: m.id,
            parent: folderId,
            label: getFileBaseName(m.path),
            fullPath: m.path,
            language: m.language,
            extension: m.extension,
            symbolCount,
          },
        });
      }
    }
  }

  // Aggregate edges for collapsed folders; preserve file-level edges for expanded endpoints
  const aggregatedEdgeIndex = new Map<string, number>();
  for (let i = 0; i < graphData.edges.length; i += 1) {
    const edge = graphData.edges[i];
    const srcFolder = nodeIdToFolder.get(edge.source);
    const dstFolder = nodeIdToFolder.get(edge.target);
    const srcExpanded = srcFolder ? expandedFolders.has(srcFolder) : true;
    const dstExpanded = dstFolder ? expandedFolders.has(dstFolder) : true;

    const effSource = srcExpanded || !srcFolder ? edge.source : `folder:${srcFolder}`;
    const effTarget = dstExpanded || !dstFolder ? edge.target : `folder:${dstFolder}`;

    if (effSource === effTarget) continue;

    const edgeConfidence = edge.confidence || "observed";

    if (srcExpanded && dstExpanded) {
      const id = edge.id || `edge-${i}`;
      mix(id);
      mix(effSource);
      mix(effTarget);
      mix(edgeConfidence);
      elements.push({
        data: {
          id,
          source: effSource,
          target: effTarget,
          importSource: edge.importSource,
          startLine: edge.startLine,
          relationType: edge.relationType || "IMPORTS",
          resolutionMethod: edge.resolutionMethod || "ast_relative",
          confidence: edgeConfidence,
        },
        classes: edge.resolutionMethod === "monorepo_workspace" ? "edge-cross-pkg" : "",
      });
    } else {
      const aggKey = `${effSource}->${effTarget}`;
      const existingIdx = aggregatedEdgeIndex.get(aggKey);
      if (existingIdx !== undefined) {
        const prev = elements[existingIdx].data as Record<string, unknown>;
        prev.edgeCount = Number(prev.edgeCount ?? 1) + 1;
        // Strongest certainty wins: observed > likely > uncertain
        const prevConf = String(prev.confidence ?? "observed");
        if (
          edgeConfidence === "observed" ||
          (edgeConfidence === "likely" && prevConf === "uncertain")
        ) {
          prev.confidence = edgeConfidence;
        }
      } else {
        aggregatedEdgeIndex.set(aggKey, elements.length);
        mix(aggKey);
        mix(edgeConfidence);
        elements.push({
          data: {
            id: `folderEdge:${aggKey}`,
            source: effSource,
            target: effTarget,
            relationType: "IMPORTS",
            resolutionMethod: "ast_relative",
            confidence: edgeConfidence,
            edgeCount: 1,
          },
          classes: "folder-edge",
        });
      }
    }
  }

  const signature = `grouped:${folderNodes.size}:${visibleNodeCount}:${elements.length}:${(hash >>> 0).toString(16)}`;
  return {
    elements,
    signature,
    fileByPath,
    isGrouped: true,
    folderCount: folderNodes.size,
    visibleNodeCount,
    clusterMembership,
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
      da.parent !== db.parent ||
      da.fullPath !== db.fullPath ||
      da.symbolCount !== db.symbolCount ||
      da.fileCount !== db.fileCount ||
      da.edgeCount !== db.edgeCount ||
      da.source !== db.source ||
      da.target !== db.target ||
      da.relationType !== db.relationType ||
      da.resolutionMethod !== db.resolutionMethod ||
      da.confidence !== db.confidence
    ) {
      return false;
    }
  }
  return true;
}
