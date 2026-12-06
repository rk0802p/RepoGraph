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
 * Applies fit + readable zoom clamping after layout completes.
 */
function fitWithSafeZoom(
  cy: Core,
  padding: number = 40,
  minReadableZoom: number = DEFAULT_MIN_READABLE_ZOOM
) {
  if (cy.destroyed() || cy.elements().length === 0) return;
  cy.resize();
  cy.fit(cy.elements(), padding);
  if (cy.zoom() < minReadableZoom) {
    cy.zoom(minReadableZoom);
    cy.center();
  }
}

/**
 * Safely runs layout on Cytoscape instance and fits with readable zoom clamping.
 * Automatically falls back to "concentric" if dagre throws a recursion/stack overflow.
 */
export function runLayoutWithSafeFit(
  cy: Core,
  layoutName: GraphLayoutName,
  padding: number = 40,
  minReadableZoom: number = DEFAULT_MIN_READABLE_ZOOM
): { usedFallback: boolean } {
  if (cy.destroyed()) return { usedFallback: false };

  const runAlgo = (algo: GraphLayoutName) => {
    const baseCfg = getLayoutConfig(algo);
    const cfg = !cy.container()
      ? ({ ...baseCfg, animate: false } as unknown as LayoutOptions)
      : baseCfg;
    const layout = cy.layout(cfg);
    layout.one("layoutstop", () => {
      fitWithSafeZoom(cy, padding, minReadableZoom);
    });
    layout.run();
  };

  try {
    runAlgo(layoutName);
    return { usedFallback: false };
  } catch {
    if (layoutName !== "concentric") {
      runAlgo("concentric");
      return { usedFallback: true };
    }
    return { usedFallback: false };
  }
}

let sharedLayoutWorker: Worker | null = null;
let nextWorkerReqId = 1;

/**
 * Offloads layout calculation to a Web Worker when available, falling back to
 * synchronous safe layout in environments without Worker support (e.g. Node tests).
 * Returns a cancel callback for React useEffect cleanup.
 */
export function runLayoutOffMainThread(
  cy: Core,
  elements: cytoscape.ElementDefinition[],
  layoutName: GraphLayoutName,
  options: {
    padding?: number;
    minReadableZoom?: number;
    onProgress?: (running: boolean) => void;
  } = {}
): () => void {
  const padding = options.padding ?? 40;
  const minReadableZoom = options.minReadableZoom ?? DEFAULT_MIN_READABLE_ZOOM;
  let cancelled = false;

  if (cy.destroyed() || elements.length === 0) {
    options.onProgress?.(false);
    return () => {
      cancelled = true;
    };
  }

  if (typeof Worker === "undefined") {
    options.onProgress?.(true);
    runLayoutWithSafeFit(cy, layoutName, padding, minReadableZoom);
    options.onProgress?.(false);
    return () => {
      cancelled = true;
    };
  }

  options.onProgress?.(true);
  const requestId = nextWorkerReqId++;

  try {
    if (!sharedLayoutWorker) {
      sharedLayoutWorker = new Worker(new URL("./layoutWorker.ts", import.meta.url), {
        type: "module",
      });
    }

    const worker = sharedLayoutWorker;
    const handleMessage = (
      event: MessageEvent<{
        requestId: number;
        positions: Record<string, { x: number; y: number }>;
      }>
    ) => {
      if (event.data.requestId !== requestId) return;
      worker.removeEventListener("message", handleMessage);
      worker.removeEventListener("error", handleError);
      if (cancelled || cy.destroyed()) return;

      const positions = event.data.positions;
      cy.layout({
        name: "preset",
        positions: (node: cytoscape.NodeSingular) => positions[node.id()] ?? { x: 0, y: 0 },
        animate: false,
        fit: false,
      } as unknown as LayoutOptions).run();

      fitWithSafeZoom(cy, padding, minReadableZoom);
      options.onProgress?.(false);
    };

    const handleError = () => {
      worker.removeEventListener("message", handleMessage);
      worker.removeEventListener("error", handleError);
      if (cancelled || cy.destroyed()) return;
      runLayoutWithSafeFit(cy, layoutName, padding, minReadableZoom);
      options.onProgress?.(false);
    };

    worker.addEventListener("message", handleMessage);
    worker.addEventListener("error", handleError);
    worker.postMessage({ requestId, elements, layoutName });

    return () => {
      cancelled = true;
      worker.removeEventListener("message", handleMessage);
      worker.removeEventListener("error", handleError);
      options.onProgress?.(false);
    };
  } catch {
    runLayoutWithSafeFit(cy, layoutName, padding, minReadableZoom);
    options.onProgress?.(false);
    return () => {
      cancelled = true;
    };
  }
}
