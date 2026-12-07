import type { Core, LayoutOptions } from "cytoscape";

export type GraphLayoutName = "dagre" | "concentric" | "cose";
export type ClusterLayoutName = GraphLayoutName | "grid";

/**
 * Returns Cytoscape layout options for the requested algorithm.
 */
export function getLayoutConfig(
  name: ClusterLayoutName,
  options: { largeGraph?: boolean } = {}
): LayoutOptions {
  const largeGraph = Boolean(options.largeGraph);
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
        ...(largeGraph ? { minNodeSpacing: 15 } : {}),
        padding: 40,
        nodeDimensionsIncludeLabels: !largeGraph,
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

    case "grid":
      return {
        name: "grid" as const,
        padding: 40,
        avoidOverlap: true,
        condense: true,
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
    const baseCfg = getLayoutConfig(algo, { largeGraph: cy.nodes().length > 500 });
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
const latestLayoutReqByCy = new WeakMap<Core, number>();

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
    onFallback?: (info: { usedFallback: boolean; fallbackReason?: string }) => void;
  } = {}
): () => void {
  const padding = options.padding ?? 40;
  const minReadableZoom = options.minReadableZoom ?? DEFAULT_MIN_READABLE_ZOOM;
  let cancelled = false;
  const requestId = nextWorkerReqId++;
  latestLayoutReqByCy.set(cy, requestId);

  if (cy.destroyed() || elements.length === 0) {
    options.onProgress?.(false);
    return () => {
      cancelled = true;
    };
  }

  if (typeof Worker === "undefined") {
    options.onProgress?.(true);
    const { usedFallback } = runLayoutWithSafeFit(cy, layoutName, padding, minReadableZoom);
    options.onFallback?.({ usedFallback });
    options.onProgress?.(false);
    return () => {
      cancelled = true;
    };
  }

  options.onProgress?.(true);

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
        usedFallback?: boolean;
        fallbackReason?: string;
      }>
    ) => {
      if (event.data.requestId !== requestId) return;
      worker.removeEventListener("message", handleMessage);
      worker.removeEventListener("error", handleError);
      if (cancelled || cy.destroyed() || latestLayoutReqByCy.get(cy) !== requestId) return;

      const positions = event.data.positions;
      const canPerf = typeof performance !== "undefined" && typeof performance.mark === "function";
      if (canPerf) performance.mark("repograph:layout-apply:start");
      cy.layout({
        name: "preset",
        positions: (node: cytoscape.NodeSingular) => positions[node.id()] ?? node.position(),
        animate: false,
        fit: false,
      } as unknown as LayoutOptions).run();

      fitWithSafeZoom(cy, padding, minReadableZoom);
      if (canPerf) {
        performance.mark("repograph:layout-apply:end");
        performance.measure(
          "repograph:layout-apply",
          "repograph:layout-apply:start",
          "repograph:layout-apply:end"
        );
      }
      options.onFallback?.({
        usedFallback: Boolean(event.data.usedFallback),
        fallbackReason: event.data.fallbackReason,
      });
      options.onProgress?.(false);
    };

    const handleError = () => {
      worker.removeEventListener("message", handleMessage);
      worker.removeEventListener("error", handleError);
      if (cancelled || cy.destroyed() || latestLayoutReqByCy.get(cy) !== requestId) return;
      const { usedFallback } = runLayoutWithSafeFit(cy, layoutName, padding, minReadableZoom);
      options.onFallback?.({ usedFallback });
      options.onProgress?.(false);
    };

    worker.addEventListener("message", handleMessage);
    worker.addEventListener("error", handleError);
    worker.postMessage({ requestId, elements, layoutName });

    return () => {
      cancelled = true;
      worker.removeEventListener("message", handleMessage);
      worker.removeEventListener("error", handleError);
      if (latestLayoutReqByCy.get(cy) === requestId) {
        options.onProgress?.(false);
      }
    };
  } catch {
    const { usedFallback } = runLayoutWithSafeFit(cy, layoutName, padding, minReadableZoom);
    options.onFallback?.({ usedFallback });
    options.onProgress?.(false);
    return () => {
      cancelled = true;
    };
  }
}

function applyClusterPositions(
  cy: Core,
  positions: Record<string, { x: number; y: number }>,
  centerPos: { x: number; y: number }
) {
  const entries = Object.entries(positions);
  if (entries.length === 0) return;
  let sumX = 0;
  let sumY = 0;
  let count = 0;
  for (const [id, pos] of entries) {
    const node = cy.getElementById(id);
    if (node.length > 0 && !node.isParent()) {
      sumX += pos.x;
      sumY += pos.y;
      count++;
    }
  }
  const dx = count > 0 ? centerPos.x - sumX / count : 0;
  const dy = count > 0 ? centerPos.y - sumY / count : 0;
  cy.batch(() => {
    for (const [id, pos] of entries) {
      const node = cy.getElementById(id);
      if (node.length > 0 && !node.isParent()) {
        node.position({ x: pos.x + dx, y: pos.y + dy });
      }
    }
  });
}

