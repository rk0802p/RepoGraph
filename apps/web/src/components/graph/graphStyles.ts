import type { StylesheetStyle } from "cytoscape";

export type GraphTheme = "light" | "dark";

interface GraphPalette {
  canvasBg: string;
  nodeFill: string;
  nodeBorder: string;
  nodeText: string;
  nodeHoverFill: string;
  nodeHoverBorder: string;
  selectedFill: string;
  selectedBorder: string;
  selectedText: string;
  neighborOutFill: string;
  neighborOutBorder: string;
  neighborInFill: string;
  neighborInBorder: string;
  impactChangedFill: string;
  impactChangedBorder: string;
  impactDirectFill: string;
  impactDirectBorder: string;
  impactTransitiveFill: string;
  impactTransitiveBorder: string;
  edgeDefault: string;
  edgeCrossPkg: string;
  edgeOutgoing: string;
  edgeIncoming: string;
  edgeImpact: string;
  modeHighlightFill: string;
  modeHighlightBorder: string;
}

export const GRAPH_PALETTES: Record<GraphTheme, GraphPalette> = {
  light: {
    canvasBg: "#F7F6F5",
    nodeFill: "#FFFFFF",
    nodeBorder: "#8E8C88",
    nodeText: "#191919",
    nodeHoverFill: "#ECEBE9",
    nodeHoverBorder: "#6F6D69",
    selectedFill: "#F2F0FF",
    selectedBorder: "#2200FF",
    selectedText: "#2200FF",
    neighborOutFill: "#F7F6FF",
    neighborOutBorder: "#2200FF",
    neighborInFill: "#EDF7F3",
    neighborInBorder: "#146C4C",
    impactChangedFill: "#FDF1EC",
    impactChangedBorder: "#B93F10",
    impactDirectFill: "#EDF7F3",
    impactDirectBorder: "#146C4C",
    impactTransitiveFill: "#FDF5EA",
    impactTransitiveBorder: "#945407",
    edgeDefault: "#8A8884",
    edgeCrossPkg: "#2200FF",
    edgeOutgoing: "#2200FF",
    edgeIncoming: "#146C4C",
    edgeImpact: "#B93F10",
    modeHighlightFill: "#F3F0FF",
    modeHighlightBorder: "#5E3BE6",
  },
  dark: {
    canvasBg: "#111110",
    nodeFill: "#191917",
    nodeBorder: "#64635D",
    nodeText: "#F7F6F5",
    nodeHoverFill: "#222220",
    nodeHoverBorder: "#7D7C75",
    selectedFill: "#1D1F2E",
    selectedBorder: "#7E8AFF",
    selectedText: "#A6AEFF",
    neighborOutFill: "#181A26",
    neighborOutBorder: "#7E8AFF",
    neighborInFill: "#132821",
    neighborInBorder: "#34B891",
    impactChangedFill: "#2D1B14",
    impactChangedBorder: "#F0784A",
    impactDirectFill: "#132821",
    impactDirectBorder: "#34B891",
    impactTransitiveFill: "#282115",
    impactTransitiveBorder: "#E8A64E",
    edgeDefault: "#686761",
    edgeCrossPkg: "#7E8AFF",
    edgeOutgoing: "#7E8AFF",
    edgeIncoming: "#34B891",
    edgeImpact: "#F0784A",
    modeHighlightFill: "#221E33",
    modeHighlightBorder: "#A490EA",
  },
};

export interface GraphStyleOptions {
  largeGraph?: boolean;
}

/**
 * RepoGraph — Cytoscape Graph Stylesheet Specification
 * Direction: Cognition Editorial (Sharp 0px geometry, warm stone + electric cobalt)
 */
