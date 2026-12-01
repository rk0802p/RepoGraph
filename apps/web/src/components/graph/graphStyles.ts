import type { StylesheetStyle } from "cytoscape";

export type GraphTheme = "light" | "dark";

interface GraphPalette {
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
    nodeFill: "#FFFFFF",
    nodeBorder: "#D9DEE7",
    nodeText: "#20242D",
    nodeHoverFill: "#F1F3F6",
    nodeHoverBorder: "#D7DCE5",
    selectedFill: "#EEF1FF",
    selectedBorder: "#526BE8",
    selectedText: "#526BE8",
    neighborOutFill: "#F8F9FE",
    neighborOutBorder: "#526BE8",
    neighborInFill: "#EAF6F1",
    neighborInBorder: "#269B79",
    impactChangedFill: "#FFF5E8",
    impactChangedBorder: "#E87942",
    impactDirectFill: "#EAF6F1",
    impactDirectBorder: "#269B79",
    impactTransitiveFill: "#FFF5E8",
    impactTransitiveBorder: "#D99037",
    edgeDefault: "#BFC7D4",
    edgeCrossPkg: "#526BE8",
    edgeOutgoing: "#526BE8",
    edgeIncoming: "#269B79",
    edgeImpact: "#E87942",
    modeHighlightFill: "#F2EEFC",
    modeHighlightBorder: "#8973D5",
  },
  dark: {
    nodeFill: "#1A1F2B",
    nodeBorder: "#323B4F",
    nodeText: "#EDF1F7",
    nodeHoverFill: "#212736",
    nodeHoverBorder: "#45516B",
    selectedFill: "#242D47",
    selectedBorder: "#6C83F7",
    selectedText: "#A3B4FC",
    neighborOutFill: "#1D2436",
    neighborOutBorder: "#6C83F7",
    neighborInFill: "#152B25",
    neighborInBorder: "#34B891",
    impactChangedFill: "#2E1E17",
    impactChangedBorder: "#F08A55",
    impactDirectFill: "#152B25",
    impactDirectBorder: "#34B891",
    impactTransitiveFill: "#2D2418",
    impactTransitiveBorder: "#E8A64E",
    edgeDefault: "#4A556E",
    edgeCrossPkg: "#6C83F7",
    edgeOutgoing: "#6C83F7",
    edgeIncoming: "#34B891",
    edgeImpact: "#F08A55",
    modeHighlightFill: "#252038",
    modeHighlightBorder: "#A490EA",
  },
};

/**
 * RepoGraph 2.0 — Cytoscape Graph Stylesheet Specification
 * Direction: Linear × Vercel × Raycast (Soft Precision)
 */
export function getGraphStyles(theme: GraphTheme = "light"): StylesheetStyle[] {
  const p = GRAPH_PALETTES[theme];

  return [
    // 1. BASE NODE
    {
      selector: "node",
      style: {
        shape: "round-rectangle",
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
        "min-zoomed-font-size": 8,
      },
    },

    // 2. HOVER STATE
    {
      selector: "node.hover",
      style: {
        "background-color": p.nodeHoverFill,
        "border-color": p.nodeHoverBorder,
        "border-width": 1.5,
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
      selector: "edge:selected, edge.edge-outgoing",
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
      selector: "edge.edge-incoming",
      style: {
        "line-color": p.edgeIncoming,
        "target-arrow-color": p.edgeIncoming,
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
  ];
}