/**
 * Lays out only a newly expanded folder cluster around its former cluster position
 * without disturbing or re-laying-out the rest of the graph.
 */
export function runClusterLayoutOffMainThread(
  cy: Core,
  clusterElements: cytoscape.ElementDefinition[],
  centerPos: { x: number; y: number },
  layoutName: ClusterLayoutName,
  options: {
    onProgress?: (running: boolean) => void;
  } = {}
): () => void {
  let cancelled = false;
  if (cy.destroyed() || clusterElements.length === 0) {
    options.onProgress?.(false);
    return () => {
      cancelled = true;
    };
  }

  const runSyncCluster = () => {
    const ids = new Set(
      clusterElements
        .map((el) => el.data?.id)
        .filter((id): id is string => typeof id === "string")
    );
    const collection = cy.elements().filter((el) => ids.has(el.id()));
    const positions: Record<string, { x: number; y: number }> = {};
    try {
      const cfg = {
        ...getLayoutConfig(layoutName),
        animate: false,
        fit: false,
      } as unknown as LayoutOptions;
      collection.layout(cfg).run();
    } catch {
      collection
        .layout({
          ...getLayoutConfig("concentric"),
          animate: false,
          fit: false,
        } as unknown as LayoutOptions)
        .run();
    }
    collection.nodes().forEach((n) => {
      if (!n.isParent()) positions[n.id()] = { ...n.position() };
    });
    applyClusterPositions(cy, positions, centerPos);
  };

  if (typeof Worker === "undefined") {
    options.onProgress?.(true);
    runSyncCluster();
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
        usedFallback?: boolean;
        fallbackReason?: string;
      }>
    ) => {
      if (event.data.requestId !== requestId) return;
      worker.removeEventListener("message", handleMessage);
      worker.removeEventListener("error", handleError);
      if (cancelled || cy.destroyed()) return;
      applyClusterPositions(cy, event.data.positions, centerPos);
      options.onProgress?.(false);
    };
    const handleError = () => {
      worker.removeEventListener("message", handleMessage);
      worker.removeEventListener("error", handleError);
      if (cancelled || cy.destroyed()) return;
      runSyncCluster();
      options.onProgress?.(false);
    };
    worker.addEventListener("message", handleMessage);
    worker.addEventListener("error", handleError);
    worker.postMessage({ requestId, elements: clusterElements, layoutName });
    return () => {
      cancelled = true;
      worker.removeEventListener("message", handleMessage);
      worker.removeEventListener("error", handleError);
      options.onProgress?.(false);
    };
  } catch {
    runSyncCluster();
    options.onProgress?.(false);
    return () => {
      cancelled = true;
    };
  }
}

/**
 * Incrementally applies folder expand/collapse diffs on an existing Cytoscape
 * instance without calling cy.destroy() or re-laying out unaffected clusters.
 */
