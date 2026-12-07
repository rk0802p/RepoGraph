import type { Core } from "cytoscape";
import type { ChangeImpactReport } from "@repograph/shared-types";
import type { ClusterMembership } from "./graphElements";

export type ImpactSeverityLevel = "changed" | "direct" | "transitive";

export interface ClusterImpactSummary {
  level: ImpactSeverityLevel;
  impactedCount: number;
  hasRoot: boolean;
}

const LEVEL_PRIORITY: Record<ImpactSeverityLevel, number> = {
  transitive: 1,
  direct: 2,
  changed: 3,
};

function mergeLevel(
  current: ImpactSeverityLevel | undefined,
  incoming: ImpactSeverityLevel
): ImpactSeverityLevel {
  if (!current) return incoming;
  return LEVEL_PRIORITY[incoming] > LEVEL_PRIORITY[current] ? incoming : current;
}

/**
 * Summarizes change-impact severity and affected file counts per adaptive folder
 * cluster (`folder:<folderKey>`) using the precomputed `ClusterMembership`.
 */
export function computeClusterImpactSummary(
  membership: ClusterMembership | null | undefined,
  impactReport: ChangeImpactReport | null | undefined
): Map<string, ClusterImpactSummary> {
  const summary = new Map<string, ClusterImpactSummary>();
  if (!membership || !impactReport) {
    return summary;
  }

  const rootFolder = membership.pathToFolder.get(impactReport.changedFile);
  if (rootFolder) {
    const clusterId = `folder:${rootFolder}`;
    summary.set(clusterId, {
      level: "changed",
      impactedCount: 0,
      hasRoot: true,
    });
  }

  for (const impacted of impactReport.impactedFiles) {
    const folderKey = membership.pathToFolder.get(impacted.path);
    if (!folderKey) continue;

    const clusterId = `folder:${folderKey}`;
    const incomingLevel: ImpactSeverityLevel =
      impacted.relationship === "direct" ? "direct" : "transitive";
    const existing = summary.get(clusterId);
    if (existing) {
      existing.level = mergeLevel(existing.level, incomingLevel);
      existing.impactedCount += 1;
    } else {
      summary.set(clusterId, {
        level: incomingLevel,
        impactedCount: 1,
        hasRoot: false,
      });
    }
  }

  return summary;
}

export function formatClusterImpactLabel(
  baseLabel: string,
  summary: ClusterImpactSummary
): string {
  if (summary.hasRoot && summary.impactedCount > 0) {
    return `${baseLabel} · root + ${summary.impactedCount} impacted`;
  }
  if (summary.hasRoot) {
    return `${baseLabel} · root`;
  }
  return `${baseLabel} · ${summary.impactedCount} impacted`;
}

/**
 * Applies impact classes, collapsed-cluster badges, and edge highlights in place
 * on an existing Cytoscape instance without mutating `elementsSignature`.
 * Returns `true` if an impact report was applied, `false` if none is active.
 */
export function applyImpactHighlightsToCy(
  cy: Core,
  impactReport: ChangeImpactReport | null | undefined,
  clusterMembership: ClusterMembership | null | undefined,
  expandedFolders: Set<string>,
  selectedFilePath?: string | null
): boolean {
  const allNodes = cy.nodes();
  const allEdges = cy.edges();

  allNodes.removeClass(
    "dimmed impact-changed impact-direct impact-transitive neighbor-connected neighbor-outgoing neighbor-incoming selected"
  );
  allEdges.removeClass(
    "dimmed impact-path edge-connected edge-outgoing edge-incoming"
  );
  cy.nodes("[displayLabel]").removeData("displayLabel");

  if (!impactReport) {
    return false;
  }

  allNodes.addClass("dimmed");
  allEdges.addClass("dimmed");

  const changedNode = cy.getElementById(impactReport.changedFile);
  if (changedNode.length > 0) {
    changedNode.removeClass("dimmed").addClass("impact-changed");
  }

  for (const impacted of impactReport.impactedFiles) {
    const node = cy.getElementById(impacted.path);
    if (node.length > 0) {
      node.removeClass("dimmed");
      if (impacted.relationship === "direct") {
        node.addClass("impact-direct");
      } else {
        node.addClass("impact-transitive");
      }
    }
  }

  const clusterSummary = computeClusterImpactSummary(clusterMembership, impactReport);
  for (const [clusterId, entry] of clusterSummary.entries()) {
    const clusterNode = cy.getElementById(clusterId);
    if (clusterNode.length === 0) continue;

    clusterNode.removeClass("dimmed");
    if (clusterNode.hasClass("folder-cluster")) {
      clusterNode.addClass(`impact-${entry.level}`);
      const baseLabel = String(clusterNode.data("label") ?? clusterId);
      clusterNode.data("displayLabel", formatClusterImpactLabel(baseLabel, entry));
    }
  }

  const resolveEndpoint = (filePath: string): string => {
    const folderKey = clusterMembership?.pathToFolder.get(filePath);
    if (folderKey && !expandedFolders.has(folderKey)) {
      return `folder:${folderKey}`;
    }
    return filePath;
  };

  const pathEdgeKeys = new Set<string>();
  for (const item of impactReport.impactedFiles) {
    const chain = item.dependencyChain;
    for (let i = 0; i < chain.length - 1; i += 1) {
      const dep = chain[i];
      const importer = chain[i + 1];
      if (!dep || !importer) continue;
      const effDep = resolveEndpoint(dep);
      const effImporter = resolveEndpoint(importer);
      if (effDep === effImporter) continue;
      pathEdgeKeys.add(`${effImporter}\u0000${effDep}`);
      pathEdgeKeys.add(`${effDep}\u0000${effImporter}`);
    }
  }

  allEdges.forEach((edge) => {
    const key = `${edge.data("source")}\u0000${edge.data("target")}`;
    if (pathEdgeKeys.has(key)) {
      edge.removeClass("dimmed").addClass("impact-path");
    }
  });

  if (selectedFilePath) {
    const selectedNode = cy.getElementById(selectedFilePath);
    if (selectedNode.length > 0) {
      selectedNode.addClass("selected");
    }
  }

  return true;
}
