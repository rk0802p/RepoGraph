import { describe, it } from "node:test";
import assert from "node:assert/strict";
import cytoscape from "cytoscape";
import type {
  AnalyzedFile,
  ChangeImpactReport,
  DependencyGraph,
} from "@repograph/shared-types";
import {
  buildClusterMembership,
  buildCytoscapeElements,
  FOLDER_GROUPING_THRESHOLD,
  getCollapsedFolderForFile,
  resolveAutoExpandTransition,
} from "../src/utils/graphElements.js";
import {
  applyImpactHighlightsToCy,
  computeClusterImpactSummary,
  formatClusterImpactLabel,
  selectImpactedClustersToExpand,
} from "../src/utils/clusterImpact.js";
import { applyIncrementalFolderChange } from "../src/components/graph/graphLayouts.js";

function makeGroupedGraph(specs: Array<{ path: string }>, edges: DependencyGraph["edges"] = []): {
  graph: DependencyGraph;
  files: AnalyzedFile[];
} {
  const nodes = specs.map((s) => ({
    id: s.path,
    path: s.path,
    language: "TypeScript",
    extension: ".ts",
  }));
  const files: AnalyzedFile[] = nodes.map((n) => ({
    path: n.path,
    language: "TypeScript",
    extension: ".ts",
    lines: 10,
    sizeBytes: 100,
    imports: [],
    symbols: [],
  }));
  return { graph: { nodes, edges }, files };
}

function makeReport(
  changedFile: string,
  impactedFiles: ChangeImpactReport["impactedFiles"]
): ChangeImpactReport {
  return {
    changedFile,
    totalImpactedFiles: impactedFiles.length,
    directImpactCount: impactedFiles.filter((f) => f.relationship === "direct").length,
    transitiveImpactCount: impactedFiles.filter((f) => f.relationship === "transitive").length,
    impactedFiles,
  };
}