export function getGraphStyles(
  theme: GraphTheme = "light",
  options: GraphStyleOptions = {}
): StylesheetStyle[] {
  const p = GRAPH_PALETTES[theme];
  const largeGraph = Boolean(options.largeGraph);

  return [
    // 1. BASE NODE
    {
      selector: "node",
      style: {
        shape: "rectangle",
        label: "data(label)",
        color: p.nodeText,
        "font-size": "11px",
        "font-family":
          "Geist, Inter, -apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif",
        "font-weight": 500,
        "text-valign": "center",
        "text-halign": "center",
        "text-wrap": "ellipsis",
        "text-max-width": "110px",
        "background-color": p.nodeFill,
        width: 130,
        height: 36,
        "border-width": 1,
        "border-color": p.nodeBorder,
        "overlay-opacity": 0,
        "min-zoomed-font-size": largeGraph ? 10 : 8,
      },
    },

    // 2. HOVER STATE
    {
      selector: "node.hover",
      style: {
        "background-color": p.nodeHoverFill,
        "border-color": p.nodeHoverBorder,
        "border-width": 1.5,
        "min-zoomed-font-size": 0,
      },
    },

    // 3. VIEW MODE HIGHLIGHTS (Symbols / Imports)
    {
      selector: "node.mode-symbols-dense",
      style: {
        "background-color": p.modeHighlightFill,
        "border-color": p.modeHighlightBorder,
        "border-width": 2,
        width: 144,
        height: 40,
      },
    },
    {
      selector: "node.mode-symbols-light",
      style: {
        opacity: 0.72,
      },
    },
    {
      selector: "node.mode-imports-hub",
      style: {
        "background-color": p.neighborOutFill,
        "border-color": p.selectedBorder,
        "border-width": 2,
        width: 144,
        height: 40,
      },
    },
    {
      selector: "node.mode-isolated",
      style: {
        opacity: 0.4,
      },
    },

    // 4. SELECTED NODE
    {
      selector: "node:selected, node.selected",
      style: {
        "background-color": p.selectedFill,
        "border-color": p.selectedBorder,
        "border-width": 2.5,
        color: p.selectedText,
        "font-weight": 600,
        "min-zoomed-font-size": 0,
        "z-index": 20,
      },
    },

    // 5. NEIGHBORHOOD HIGHLIGHTS
    {
      selector: "node.neighbor-outgoing",
      style: {
        "border-color": p.neighborOutBorder,
        "border-width": 1.5,
        "background-color": p.neighborOutFill,
        "z-index": 10,
      },
    },
    {
      selector: "node.neighbor-incoming",
      style: {
        "border-color": p.neighborInBorder,
        "border-width": 1.5,
        "background-color": p.neighborInFill,
        "z-index": 10,
      },
    },
    {
      selector: "node.neighbor-connected",
      style: {
        "border-color": p.neighborOutBorder,
        "border-width": 1.5,
        "background-color": p.neighborOutFill,
        "z-index": 10,
      },
    },

    // 6. CHANGE IMPACT ANALYSIS STATES
    {
      selector: "node.impact-changed",
      style: {
        "background-color": p.impactChangedFill,
        "border-color": p.impactChangedBorder,
        "border-width": 2.5,
        width: 140,
        height: 38,
        color: p.impactChangedBorder,
        "font-weight": 600,
        opacity: 1,
        "text-opacity": 1,
        "z-index": 30,
      },
    },
    {
      selector: "node.impact-direct",
      style: {
        "background-color": p.impactDirectFill,
        "border-color": p.impactDirectBorder,
        "border-width": 2,
        color: p.impactDirectBorder,
        "font-weight": 600,
        opacity: 1,
        "text-opacity": 1,
        "z-index": 25,
      },
    },
    {
      selector: "node.impact-transitive",
      style: {
        "background-color": p.impactTransitiveFill,
        "border-color": p.impactTransitiveBorder,
        "border-width": 1.5,
        color: p.impactTransitiveBorder,
        opacity: 1,
        "text-opacity": 1,
        "z-index": 22,
      },
    },

    // 7. DIMMED UNCONNECTED NODES
    {
      selector: "node.dimmed",
      style: {
        opacity: 0.18,
        "text-opacity": 0.25,
      },
    },

    // 8. EDGES
    {
      selector: "edge",
      style: {
        width: 1.5,
        "line-color": p.edgeDefault,
        "target-arrow-color": p.edgeDefault,
        "target-arrow-shape": "triangle",
        "curve-style": "bezier",
        "arrow-scale": 0.85,
        opacity: 0.85,
        "line-cap": "round",
      },
    },
    {
      selector: "edge.edge-cross-pkg",
      style: {
        "line-style": "dashed",
        "line-dash-pattern": [6, 3],
        width: 1.75,
        "line-color": p.edgeCrossPkg,
        "target-arrow-color": p.edgeCrossPkg,
      },
    },
    {
      selector: 'edge[confidence = "likely"], edge[confidence = "uncertain"]',
      style: {
        "line-style": "dashed",
        "line-dash-pattern": [4, 4],
        opacity: 0.7,
      },
    },
    {
      selector: "edge:selected, edge.edge-outgoing",
      style: {
        "line-color": p.edgeOutgoing,
        "target-arrow-color": p.edgeOutgoing,
        "target-arrow-shape": "triangle",
        width: 2,
        opacity: 1,
        "arrow-scale": 1,
        "z-index": 12,
      },
    },
    {
      selector: "edge.edge-incoming",
      style: {
        "line-color": p.edgeIncoming,
        "target-arrow-color": p.edgeIncoming,
        "target-arrow-shape": "triangle",
        width: 2,
        opacity: 1,
        "arrow-scale": 1,
        "z-index": 12,
      },
    },
    {
      selector: "edge.edge-connected",
      style: {
        "line-color": p.edgeOutgoing,
        "target-arrow-color": p.edgeOutgoing,
        width: 2,
        opacity: 1,
        "arrow-scale": 1,
        "z-index": 12,
      },
    },
    {
      selector: "edge.edge-mode-imports",
      style: {
        width: 2.2,
        opacity: 1,
      },
    },
    {
      selector: "edge.impact-path",
      style: {
        "line-color": p.edgeImpact,
        "target-arrow-color": p.edgeImpact,
        width: 2.5,
        opacity: 1,
        "arrow-scale": 1.1,
        "z-index": 16,
      },
    },
    {
      selector: "edge.dimmed",
      style: {
        opacity: 0.1,
      },
    },
    {
      selector: "node.folder-cluster",
      style: {
        shape: "round-rectangle",
        width: 170,
        height: 44,
        "border-width": 2,
        "border-style": "dashed",
        "font-weight": 600,
      },
    },
    {
      selector: "node.folder-cluster[displayLabel]",
      style: {
        label: "data(displayLabel)",
        "text-wrap": "wrap",
        "text-max-width": "180px",
        width: 196,
        height: 54,
        "line-height": 1.25,
      },
    },
    {
      selector: "node.folder-expanded",
      style: {
        shape: "round-rectangle",
        "background-opacity": 0.08,
        "border-style": "dashed",
        "border-width": 1.5,
        "text-valign": "top",
        "text-margin-y": -6,
        "font-weight": 600,
        padding: "16px",
      },
    },
    {
      selector: "edge.folder-edge",
      style: {
        "line-style": "dashed",
        width: 1.8,
        opacity: 0.75,
      },
    },
  ];
}
