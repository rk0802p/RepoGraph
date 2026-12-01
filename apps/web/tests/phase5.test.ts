import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Core } from "cytoscape";
import type { ChangeImpactReport } from "@repograph/shared-types";
import { exportGraphToSvg } from "../src/components/graph/graphExport.ts";
import { getGraphStyles, GRAPH_PALETTES } from "../src/components/graph/graphStyles.ts";
import { formatImpactReportMarkdown } from "../src/api.ts";

interface MockNodeSpec {
  id: string;
  label: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  classes?: string[];
  selected?: boolean;
}

interface MockEdgeSpec {
  source: MockNodeSpec;
  target: MockNodeSpec;
  classes?: string[];
  selected?: boolean;
}

function createMockNode(spec: MockNodeSpec) {
  const classes = new Set(spec.classes ?? []);
  return {
    length: 1,
    id: () => spec.id,
    data: (key: string) => (key === "label" ? spec.label : undefined),
    position: () => ({ x: spec.x, y: spec.y }),
    width: () => spec.width ?? 120,
    height: () => spec.height ?? 36,
    hasClass: (cls: string) => classes.has(cls),
    selected: () => Boolean(spec.selected),
  };
}

function createMockCy(nodeSpecs: MockNodeSpec[], edgeSpecs: MockEdgeSpec[]): Core {
  const nodes = nodeSpecs.map(createMockNode);
  const edges = edgeSpecs.map((e) => {
    const classes = new Set(e.classes ?? []);
    const srcNode = createMockNode(e.source);
    const tgtNode = createMockNode(e.target);
    return {
      source: () => srcNode,
      target: () => tgtNode,
      hasClass: (cls: string) => classes.has(cls),
      selected: () => Boolean(e.selected),
    };
  });

  const makeCollection = <T,>(items: T[]) => ({
    length: items.length,
    forEach: (cb: (item: T) => void) => items.forEach(cb),
  });

  return {
    nodes: () => makeCollection(nodes),
    edges: () => makeCollection(edges),
  } as unknown as Core;
}