export function applyIncrementalFolderChange(
  cy: Core,
  desiredElements: cytoscape.ElementDefinition[],
  prevExpanded: Set<string>,
  nextExpanded: Set<string>,
  layoutName: GraphLayoutName,
  options: {
    padding?: number;
    minReadableZoom?: number;
    onProgress?: (running: boolean) => void;
    onFallback?: (info: { usedFallback: boolean; fallbackReason?: string }) => void;
  } = {}
): (() => void) | undefined {
  if (cy.destroyed()) return undefined;

  const added: string[] = [];
  const removed: string[] = [];
  for (const k of nextExpanded) {
    if (!prevExpanded.has(k)) added.push(k);
  }
  for (const k of prevExpanded) {
    if (!nextExpanded.has(k)) removed.push(k);
  }
  if (added.length === 0 && removed.length === 0) return undefined;

  // Invalidate any in-flight full-graph layout request for this cy instance
  latestLayoutReqByCy.set(cy, nextWorkerReqId++);

  const desiredIds = new Set<string>();
  for (const el of desiredElements) {
    if (el.data?.id) desiredIds.add(el.data.id);
  }

  // Single-cluster expand: preserve rest of graph and lay out only this cluster
  if (added.length === 1 && removed.length === 0) {
    const targetFolder = added[0];
    const clusterNode = cy.getElementById(`folder:${targetFolder}`);
    const centerPos =
      clusterNode.length > 0 ? { ...clusterNode.position() } : { x: 0, y: 0 };

    const addedNodeIds = new Set<string>();
    const addedNodes: cytoscape.ElementDefinition[] = [];
    const toAddNodes: cytoscape.ElementDefinition[] = [];
    const toAddEdges: cytoscape.ElementDefinition[] = [];

    for (const el of desiredElements) {
      const id = el.data?.id;
      if (!id) continue;
      if (id !== `folder:${targetFolder}` && cy.getElementById(id).length > 0) continue;
      const isNode = !("source" in el.data);
      if (isNode) {
        addedNodeIds.add(id);
        addedNodes.push(el);
        toAddNodes.push({ ...el, position: { ...centerPos } });
      } else {
        toAddEdges.push(el);
      }
    }

    const clusterEdges = desiredElements.filter((el) => {
      if (!("source" in el.data)) return false;
      return (
        addedNodeIds.has(String(el.data.source)) &&
        addedNodeIds.has(String(el.data.target))
      );
    });

    const applyBatch = () => {
      cy.batch(() => {
        if (clusterNode.length > 0) {
          clusterNode.remove();
        }
        cy.elements()
          .filter((el) => !desiredIds.has(el.id()))
          .remove();
        if (toAddNodes.length > 0) cy.add(toAddNodes);
        if (toAddEdges.length > 0) cy.add(toAddEdges);
      });
    };

    // Clusters over 150 file nodes that cannot be split by path use grid layout instead of dagre.
    const fileNodesInCluster = addedNodes.filter(
      (n) => !(n.data && "isFolderExpanded" in n.data && n.data.isFolderExpanded)
    ).length;
    const effectiveClusterLayout: ClusterLayoutName =
      fileNodesInCluster > 150 ? "grid" : layoutName;

    // When a Web Worker is available, post the cluster layout job BEFORE cy.batch
    // so worker calculation overlaps with main-thread Cytoscape element insertion.
    if (typeof Worker !== "undefined") {
      const cancel = runClusterLayoutOffMainThread(
        cy,
        [...addedNodes, ...clusterEdges],
        centerPos,
        effectiveClusterLayout,
        { onProgress: options.onProgress }
      );
      applyBatch();
      return cancel;
    }

    applyBatch();
    return runClusterLayoutOffMainThread(
      cy,
      [...addedNodes, ...clusterEdges],
      centerPos,
      effectiveClusterLayout,
      { onProgress: options.onProgress }
    );
  }

  // Single-cluster collapse: swap expanded group back to collapsed node at same center
  if (added.length === 0 && removed.length === 1) {
    const targetFolder = removed[0];
    const expandedParent = cy.getElementById(`folder:${targetFolder}`);
    const centerPos =
      expandedParent.length > 0 ? { ...expandedParent.position() } : { x: 0, y: 0 };

    cy.batch(() => {
      if (expandedParent.length > 0) {
        expandedParent.remove();
      }
      cy.elements()
        .filter((el) => !desiredIds.has(el.id()))
        .remove();

      const toAddNodes: cytoscape.ElementDefinition[] = [];
      const toAddEdges: cytoscape.ElementDefinition[] = [];
      for (const el of desiredElements) {
        const id = el.data?.id;
        if (!id || cy.getElementById(id).length > 0) continue;
        const isNode = !("source" in el.data);
        if (isNode) {
          toAddNodes.push({ ...el, position: { ...centerPos } });
        } else {
          toAddEdges.push(el);
        }
      }
      if (toAddNodes.length > 0) cy.add(toAddNodes);
      if (toAddEdges.length > 0) cy.add(toAddEdges);
    });
    return undefined;
  }

  // Multi-folder toggle (e.g. Expand all / Collapse all): reuse cy instance via batch diff
  cy.batch(() => {
    for (const folderKey of [...added, ...removed]) {
      const existingFolder = cy.getElementById(`folder:${folderKey}`);
      if (existingFolder.length > 0) existingFolder.remove();
    }
    cy.elements()
      .filter((el) => !desiredIds.has(el.id()))
      .remove();
    const toAddNodes: cytoscape.ElementDefinition[] = [];
    const toAddEdges: cytoscape.ElementDefinition[] = [];
    for (const el of desiredElements) {
      const id = el.data?.id;
      if (!id || cy.getElementById(id).length > 0) continue;
      if (!("source" in el.data)) {
        toAddNodes.push(el);
      } else {
        toAddEdges.push(el);
      }
    }
    if (toAddNodes.length > 0) cy.add(toAddNodes);
    if (toAddEdges.length > 0) cy.add(toAddEdges);
  });

  return runLayoutOffMainThread(cy, desiredElements, layoutName, {
    padding: options.padding ?? 40,
    minReadableZoom: options.minReadableZoom ?? DEFAULT_MIN_READABLE_ZOOM,
    onProgress: options.onProgress,
    onFallback: options.onFallback,
  });
}
