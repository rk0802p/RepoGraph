import type { StylesheetStyle } from "cytoscape";

/**
 * RepoGraph 2.0 — Cytoscape Graph Stylesheet Specification
 * Direction: Linear × Vercel × Raycast (Soft Precision)
 * Authority: docs/frontend-redesign/DESIGN_SPEC.md
 *
 * Implements the non-destructive layered node styling model:
 * Layer 1: Selection outline / ring (#526BE8)
 * Layer 2: Semantic state borders (Root #E87942, Dependent #269B79, Default #D9DEE7)
 * Layer 3: Soft tinted backgrounds (#FFF5E8, #EAF6F1, #F1F3F6, #FFFFFF)
 * Layer 4: Precision typography & badges
 */
export function getGraphStyles(): StylesheetStyle[] {
  return [
    // 1. BASE NODE (Compact White Card: 130px x 36px, 7px radius)
    {
      selector: "node",
      style: {
        shape: "round-rectangle",
        label: "data(label)",
        color: "#20242D",
        "font-size": "11px",
        "font-family": "Geist, Inter, -apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif",
        "font-weight": 500,
        "text-valign": "center",
        "text-halign": "center",
        "text-wrap": "ellipsis",
        "text-max-width": "110px",
        "background-color": "#FFFFFF",
        width: 130,
        height: 36,
        "border-width": 1,
        "border-color": "#D9DEE7",
        "overlay-opacity": 0,
        "min-zoomed-font-size": 8,
      },
    },

    // 2. HOVER STATE
    {
      selector: "node.hover",
      style: {
        "background-color": "#F1F3F6",
        "border-color": "#D7DCE5",
        "border-width": 1.5,
      },
    },

    // 3. SELECTED NODE (Blue Selection Ring: 2.5px #526BE8, Soft Blue Fill #EEF1FF)
    {
      selector: "node:selected, node.selected",
      style: {
        "background-color": "#EEF1FF",
        "border-color": "#526BE8",
        "border-width": 2.5,
        color: "#526BE8",
        "font-weight": 600,
        "z-index": 20,
      },
    },

    // 4. NEIGHBORHOOD HIGHLIGHTS (When a node is selected)
    // Outgoing dependencies (files this file imports) -> Restrained Blue tint
    {
      selector: "node.neighbor-outgoing",
      style: {
        "border-color": "#526BE8",
        "border-width": 1.5,
        "background-color": "#F8F9FE",
        "z-index": 10,
      },
    },
    // Incoming dependents (files that import this file) -> Teal tint
    {
      selector: "node.neighbor-incoming",
      style: {
        "border-color": "#269B79",
        "border-width": 1.5,
        "background-color": "#EAF6F1",
        "z-index": 10,
      },
    },
    // General connected neighbor
    {
      selector: "node.neighbor-connected",
      style: {
        "border-color": "#526BE8",
        "border-width": 1.5,
        "background-color": "#F8F9FE",
        "z-index": 10,
      },
    },

    // 5. CHANGE IMPACT ANALYSIS STATES
    // Root change node: Burnt orange border (#E87942), soft orange fill (#FFF5E8)
    {
      selector: "node.impact-changed",
      style: {
        "background-color": "#FFF5E8",
        "border-color": "#E87942",
        "border-width": 2.5,
        width: 140,
        height: 38,
        color: "#E87942",
        "font-weight": 600,
        opacity: 1,
        "text-opacity": 1,
        "z-index": 30,
      },
    },
    // Direct dependent node: Teal border (#269B79), soft teal fill (#EAF6F1)
    {
      selector: "node.impact-direct",
      style: {
        "background-color": "#EAF6F1",
        "border-color": "#269B79",
        "border-width": 2,
        color: "#269B79",
        "font-weight": 600,
        opacity: 1,
        "text-opacity": 1,
        "z-index": 25,
      },
    },
    // Transitive dependent node: Amber border (#D99037), soft amber fill (#FFF5E8)
    {
      selector: "node.impact-transitive",
      style: {
        "background-color": "#FFF5E8",
        "border-color": "#D99037",
        "border-width": 1.5,
        color: "#D99037",
        opacity: 1,
        "text-opacity": 1,
        "z-index": 22,
      },
    },

    // 6. DIMMED UNCONNECTED NODES (Focus Mode)
    {
      selector: "node.dimmed",
      style: {
        opacity: 0.18,
        "text-opacity": 0.25,
      },
    },

    // 7. EDGES: DIRECTIONAL SEMANTICS (A imports B => A -> B)
    // Default Import Edge: Neutral Grey (#BFC7D4), Triangle Arrowhead
    {
      selector: "edge",
      style: {
        width: 1.5,
        "line-color": "#BFC7D4",
        "target-arrow-color": "#BFC7D4",
        "target-arrow-shape": "triangle",
        "curve-style": "bezier",
        "arrow-scale": 0.85,
        opacity: 0.85,
        "line-cap": "round",
      },
    },

    // Cross-package / monorepo workspace dependency
    {
      selector: "edge.edge-cross-pkg",
      style: {
        "line-style": "dashed",
        "line-dash-pattern": [6, 3],
        width: 1.75,
        "line-color": "#526BE8",
        "target-arrow-color": "#526BE8",
      },
    },

    // Selected edge or outgoing dependency from selected file -> Restrained Blue
    {
      selector: "edge:selected, edge.edge-outgoing",
      style: {
        "line-color": "#526BE8",
        "target-arrow-color": "#526BE8",
        width: 2,
        opacity: 1,
        "arrow-scale": 1,
        "z-index": 12,
      },
    },

    // Incoming dependent edge to selected file -> Teal
    {
      selector: "edge.edge-incoming",
      style: {
        "line-color": "#269B79",
        "target-arrow-color": "#269B79",
        width: 2,
        opacity: 1,
        "arrow-scale": 1,
        "z-index": 12,
      },
    },

    // General connected edge
    {
      selector: "edge.edge-connected",
      style: {
        "line-color": "#526BE8",
        "target-arrow-color": "#526BE8",
        width: 2,
        opacity: 1,
        "arrow-scale": 1,
        "z-index": 12,
      },
    },

    // Impact traversal path edge: Burnt orange (#E87942), 2.5px solid
    {
      selector: "edge.impact-path",
      style: {
        "line-color": "#E87942",
        "target-arrow-color": "#E87942",
        width: 2.5,
        opacity: 1,
        "arrow-scale": 1.1,
        "z-index": 16,
      },
    },

    // Dimmed edge
    {
      selector: "edge.dimmed",
      style: {
        opacity: 0.1,
      },
    },
  ];
}