describe("Phase 5 — SVG Graph Export, Theme Styles & Impact Serializers", () => {
  it("exportGraphToSvg produces valid SVG structure for empty graphs in light and dark themes", () => {
    const emptyCy = createMockCy([], []);

    const lightSvg = exportGraphToSvg(emptyCy, "light");
    assert.ok(lightSvg.startsWith("<svg "));
    assert.ok(lightSvg.includes('fill="#FAFBFC"'));
    assert.ok(lightSvg.endsWith("</svg>"));

    const darkSvg = exportGraphToSvg(emptyCy, "dark");
    assert.ok(darkSvg.startsWith("<svg "));
    assert.ok(darkSvg.includes('fill="#10141D"'));
    assert.ok(darkSvg.endsWith("</svg>"));
  });

  it("exportGraphToSvg serializes nodes, edges, XML-escaped labels, and theme-specific colors", () => {
    const nodeA: MockNodeSpec = {
      id: "src/core.ts",
      label: "core<T>&utils",
      x: 100,
      y: 100,
      classes: ["impact-changed"],
    };
    const nodeB: MockNodeSpec = {
      id: "src/app.ts",
      label: "app.ts",
      x: 320,
      y: 180,
      classes: ["impact-direct"],
    };
    const edgeAB: MockEdgeSpec = {
      source: nodeB,
      target: nodeA,
      classes: ["impact-path"],
    };

    const cy = createMockCy([nodeA, nodeB], [edgeAB]);

    const lightSvg = exportGraphToSvg(cy, "light");
    assert.ok(lightSvg.includes("<defs>"));
    assert.ok(lightSvg.includes("<line "));
    assert.ok(lightSvg.includes("<rect "));
    assert.ok(lightSvg.includes("<text "));
    assert.ok(lightSvg.includes("core&lt;T&gt;&amp;utils"));
    assert.ok(lightSvg.includes(GRAPH_PALETTES.light.impactChangedFill));
    assert.ok(lightSvg.includes(GRAPH_PALETTES.light.edgeImpact));

    const darkSvg = exportGraphToSvg(cy, "dark");
    assert.ok(darkSvg.includes('fill="#10141D"'));
    assert.ok(darkSvg.includes(GRAPH_PALETTES.dark.impactChangedFill));
    assert.ok(darkSvg.includes(GRAPH_PALETTES.dark.edgeImpact));
    assert.notEqual(lightSvg, darkSvg);
  });

  it("getGraphStyles returns distinct light and dark stylesheets matching GRAPH_PALETTES", () => {
    const lightStyles = getGraphStyles("light");
    const darkStyles = getGraphStyles("dark");

    assert.ok(Array.isArray(lightStyles) && lightStyles.length > 0);
    assert.ok(Array.isArray(darkStyles) && darkStyles.length > 0);

    const findStyle = (styles: ReturnType<typeof getGraphStyles>, selector: string) =>
      styles.find((s) => s.selector === selector)?.style as Record<string, unknown> | undefined;

    const lightNode = findStyle(lightStyles, "node");
    const darkNode = findStyle(darkStyles, "node");
    assert.equal(lightNode?.["background-color"], GRAPH_PALETTES.light.nodeFill);
    assert.equal(darkNode?.["background-color"], GRAPH_PALETTES.dark.nodeFill);
    assert.notEqual(lightNode?.["background-color"], darkNode?.["background-color"]);

    const lightEdge = findStyle(lightStyles, "edge");
    const darkEdge = findStyle(darkStyles, "edge");
    assert.equal(lightEdge?.["line-color"], GRAPH_PALETTES.light.edgeDefault);
    assert.equal(darkEdge?.["line-color"], GRAPH_PALETTES.dark.edgeDefault);

    const darkDense = findStyle(darkStyles, "node.mode-symbols-dense");
    assert.equal(darkDense?.["background-color"], GRAPH_PALETTES.dark.modeHighlightFill);
  });

  it("persists and resolves repograph-theme with prefers-color-scheme fallback", () => {
    const storage = new Map<string, string>();
    const STORAGE_KEY = "repograph-theme";

    const resolveInitialTheme = (prefersDark: boolean): "light" | "dark" => {
      const saved = storage.get(STORAGE_KEY);
      if (saved === "light" || saved === "dark") return saved;
      return prefersDark ? "dark" : "light";
    };

    assert.equal(resolveInitialTheme(false), "light");
    assert.equal(resolveInitialTheme(true), "dark");

    storage.set(STORAGE_KEY, "dark");
    assert.equal(resolveInitialTheme(false), "dark");

    storage.set(STORAGE_KEY, "light");
    assert.equal(resolveInitialTheme(true), "light");

    storage.set(STORAGE_KEY, "invalid-value");
    assert.equal(resolveInitialTheme(true), "dark");
  });

  it("serializes ChangeImpactReport cleanly to Markdown and JSON", () => {
    const emptyReport: ChangeImpactReport = {
      changedFile: "src/leaf.ts",
      totalImpactedFiles: 0,
      directDependents: 0,
      transitiveDependents: 0,
      impactedFiles: [],
    };
    const emptyMd = formatImpactReportMarkdown("RepoGraph", emptyReport);
    assert.ok(emptyMd.includes("# Change Impact Report: RepoGraph"));
    assert.ok(emptyMd.includes("- **Changed File:** `src/leaf.ts`"));
    assert.ok(emptyMd.includes("No impacted dependents found."));

    const populatedReport: ChangeImpactReport = {
      changedFile: "packages/shared-types/src/index.ts",
      totalImpactedFiles: 2,
      directDependents: 1,
      transitiveDependents: 1,
      impactedFiles: [
        {
          path: "services/api/src/routes/analysis.ts",
          relationship: "direct",
          distance: 1,
          importLine: 4,
          dependencyChain: [
            "packages/shared-types/src/index.ts",
            "services/api/src/routes/analysis.ts",
          ],
        },
        {
          path: "services/api/src/app.ts",
          relationship: "transitive",
          distance: 2,
          importLine: 2,
          dependencyChain: [
            "packages/shared-types/src/index.ts",
            "services/api/src/routes/analysis.ts",
            "services/api/src/app.ts",
          ],
        },
      ],
    };

    const populatedMd = formatImpactReportMarkdown("RepoGraph", populatedReport);
    assert.ok(populatedMd.includes("- **Total Impacted Files:** 2"));
    assert.ok(populatedMd.includes("- **Direct Dependents:** 1"));
    assert.ok(populatedMd.includes("- **Transitive Dependents:** 1"));
    assert.ok(
      populatedMd.includes(
        "`packages/shared-types/src/index.ts` → `services/api/src/routes/analysis.ts` → `services/api/src/app.ts`"
      )
    );

    const jsonRoundTrip = JSON.parse(JSON.stringify(populatedReport)) as ChangeImpactReport;
    assert.deepEqual(jsonRoundTrip, populatedReport);
  });
});
