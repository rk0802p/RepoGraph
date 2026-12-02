import type { Core, LayoutOptions } from "cytoscape";

export type GraphLayoutName = "dagre" | "concentric" | "cose";

/**
 * Returns Cytoscape layout options for the requested algorithm.
 */
export function getLayoutConfig(name: GraphLayoutName): LayoutOptions {
  switch (name) {
    case "dagre":
      return {
        name: "dagre",
        rankDir: "TB",
        ranker: "network-simplex",
        acyclicer: "greedy",
        nodeSep: 45,
        edgeSep: 25,
        rankSep: 75,
        spacingFactor: 1.05,
        nodeDimensionsIncludeLabels: true,
        padding: 40,
        animate: true,
        animationDuration: 300,
      } as unknown as LayoutOptions;

    case "concentric":
      return {
        name: "concentric" as const,
        concentric: (node: cytoscape.NodeSingular) => node.degree(),
        levelWidth: () => 2,
        padding: 40,
        nodeDimensionsIncludeLabels: true,
        animate: true,
        animationDuration: 300,
      };

    case "cose":
      return {
        name: "cose" as const,
        idealEdgeLength: () => 100,
        nodeOverlap: 20,
        refresh: 20,
        fit: true,
        padding: 40,
        randomize: false,
        componentSpacing: 100,
        nodeRepulsion: () => 400000,
        edgeElasticity: () => 100,
        nestingFactor: 5,
        animate: true,
        animationDuration: 300,
      };
  }
}

export const DEFAULT_MIN_READABLE_ZOOM = 0.75;

/**
 * Smoothly fits the viewport to `elements` while clamping zoom to at least `minReadableZoom`.
 */
export function animateFitWithSafeZoom(
  cy: Core,
  elements: ReturnType<Core["elements"]>,
  padding: number = 40,
  minReadableZoom: number = DEFAULT_MIN_READABLE_ZOOM,
  duration: number = 350
) {
  if (cy.destroyed() || elements.length === 0) return;

  const prevZoom = cy.zoom();
  const prevPan = { ...cy.pan() };

  cy.fit(elements, padding);
  const clampedZoom = Math.max(cy.zoom(), minReadableZoom);
  if (cy.zoom() < minReadableZoom) {
    cy.zoom(clampedZoom);
    cy.center(elements);
  }
  const targetPan = { ...cy.pan() };

  cy.viewport({ zoom: prevZoom, pan: prevPan });
  cy.animate(
    {
      zoom: clampedZoom,
      pan: targetPan,
      duration,
    },
    { queue: false }
  );
}

/**
 * Safely runs layout on Cytoscape instance and fits with readable zoom clamping.
 */
export function runLayoutWithSafeFit(
  cy: Core,
  layoutName: GraphLayoutName,
  padding: number = 40,
  minReadableZoom: number = DEFAULT_MIN_READABLE_ZOOM
) {
  if (cy.destroyed()) return;

  const layout = cy.layout(getLayoutConfig(layoutName));

  layout.one("layoutstop", () => {
    if (cy.destroyed()) return;
    cy.resize();
    cy.fit(cy.elements(), padding);
    if (cy.zoom() < minReadableZoom) {
      cy.zoom(minReadableZoom);
      cy.center();
    }
  });

  layout.run();
}