describe("computeClusterImpactSummary", () => {
  it("handles empty or null report and membership", () => {
    const nodes = [{ id: "src/a.ts", path: "src/a.ts", language: "TypeScript", extension: ".ts" }];
    const membership = buildClusterMembership(nodes);
    assert.equal(computeClusterImpactSummary(membership, null).size, 0);
    assert.equal(computeClusterImpactSummary(null, makeReport("src/a.ts", [])).size, 0);
  });

  it("enforces severity precedence changed (root) > direct > transitive and counts impacted files", () => {
    const nodes = [
      { id: "src/core/root.ts", path: "src/core/root.ts", language: "TypeScript", extension: ".ts" },
      { id: "src/core/helper.ts", path: "src/core/helper.ts", language: "TypeScript", extension: ".ts" },
      { id: "src/feat/a.ts", path: "src/feat/a.ts", language: "TypeScript", extension: ".ts" },
      { id: "src/feat/b.ts", path: "src/feat/b.ts", language: "TypeScript", extension: ".ts" },
      { id: "src/leaf/c.ts", path: "src/leaf/c.ts", language: "TypeScript", extension: ".ts" },
    ];
    const membership = buildClusterMembership(nodes, 150, 6);
    const report = makeReport("src/core/root.ts", [
      {
        path: "src/core/helper.ts",
        relationship: "direct",
        distance: 1,
        dependencyChain: ["src/core/root.ts", "src/core/helper.ts"],
      },
      {
        path: "src/feat/a.ts",
        relationship: "transitive",
        distance: 2,
        dependencyChain: ["src/core/root.ts", "src/core/helper.ts", "src/feat/a.ts"],
      },
      {
        path: "src/feat/b.ts",
        relationship: "direct",
        distance: 1,
        dependencyChain: ["src/core/root.ts", "src/feat/b.ts"],
      },
      {
        path: "src/leaf/c.ts",
        relationship: "transitive",
        distance: 2,
        dependencyChain: ["src/core/root.ts", "src/feat/b.ts", "src/leaf/c.ts"],
      },
      {
        path: "outside/unknown.ts",
        relationship: "direct",
        distance: 1,
        dependencyChain: ["src/core/root.ts", "outside/unknown.ts"],
      },
    ]);

    const summary = computeClusterImpactSummary(membership, report);
    assert.deepEqual(summary.get("folder:(root)"), {
      level: "changed",
      impactedCount: 4,
      hasRoot: true,
    });
    assert.equal(summary.size, 1);
  });

  it("maps adaptive/nested clusters accurately and preserves severity precedence", () => {
    const specs: Array<{ id: string; path: string; language: string; extension: string }> = [
      ...Array.from({ length: 160 }, (_, i) => ({
        id: `packages/vite/src/node/ssr/mod_${i}.ts`,
        path: `packages/vite/src/node/ssr/mod_${i}.ts`,
        language: "TypeScript",
        extension: ".ts",
      })),
      ...Array.from({ length: 10 }, (_, i) => ({
        id: `packages/vite/src/node/plugins/plug_${i}.ts`,
        path: `packages/vite/src/node/plugins/plug_${i}.ts`,
        language: "TypeScript",
        extension: ".ts",
      })),
      {
        id: "packages/shared/util.ts",
        path: "packages/shared/util.ts",
        language: "TypeScript",
        extension: ".ts",
      },
    ];
    const membership = buildClusterMembership(specs, 1, 6);
    assert.equal(
      membership.pathToFolder.get("packages/vite/src/node/ssr/mod_0.ts"),
      "packages/vite/src/node/ssr"
    );
    assert.equal(
      membership.pathToFolder.get("packages/vite/src/node/plugins/plug_0.ts"),
      "packages/vite/src/node/plugins"
    );
    assert.equal(membership.pathToFolder.get("packages/shared/util.ts"), "packages/shared");

    const report = makeReport("packages/vite/src/node/ssr/mod_0.ts", [
      {
        path: "packages/vite/src/node/ssr/mod_1.ts",
        relationship: "direct",
        distance: 1,
        dependencyChain: [
          "packages/vite/src/node/ssr/mod_0.ts",
          "packages/vite/src/node/ssr/mod_1.ts",
        ],
      },
      {
        path: "packages/vite/src/node/plugins/plug_0.ts",
        relationship: "transitive",
        distance: 2,
        dependencyChain: [
          "packages/vite/src/node/ssr/mod_0.ts",
          "packages/vite/src/node/ssr/mod_1.ts",
          "packages/vite/src/node/plugins/plug_0.ts",
        ],
      },
      {
        path: "packages/vite/src/node/plugins/plug_1.ts",
        relationship: "direct",
        distance: 1,
        dependencyChain: [
          "packages/vite/src/node/ssr/mod_0.ts",
          "packages/vite/src/node/plugins/plug_1.ts",
        ],
      },
      {
        path: "packages/shared/util.ts",
        relationship: "transitive",
        distance: 2,
        dependencyChain: [
          "packages/vite/src/node/ssr/mod_0.ts",
          "packages/vite/src/node/plugins/plug_1.ts",
          "packages/shared/util.ts",
        ],
      },
      {
        path: "not/in/graph.ts",
        relationship: "direct",
        distance: 1,
        dependencyChain: ["packages/vite/src/node/ssr/mod_0.ts", "not/in/graph.ts"],
      },
    ]);

    const summary = computeClusterImpactSummary(membership, report);
    assert.deepEqual(summary.get("folder:packages/vite/src/node/ssr"), {
      level: "changed",
      impactedCount: 1,
      hasRoot: true,
    });
    assert.deepEqual(summary.get("folder:packages/vite/src/node/plugins"), {
      level: "direct",
      impactedCount: 2,
      hasRoot: false,
    });
    assert.deepEqual(summary.get("folder:packages/shared"), {
      level: "transitive",
      impactedCount: 1,
      hasRoot: false,
    });
    assert.equal(summary.size, 3);
  });
});

describe("applyImpactHighlightsToCy (headless Cytoscape)", () => {
  it("highlights collapsed clusters, survives expand/collapse, marks aggregated impact edges, and clears cleanly", () => {
    const specs: Array<{ path: string }> = [
      { path: "alpha/root.ts" },
      { path: "alpha/helper.ts" },
      { path: "beta/consumer.ts" },
      { path: "gamma/unrelated.ts" },
      ...Array.from({ length: FOLDER_GROUPING_THRESHOLD + 10 }, (_, i) => ({
        path: `filler/mod_${i}.ts`,
      })),
    ];
    const edges: DependencyGraph["edges"] = [
      {
        id: "e-impact",
        source: "beta/consumer.ts",
        target: "alpha/root.ts",
        importSource: "../alpha/root",
        startLine: 1,
        relationType: "IMPORTS",
        resolutionMethod: "ast_relative",
        confidence: "observed",
      },
      {
        id: "e-unrelated",
        source: "gamma/unrelated.ts",
        target: "beta/consumer.ts",
        importSource: "../beta/consumer",
        startLine: 1,
        relationType: "IMPORTS",
        resolutionMethod: "ast_relative",
        confidence: "observed",
      },
    ];

    const { graph, files } = makeGroupedGraph(specs, edges);
    const expanded = new Set<string>();
    const initialBuilt = buildCytoscapeElements(graph, files, { expandedFolders: expanded });
    assert.equal(initialBuilt.isGrouped, true);
    assert.ok(initialBuilt.clusterMembership);

    const cy = cytoscape({
      headless: true,
      elements: initialBuilt.elements,
    });

    const report = makeReport("alpha/root.ts", [
      {
        path: "alpha/helper.ts",
        relationship: "direct",
        distance: 1,
        dependencyChain: ["alpha/root.ts", "alpha/helper.ts"],
      },
      {
        path: "beta/consumer.ts",
        relationship: "direct",
        distance: 1,
        dependencyChain: ["alpha/root.ts", "beta/consumer.ts"],
      },
    ]);

    // 1. Impact applied while collapsed
    applyImpactHighlightsToCy(cy, report, initialBuilt.clusterMembership, expanded);
    const alphaCluster = cy.getElementById("folder:alpha");
    const betaCluster = cy.getElementById("folder:beta");
    const gammaCluster = cy.getElementById("folder:gamma");

    assert.equal(alphaCluster.hasClass("impact-changed"), true);
    assert.equal(alphaCluster.hasClass("dimmed"), false);
    assert.equal(alphaCluster.data("displayLabel"), "alpha (2)\nroot + 1 impacted");

    assert.equal(betaCluster.hasClass("impact-direct"), true);
    assert.equal(betaCluster.hasClass("dimmed"), false);
    assert.equal(betaCluster.data("displayLabel"), "beta (1)\n1 impacted");

    assert.equal(gammaCluster.hasClass("dimmed"), true);
    assert.equal(gammaCluster.data("displayLabel"), undefined);

    const impactFolderEdge = cy.getElementById("folderEdge:folder:beta->folder:alpha");
    const unrelatedFolderEdge = cy.getElementById("folderEdge:folder:gamma->folder:beta");
    assert.equal(impactFolderEdge.hasClass("impact-path"), true);
    assert.equal(impactFolderEdge.hasClass("dimmed"), false);
    assert.equal(unrelatedFolderEdge.hasClass("impact-path"), false);
    assert.equal(unrelatedFolderEdge.hasClass("dimmed"), true);

    // 2. Expand "alpha" incrementally: child nodes highlighted, expanded folder box not dimmed, no badge
    const nextExpanded = new Set<string>(["alpha"]);
    const expandedBuilt = buildCytoscapeElements(graph, files, { expandedFolders: nextExpanded });
    applyIncrementalFolderChange(cy, expandedBuilt.elements, expanded, nextExpanded, "concentric");
    applyImpactHighlightsToCy(cy, report, expandedBuilt.clusterMembership, nextExpanded);

    const alphaExpandedBox = cy.getElementById("folder:alpha");
    assert.equal(alphaExpandedBox.hasClass("folder-expanded"), true);
    assert.equal(alphaExpandedBox.hasClass("dimmed"), false);
    assert.equal(alphaExpandedBox.hasClass("impact-changed"), false);
    assert.equal(alphaExpandedBox.data("displayLabel"), undefined);

    assert.equal(cy.getElementById("alpha/root.ts").hasClass("impact-changed"), true);
    assert.equal(cy.getElementById("alpha/helper.ts").hasClass("impact-direct"), true);

    // 3. Collapse "alpha" back: cluster highlight and displayLabel return
    const collapsedAgain = new Set<string>();
    const collapsedBuilt = buildCytoscapeElements(graph, files, {
      expandedFolders: collapsedAgain,
    });
    applyIncrementalFolderChange(
      cy,
      collapsedBuilt.elements,
      nextExpanded,
      collapsedAgain,
      "concentric"
    );
    applyImpactHighlightsToCy(cy, report, collapsedBuilt.clusterMembership, collapsedAgain);

    const alphaCollapsedAgain = cy.getElementById("folder:alpha");
    assert.equal(alphaCollapsedAgain.hasClass("folder-cluster"), true);
    assert.equal(alphaCollapsedAgain.hasClass("impact-changed"), true);
    assert.equal(alphaCollapsedAgain.data("displayLabel"), "alpha (2)\nroot + 1 impacted");

    // 4. Clear impact: labels and classes restored
    applyImpactHighlightsToCy(cy, null, collapsedBuilt.clusterMembership, collapsedAgain);
    assert.equal(alphaCollapsedAgain.hasClass("impact-changed"), false);
    assert.equal(alphaCollapsedAgain.hasClass("dimmed"), false);
    assert.equal(alphaCollapsedAgain.data("displayLabel"), undefined);
    assert.equal(betaCluster.hasClass("impact-direct"), false);
    assert.equal(gammaCluster.hasClass("dimmed"), false);
    assert.equal(cy.edges(".impact-path").length, 0);

    cy.destroy();
  });

  it("applies impact highlights in O(N) time on an ~1,800-node grouped graph", () => {
    const N = 1800;
    const specs = Array.from({ length: N }, (_, i) => ({
      path: `packages/pkg_${Math.floor(i / 60)}/src/mod_${i}.ts`,
    }));
    const edges: DependencyGraph["edges"] = Array.from({ length: N - 1 }, (_, i) => ({
      id: `e-${i}`,
      source: specs[i + 1].path,
      target: specs[i].path,
      importSource: "./mod",
      startLine: 1,
      relationType: "IMPORTS" as const,
      resolutionMethod: "ast_relative" as const,
      confidence: "observed" as const,
    }));
    const { graph, files } = makeGroupedGraph(specs, edges);

    const collapsedSet = new Set<string>();
    const builtCollapsed = buildCytoscapeElements(graph, files, { expandedFolders: collapsedSet });
    const cyCollapsed = cytoscape({ headless: true, elements: builtCollapsed.elements });

    const impactedFiles = Array.from({ length: 120 }, (_, i) => ({
      path: specs[i + 1].path,
      relationship: (i < 15 ? "direct" : "transitive") as "direct" | "transitive",
      distance: i < 15 ? 1 : 2,
      dependencyChain: [specs[0].path, specs[i + 1].path],
    }));
    const report = makeReport(specs[0].path, impactedFiles);

    const t0 = performance.now();
    applyImpactHighlightsToCy(cyCollapsed, report, builtCollapsed.clusterMembership, collapsedSet);
    const collapsedMs = performance.now() - t0;
    cyCollapsed.destroy();

    const allFolders = new Set(builtCollapsed.clusterMembership?.folderNodes.keys() ?? []);
    const builtExpanded = buildCytoscapeElements(graph, files, { expandedFolders: allFolders });
    const cyExpanded = cytoscape({ headless: true, elements: builtExpanded.elements });

    const t1 = performance.now();
    applyImpactHighlightsToCy(cyExpanded, report, builtExpanded.clusterMembership, allFolders);
    const expandedMs = performance.now() - t1;
    cyExpanded.destroy();

    console.log(
      `[timing 1800 nodes] collapsed=${collapsedMs.toFixed(2)}ms (${builtCollapsed.elements.length} elems), expanded=${expandedMs.toFixed(2)}ms (${builtExpanded.elements.length} elems)`
    );
    assert.ok(collapsedMs < 500, `Expected collapsed apply < 500ms, got ${collapsedMs.toFixed(2)}ms`);
    assert.ok(expandedMs < 500, `Expected expanded apply < 500ms, got ${expandedMs.toFixed(2)}ms`);
  });

  it("formats deep folder displayLabel on two lines so impact badge never truncates", () => {
    const label = formatClusterImpactLabel("packages/vite/src/node/__tests__ (22)", {
      level: "changed",
      impactedCount: 2,
      hasRoot: true,
    });
    const [line1, line2] = label.split("\n");
    assert.ok(line1.length <= 28, `Expected line1 <= 28 chars, got ${line1.length}`);
    assert.ok(line1.includes("…"));
    assert.equal(line2, "root + 2 impacted");
  });

  it("selectImpactedClustersToExpand excludes expanded folders and enforces 300-node / 15-cluster caps", () => {
    const specs: Array<{ id: string; path: string; language: string; extension: string }> = [];
    const impactedFiles: ChangeImpactReport["impactedFiles"] = [];
    for (let c = 0; c < 18; c += 1) {
      for (let f = 0; f < 30; f += 1) {
        const p = `pkg_${String(c).padStart(2, "0")}/file_${f}.ts`;
        specs.push({ id: p, path: p, language: "TypeScript", extension: ".ts" });
      }
      if (c > 0) {
        const target = `pkg_${String(c).padStart(2, "0")}/file_0.ts`;
        impactedFiles.push({
          path: target,
          relationship: c <= 5 ? "direct" : "transitive",
          distance: c <= 5 ? 1 : 2,
          dependencyChain: ["pkg_00/file_0.ts", target],
        });
      }
    }

    const membership = buildClusterMembership(specs, 1, 6);
    const report = makeReport("pkg_00/file_0.ts", impactedFiles);

    // 18 clusters * 30 nodes = 540 nodes > 300 cap -> should cap at 10 clusters (300 nodes)
    const plan = selectImpactedClustersToExpand(membership, report, new Set());
    assert.equal(plan.totalCollapsedCount, 18);
    assert.equal(plan.capped, true);
    assert.equal(plan.folderKeys.length, 10);
    assert.equal(plan.projectedNodes, 300);
    assert.equal(plan.folderKeys[0], "pkg_00");

    // When pkg_00 is already expanded, it is excluded
    const planAfterExpand = selectImpactedClustersToExpand(membership, report, new Set(["pkg_00"]));
    assert.equal(planAfterExpand.totalCollapsedCount, 17);
    assert.equal(planAfterExpand.folderKeys.includes("pkg_00"), false);
  });
});

describe("auto-expand on file selection", () => {
  it("resolves collapsed folder on transition, ignores manual re-collapse for same file, and no-ops for visible/unknown/ungrouped", () => {
    const specs = [
      { id: "alpha/one.ts", path: "alpha/one.ts", language: "TypeScript", extension: ".ts" },
      { id: "beta/two.ts", path: "beta/two.ts", language: "TypeScript", extension: ".ts" },
    ];
    const membership = buildClusterMembership(specs, 1, 6);

    // 1. Transition to a file inside a collapsed cluster -> expands "alpha"
    const t1 = resolveAutoExpandTransition(null, "alpha/one.ts", membership, new Set());
    assert.equal(t1.nextHandledPath, "alpha/one.ts");
    assert.equal(t1.folderToExpand, "alpha");

    // 2. User manually collapses "alpha" while same file stays selected -> no re-expand
    const t2 = resolveAutoExpandTransition(t1.nextHandledPath, "alpha/one.ts", membership, new Set());
    assert.equal(t2.nextHandledPath, "alpha/one.ts");
    assert.equal(t2.folderToExpand, null);

    // 3. Selecting an already-expanded folder's file -> no-op
    assert.equal(getCollapsedFolderForFile(membership, "beta/two.ts", new Set(["beta"])), null);

    // 4. Selecting an unknown/truncated file or ungrouped graph (null membership) -> no-op
    assert.equal(getCollapsedFolderForFile(membership, "missing/file.ts", new Set()), null);
    assert.equal(getCollapsedFolderForFile(null, "alpha/one.ts", new Set()), null);
  });

  it("auto-expand preserves active impact highlights on opened cluster and child nodes", () => {
    const specs: Array<{ path: string }> = [
      { path: "alpha/root.ts" },
      { path: "alpha/child.ts" },
      ...Array.from({ length: FOLDER_GROUPING_THRESHOLD + 5 }, (_, i) => ({
        path: `filler/mod_${i}.ts`,
      })),
    ];
    const { graph, files } = makeGroupedGraph(specs);
    const expanded = new Set<string>();
    const initial = buildCytoscapeElements(graph, files, { expandedFolders: expanded });
    const cy = cytoscape({ headless: true, elements: initial.elements });

    const report = makeReport("alpha/root.ts", [
      {
        path: "alpha/child.ts",
        relationship: "direct",
        distance: 1,
        dependencyChain: ["alpha/root.ts", "alpha/child.ts"],
      },
    ]);

    applyImpactHighlightsToCy(cy, report, initial.clusterMembership, expanded);

    const { folderToExpand } = resolveAutoExpandTransition(
      null,
      "alpha/child.ts",
      initial.clusterMembership,
      expanded
    );
    assert.equal(folderToExpand, "alpha");

    const nextExpanded = new Set<string>([folderToExpand!]);
    const expandedBuilt = buildCytoscapeElements(graph, files, { expandedFolders: nextExpanded });
    applyIncrementalFolderChange(cy, expandedBuilt.elements, expanded, nextExpanded, "concentric");
    applyImpactHighlightsToCy(
      cy,
      report,
      expandedBuilt.clusterMembership,
      nextExpanded,
      "alpha/child.ts"
    );

    assert.equal(cy.getElementById("folder:alpha").hasClass("folder-expanded"), true);
    assert.equal(cy.getElementById("folder:alpha").hasClass("dimmed"), false);
    assert.equal(cy.getElementById("alpha/root.ts").hasClass("impact-changed"), true);
    assert.equal(cy.getElementById("alpha/child.ts").hasClass("impact-direct"), true);
    assert.equal(cy.getElementById("alpha/child.ts").hasClass("selected"), true);

    cy.destroy();
  });
});
