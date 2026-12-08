import React, { useEffect, useRef, useState, useMemo } from "react";
import cytoscape, { type Core } from "cytoscape";
import dagre from "cytoscape-dagre";
import {
  ZoomIn,
  ZoomOut,
  Maximize2,
  RotateCcw,
  X,
  Compass,
  Download,
  FileImage,
} from "lucide-react";
import {
  validateGitHubUrlClient,
  type AnalyzedFile,
  type ChangeImpactReport,
  type DependencyGraph,
} from "../../api";
import { getGraphStyles, GRAPH_PALETTES, type GraphTheme } from "./graphStyles";
import { exportGraphToSvg, triggerBlobDownload } from "./graphExport";
import {
  buildCytoscapeElements,
  FOLDER_GROUPING_THRESHOLD,
  groupNodesByAdaptiveFolders,
  resolveAutoExpandTransition,
} from "../../utils/graphElements";
import {
  applyImpactHighlightsToCy,
  selectImpactedClustersToExpand,
} from "../../utils/clusterImpact";
import {
  animateFitWithSafeZoom,
  applyIncrementalFolderChange,
  runLayoutOffMainThread,
  type GraphLayoutName,
} from "./graphLayouts";

cytoscape.use(dagre);

interface DependencyAtlasProps {
  graphData: DependencyGraph | null;
  files: AnalyzedFile[];
  repositoryName: string;
  selectedFile: AnalyzedFile | null;
  onSelectFile: (file: AnalyzedFile | null) => void;
  impactReport: ChangeImpactReport | null;
  onClearImpact: () => void;
  loading: boolean;
  globalSearchQuery?: string;
  activeLayout?: GraphLayoutName;
  onLayoutChange?: (layout: GraphLayoutName) => void;
  fitTrigger?: number;
  theme?: GraphTheme;
  exportPngTrigger?: number;
  exportSvgTrigger?: number;
  isServerless?: boolean;
  onCloneGitHubRepo?: (url: string) => Promise<void> | void;
  initialDagreFallback?: boolean;
}

export const SAMPLE_PUBLIC_GITHUB_REPO = "https://github.com/pmndrs/zustand";

export function shouldAutoAnalyzeInitialRepo(serverless?: boolean): boolean {
  return !serverless;
}

export const DependencyAtlas: React.FC<DependencyAtlasProps> = ({
  graphData,
  files,
  repositoryName,
  selectedFile,
  onSelectFile,
  impactReport,
  onClearImpact,
  loading,
  globalSearchQuery = "",
  activeLayout = "dagre",
  onLayoutChange,
  fitTrigger,
  theme = "light",
  exportPngTrigger,
  exportSvgTrigger,
  isServerless = false,
  onCloneGitHubRepo,
  initialDagreFallback = false,
}) => {
  const [serverlessUrl, setServerlessUrl] = useState("");
  const [serverlessUrlError, setServerlessUrlError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);
  const filesRef = useRef(files);
  filesRef.current = files;
  const onSelectFileRef = useRef(onSelectFile);
  onSelectFileRef.current = onSelectFile;
  const initialLayoutRef = useRef<GraphLayoutName>(activeLayout);
  const [layoutName, setLayoutName] = useState<GraphLayoutName>(activeLayout);
  const layoutNameRef = useRef<GraphLayoutName>(layoutName);
  layoutNameRef.current = layoutName;
  const [viewMode, setViewMode] = useState<"map" | "symbols" | "imports">("map");
  const [zoomLevel, setZoomLevel] = useState(75);
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(() => new Set());
  const [isLayoutRunning, setIsLayoutRunning] = useState(false);
  const [usedDagreFallback, setUsedDagreFallback] = useState(initialDagreFallback);
  const [pendingExpandAllCount, setPendingExpandAllCount] = useState<number | null>(null);

  // Reset folder expansion when the underlying repository graph changes
  useEffect(() => {
    setExpandedFolders(new Set());
    setPendingExpandAllCount(null);
    setUsedDagreFallback(false);
  }, [graphData]);

  // Sync external activeLayout if provided
  useEffect(() => {
    if (activeLayout && activeLayout !== layoutName) {
      setLayoutName(activeLayout);
    }
  }, [activeLayout]);

  // Trigger fit when fitTrigger updates
  useEffect(() => {
    if (fitTrigger && cyRef.current) {
      handleFit();
    }
  }, [fitTrigger]);

  // Pre-calculate elements for Cytoscape in O(N + E) via Map lookup
  const {
    elements,
    signature: elementsSignature,
    fileByPath,
    isGrouped,
    folderCount,
    clusterMembership,
  } = useMemo(() => {
    const canPerf = typeof performance !== "undefined" && typeof performance.mark === "function";
    if (canPerf) performance.mark("repograph:build-elements:start");
    const built = buildCytoscapeElements(graphData, files, { expandedFolders });
    if (canPerf) {
      performance.mark("repograph:build-elements:end");
      performance.measure(
        "repograph:build-elements",
        "repograph:build-elements:start",
        "repograph:build-elements:end"
      );
    }
    return built;
  }, [graphData, files, expandedFolders]);
  const elementsRef = useRef(elements);
  elementsRef.current = elements;
  const fileByPathRef = useRef(fileByPath);
  fileByPathRef.current = fileByPath;

  const isLargeGraph = (graphData?.nodes.length ?? 0) > FOLDER_GROUPING_THRESHOLD;
  const expandImpactedPlan = useMemo(
    () =>
      isGrouped && impactReport
        ? selectImpactedClustersToExpand(clusterMembership, impactReport, expandedFolders)
        : null,
    [isGrouped, impactReport, clusterMembership, expandedFolders]
  );
  const prevExpandedRef = useRef<Set<string>>(new Set());
  const activeGraphRef = useRef<DependencyGraph | null>(null);
  const lastAutoExpandedFileRef = useRef<string | null>(null);
  const pendingFocusFileRef = useRef<string | null>(null);

  // Initialize Cytoscape only when the underlying graphData/files change
  useEffect(() => {
    const container = containerRef.current;
    const currentElements =
      expandedFolders.size > 0
        ? buildCytoscapeElements(graphData, files, { expandedFolders: new Set() }).elements
        : elementsRef.current;
    if (!container || !graphData || currentElements.length === 0) return;

    activeGraphRef.current = graphData;
    prevExpandedRef.current = new Set();
    lastAutoExpandedFileRef.current = null;
    pendingFocusFileRef.current = null;
    cyRef.current?.destroy();

    const canPerf = typeof performance !== "undefined" && typeof performance.mark === "function";
    if (canPerf) performance.mark("repograph:cy-init:start");
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const cy = cytoscape({
      container,
      elements: currentElements,
      style: getGraphStyles(theme, { largeGraph: isLargeGraph }),
      minZoom: 0.01,
      maxZoom: 3.5,
      wheelSensitivity: 0.25,
      selectionType: "single",
      hideEdgesOnViewport: false,
      textureOnViewport: false,
      pixelRatio: Math.min(dpr, 2),
    });
    if (canPerf) {
      performance.mark("repograph:cy-init:end");
      performance.measure("repograph:cy-init", "repograph:cy-init:start", "repograph:cy-init:end");
    }

    cyRef.current = cy;
    (container as unknown as { __cy?: Core }).__cy = cy;
    if (import.meta.env.DEV && typeof window !== "undefined") {
      (window as unknown as Record<string, unknown>).__cy = cy;
    }

    // Track zoom percentage
    cy.on("zoom", () => {
      setZoomLevel(Math.round(cy.zoom() * 100));
    });

    // Resize observer
    const resizeObserver = new ResizeObserver(() => {
      if (cy.destroyed()) return;
      cy.resize();
    });
    resizeObserver.observe(container);

    // Node selection & expand/collapse on folder clusters
    cy.on("tap", "node", (evt) => {
      const folderKey = evt.target.data("folderKey") as string | undefined;
      if (
        folderKey &&
        (evt.target.data("isFolderCluster") || evt.target.data("isFolderExpanded"))
      ) {
        setExpandedFolders((prev) => {
          const next = new Set(prev);
          if (next.has(folderKey)) {
            next.delete(folderKey);
          } else {
            next.add(folderKey);
          }
          return next;
        });
        return;
      }

      const fullPath = evt.target.data("fullPath") as string;
      const file = fileByPathRef.current.get(fullPath) ?? filesRef.current.find((f) => f.path === fullPath);
      onSelectFileRef.current(file ?? null);
    });

    // Background tap
    cy.on("tap", (evt) => {
      if (evt.target === cy) {
        onSelectFileRef.current(null);
      }
    });

    // Run layout off the main thread (with safe fallback on recursion/worker errors)
    const activeAlgo = layoutNameRef.current || initialLayoutRef.current;
    const cancelLayout = runLayoutOffMainThread(
      cy,
      currentElements,
      activeAlgo,
      {
        padding: 40,
        minReadableZoom: 0.75,
        onProgress: (running) => {
          setIsLayoutRunning(running);
          if (!running && pendingFocusFileRef.current && !cy.destroyed()) {
            const focusPath = pendingFocusFileRef.current;
            pendingFocusFileRef.current = null;
            const targetNode = cy.getElementById(focusPath);
            if (targetNode.length > 0) {
              const targetZoom = Math.min(1.2, Math.max(cy.zoom(), 0.85));
              cy.animate(
                { center: { eles: targetNode }, zoom: targetZoom },
                { duration: 350, queue: false }
              );
            }
          }
        },
        onFallback: ({ usedFallback }) => {
          setUsedDagreFallback(activeAlgo === "dagre" && usedFallback);
        },
      }
    );

    return () => {
      cancelLayout();
      resizeObserver.disconnect();
      cy.destroy();
      if (cyRef.current === cy) {
        cyRef.current = null;
        if (import.meta.env.DEV && typeof window !== "undefined") {
          const win = window as unknown as Record<string, unknown>;
          if (win.__cy === cy) {
            win.__cy = null;
          }
        }
      }
    };
  }, [graphData, files]);

  // Incrementally apply folder expand/collapse without cy.destroy() or full re-layout
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || cy.destroyed() || activeGraphRef.current !== graphData) return;

    const prev = prevExpandedRef.current;
    if (
      prev.size === expandedFolders.size &&
      Array.from(expandedFolders).every((k) => prev.has(k))
    ) {
      return;
    }
    prevExpandedRef.current = new Set(expandedFolders);

    const activeAlgo = layoutNameRef.current || initialLayoutRef.current;
    return applyIncrementalFolderChange(
      cy,
      elementsRef.current,
      prev,
      expandedFolders,
      activeAlgo,
      {
        padding: 40,
        minReadableZoom: 0.75,
        onProgress: (running) => {
          setIsLayoutRunning(running);
          if (!running && pendingFocusFileRef.current && !cy.destroyed()) {
            const focusPath = pendingFocusFileRef.current;
            pendingFocusFileRef.current = null;
            const targetNode = cy.getElementById(focusPath);
            if (targetNode.length > 0) {
              const targetZoom = Math.min(1.2, Math.max(cy.zoom(), 0.85));
              cy.animate(
                { center: { eles: targetNode }, zoom: targetZoom },
                { duration: 350, queue: false }
              );
            }
          }
        },
        onFallback: ({ usedFallback }) => {
          setUsedDagreFallback(activeAlgo === "dagre" && usedFallback);
        },
      }
    );
  }, [expandedFolders, elementsSignature]);

  // Run layout when layoutName changes without destroying Cytoscape instance
  const isFirstLayoutEffect = useRef(true);
  useEffect(() => {
    if (isFirstLayoutEffect.current) {
      isFirstLayoutEffect.current = false;
      return;
    }
    const cy = cyRef.current;
    if (!cy || cy.destroyed() || cy.elements().length === 0) return;
    return runLayoutOffMainThread(cy, elementsRef.current, layoutName, {
      padding: 40,
      minReadableZoom: 0.75,
      onProgress: setIsLayoutRunning,
      onFallback: ({ usedFallback }) => {
        setUsedDagreFallback(layoutName === "dagre" && usedFallback);
      },
    });
  }, [layoutName]);

  // Sync theme changes without resetting layout or zoom
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || cy.destroyed()) return;
    cy.style(getGraphStyles(theme, { largeGraph: isLargeGraph })).update();
  }, [theme, isLargeGraph]);

  // Apply viewMode ("map" | "symbols" | "imports") styling
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || cy.destroyed()) return;

    const allNodes = cy.nodes();
    const allEdges = cy.edges();
    allNodes.removeClass(
      "mode-symbols-dense mode-symbols-light mode-imports-hub mode-isolated"
    );
    allEdges.removeClass("edge-mode-imports");

    if (viewMode === "symbols") {
      allNodes.forEach((node) => {
        const count = Number(node.data("symbolCount") ?? 0);
        if (count >= 5) {
          node.addClass("mode-symbols-dense");
        } else if (count === 0) {
          node.addClass("mode-symbols-light");
        }
      });
    } else if (viewMode === "imports") {
      allEdges.addClass("edge-mode-imports");
      allNodes.forEach((node) => {
        const degree = node.connectedEdges().length;
        if (degree >= 4) {
          node.addClass("mode-imports-hub");
        } else if (degree === 0) {
          node.addClass("mode-isolated");
        }
      });
    }
  }, [viewMode, elements]);

  // Auto-expand collapsed folder only when selectedFile transitions to a new file
  useEffect(() => {
    const nextPath = selectedFile?.path ?? null;
    const { nextHandledPath, folderToExpand } = resolveAutoExpandTransition(
      lastAutoExpandedFileRef.current,
      nextPath,
      clusterMembership,
      expandedFolders
    );
    lastAutoExpandedFileRef.current = nextHandledPath;
    if (!folderToExpand || !nextPath) return;

    pendingFocusFileRef.current = nextPath;
    setExpandedFolders((prev) => {
      if (prev.has(folderToExpand)) return prev;
      const next = new Set(prev);
      next.add(folderToExpand);
      return next;
    });
  }, [selectedFile, clusterMembership, expandedFolders]);

  // Handle Layered Highlights: Selection & Change Impact Traversal
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || cy.destroyed()) return;

    const allNodes = cy.nodes();
    const allEdges = cy.edges();

    allNodes.removeClass(
      "dimmed impact-changed impact-direct impact-transitive neighbor-connected neighbor-outgoing neighbor-incoming selected"
    );
    allEdges.removeClass(
      "dimmed impact-path edge-connected edge-outgoing edge-incoming"
    );

    // Case 1: Impact Report Active
    if (
      applyImpactHighlightsToCy(
        cy,
        impactReport,
        clusterMembership,
        expandedFolders,
        selectedFile?.path
      )
    ) {
      const impactCluster = cy.elements(".impact-changed, .impact-direct, .impact-transitive");
      if (impactCluster.length > 0 && pendingFocusFileRef.current !== selectedFile?.path) {
        animateFitWithSafeZoom(cy, impactCluster, 85, 0.75, 400);
      }

      return;
    }

    // Case 2: Selected File Active
    if (selectedFile) {
      const selectedNode = cy.getElementById(selectedFile.path);
      if (selectedNode.length > 0) {
        allNodes.addClass("dimmed");
        allEdges.addClass("dimmed");

        selectedNode.removeClass("dimmed").addClass("selected");

        // Distinguish outgoing dependencies (A -> B) vs incoming dependents (C -> A)
        const outgoingEdges = selectedNode.outgoers("edge");
        const outgoingNodes = selectedNode.outgoers("node");
        outgoingEdges.removeClass("dimmed").addClass("edge-outgoing");
        outgoingNodes.removeClass("dimmed").addClass("neighbor-outgoing");

        const incomingEdges = selectedNode.incomers("edge");
        const incomingNodes = selectedNode.incomers("node");
        incomingEdges.removeClass("dimmed").addClass("edge-incoming");
        incomingNodes.removeClass("dimmed").addClass("neighbor-incoming");

        const cluster = selectedNode.neighborhood().nodes().add(selectedNode);
        if (pendingFocusFileRef.current !== selectedFile.path) {
          animateFitWithSafeZoom(cy, cluster, 85, 0.75, 350);
        }
      }
    }
  }, [impactReport, selectedFile, clusterMembership, expandedFolders, elementsSignature]);

  // Handle Global Search Focus
  const activeSearch = globalSearchQuery.trim();
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || cy.destroyed() || !activeSearch) return;

    const query = activeSearch.toLowerCase();
    const matchingNode = cy.nodes().filter((node) => {
      const path = (node.data("fullPath") as string).toLowerCase();
      const label = (node.data("label") as string).toLowerCase();
      return path.includes(query) || label.includes(query);
    }).first();

    if (matchingNode.length > 0) {
      cy.animate(
        {
          center: { eles: matchingNode },
          zoom: 1.2,
          duration: 350,
        },
        { queue: false }
      );
    }
  }, [activeSearch]);

  function handleFit() {
    const cy = cyRef.current;
    if (!cy || cy.destroyed()) return;

    if (selectedFile) {
      const node = cy.getElementById(selectedFile.path);
      if (node.length > 0) {
        const cluster = node.neighborhood().nodes().add(node);
        animateFitWithSafeZoom(cy, cluster, 80, 0.75, 300);
        return;
      }
    }

    if (impactReport) {
      const impactCluster = cy.elements(".impact-changed, .impact-direct, .impact-transitive");
      if (impactCluster.length > 0) {
        animateFitWithSafeZoom(cy, impactCluster, 80, 0.75, 300);
        return;
      }
    }

    animateFitWithSafeZoom(cy, cy.elements(), 40, 0, 300);
  }

  function handleZoomIn() {
    const cy = cyRef.current;
    if (!cy || cy.destroyed()) return;
    cy.zoom({
      level: cy.zoom() * 1.25,
      renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
    });
  }

  function handleZoomOut() {
    const cy = cyRef.current;
    if (!cy || cy.destroyed()) return;
    cy.zoom({
      level: cy.zoom() * 0.8,
      renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
    });
  }

  function handleResetLayout() {
    const cy = cyRef.current;
    if (!cy || cy.destroyed() || cy.elements().length === 0) return;
    runLayoutOffMainThread(cy, elementsRef.current, layoutName, {
      padding: 40,
      minReadableZoom: 0.75,
      onProgress: setIsLayoutRunning,
      onFallback: ({ usedFallback }) => {
        setUsedDagreFallback(layoutName === "dagre" && usedFallback);
      },
    });
  }

  function handleExportPng() {
    const cy = cyRef.current;
    if (!cy || cy.destroyed() || cy.nodes().length === 0) return;
    const bg = GRAPH_PALETTES[theme].canvasBg;
    const blob = cy.png({
      output: "blob",
      full: true,
      scale: 2,
      bg,
    }) as unknown as Blob;
    const safeRepo = repositoryName.replace(/[^A-Za-z0-9_.-]+/g, "-");
    triggerBlobDownload(blob, `${safeRepo}-dependency-graph.png`);
  }

  function handleExportSvg() {
    const cy = cyRef.current;
    if (!cy || cy.destroyed()) return;
    const svg = exportGraphToSvg(cy, theme);
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const safeRepo = repositoryName.replace(/[^A-Za-z0-9_.-]+/g, "-");
    triggerBlobDownload(blob, `${safeRepo}-dependency-graph.svg`);
  }

  useEffect(() => {
    if (exportPngTrigger) {
      handleExportPng();
    }
  }, [exportPngTrigger]);

  useEffect(() => {
    if (exportSvgTrigger) {
      handleExportSvg();
    }
  }, [exportSvgTrigger]);

  return (
    <section className="atlas-graph-workspace">
      {/* Precision Header */}
      <div className="atlas-graph-header">
        <div className="graph-title-block">
          <span className="section-eyebrow">ARCHITECTURE / GRAPH</span>
          <div className="title-row">
            <h1 className="graph-title font-sans">Dependency Atlas</h1>
            {graphData && (
              <span className="graph-metrics-tag font-mono">
                {graphData.nodes.length} files · {graphData.edges.length} edges · {zoomLevel}% zoom
              </span>
            )}
          </div>
        </div>

        {graphData && (
          <div className="graph-toolbar-actions">
            {/* View Mode Tabs */}
            <div className="view-mode-tabs">
              <button
                type="button"
                className={`mode-tab ${viewMode === "map" ? "active" : ""}`}
                onClick={() => setViewMode("map")}
              >
                Map
              </button>
              <button
                type="button"
                className={`mode-tab ${viewMode === "symbols" ? "active" : ""}`}
                onClick={() => setViewMode("symbols")}
                title="Focus nodes with extracted symbols"
              >
                Symbols
              </button>
              <button
                type="button"
                className={`mode-tab ${viewMode === "imports" ? "active" : ""}`}
                onClick={() => setViewMode("imports")}
                title="Focus dependency connections"
              >
                Imports
              </button>
            </div>

            {/* Layout Selector */}
            <div className="layout-select-wrapper">
              <select
                value={layoutName}
                onChange={(e) => {
                  const val = e.target.value as GraphLayoutName;
                  setLayoutName(val);
                  onLayoutChange?.(val);
                }}
                className="layout-select font-sans"
                title="Change graph layout algorithm"
              >
                <option value="dagre">
                  {usedDagreFallback && layoutName === "dagre"
                    ? "concentric (dagre fallback)"
                    : "Hierarchical (Dagre)"}
                </option>
                <option value="concentric">Concentric (Degree)</option>
                <option value="cose">Force-directed (COSE)</option>
              </select>
            </div>

            {usedDagreFallback && layoutName === "dagre" && (
              <span
                className="layout-fallback-notice font-mono"
                role="status"
                title="Dagre cannot lay out compound folder nodes and fell back to concentric"
              >
                concentric (dagre fallback)
              </span>
            )}

            {/* Clear Impact button */}
            {impactReport && (
              <button
                type="button"
                className="clear-impact-btn"
                onClick={onClearImpact}
                title="Clear impact propagation paths"
              >
                <X size={13} />
                <span>Clear Impact</span>
              </button>
            )}

            <button
              type="button"
              className="action-pill-btn"
              onClick={handleResetLayout}
              title="Re-run layout"
            >
              <RotateCcw size={13} />
              <span>{isLayoutRunning ? "Computing layout..." : "Rearrange"}</span>
            </button>

            {isGrouped && (
              <>
                <button
                  type="button"
                  className="action-pill-btn"
                  onClick={() => setExpandedFolders(new Set())}
                  title={`Grouped into ${folderCount} folders (click any folder node to expand)`}
                >
                  <span>
                    {expandedFolders.size > 0
                      ? `Collapse folders (${expandedFolders.size} open)`
                      : `${folderCount} folders`}
                  </span>
                </button>
                <button
                  type="button"
                  className="action-pill-btn"
                  onClick={() => {
                    if (!graphData) return;
                    const projectedVisible = graphData.nodes.length + folderCount;
                    if (projectedVisible > 500) {
                      setPendingExpandAllCount(projectedVisible);
                      return;
                    }
                    const allKeys = Array.from(groupNodesByAdaptiveFolders(graphData.nodes).keys());
                    setExpandedFolders(new Set(allKeys));
                  }}
                  title="Expand all folder clusters"
                >
                  <span>Expand all</span>
                </button>
                {expandImpactedPlan && expandImpactedPlan.totalCollapsedCount > 0 && (
                  <button
                    type="button"
                    className="action-pill-btn"
                    onClick={() => {
                      setExpandedFolders((prev) => {
                        const next = new Set(prev);
                        for (const key of expandImpactedPlan.folderKeys) {
                          next.add(key);
                        }
                        return next;
                      });
                    }}
                    title={
                      expandImpactedPlan.capped
                        ? `Expand top ${expandImpactedPlan.folderKeys.length} of ${expandImpactedPlan.totalCollapsedCount} impacted folders (capped at 300 nodes / 15 clusters)`
                        : `Expand ${expandImpactedPlan.folderKeys.length} impacted folder(s)`
                    }
                  >
                    <span>
                      {expandImpactedPlan.capped
                        ? `Expand top impacted (${expandImpactedPlan.folderKeys.length})`
                        : `Expand impacted (${expandImpactedPlan.folderKeys.length})`}
                    </span>
                  </button>
                )}
              </>
            )}

            <button
              type="button"
              className="action-pill-btn"
              onClick={handleFit}
              title="Fit map to viewport"
            >
              <Maximize2 size={13} />
              <span>Fit Map</span>
            </button>

            <button
              type="button"
              className="action-pill-btn"
              onClick={handleExportPng}
              title="Export high-DPI PNG image"
            >
              <FileImage size={13} />
              <span>PNG</span>
            </button>

            <button
              type="button"
              className="action-pill-btn"
              onClick={handleExportSvg}
              title="Export vector SVG diagram"
            >
              <Download size={13} />
              <span>SVG</span>
            </button>
          </div>
        )}
      </div>

      {/* Main Canvas Area */}
      <div className="atlas-canvas-container">
        {pendingExpandAllCount !== null && graphData && (
          <div
            role="alert"
            style={{
              position: "absolute",
              top: 12,
              left: "50%",
              transform: "translateX(-50%)",
              zIndex: 40,
              display: "flex",
              alignItems: "center",
              gap: 12,
              padding: "8px 14px",
              borderRadius: 6,
              background: theme === "dark" ? "#1E1E1C" : "#FFFFFF",
              border: `1px solid ${theme === "dark" ? "#4A4944" : "#D4D2CE"}`,
              boxShadow: "0 4px 16px rgba(0,0,0,0.14)",
              fontSize: 12,
              color: theme === "dark" ? "#F7F6F5" : "#191919",
            }}
          >
            <span>
              Expanding all folders will render{" "}
              <strong>{pendingExpandAllCount.toLocaleString()}</strong> nodes (~
              {Math.max(2, Math.round(0.009 * pendingExpandAllCount))}s estimated layout).
            </span>
            <button
              type="button"
              className="action-pill-btn"
              onClick={() => setPendingExpandAllCount(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="action-pill-btn"
              style={{ fontWeight: 600 }}
              onClick={() => {
                setPendingExpandAllCount(null);
                const allKeys = Array.from(groupNodesByAdaptiveFolders(graphData.nodes).keys());
                setExpandedFolders(new Set(allKeys));
              }}
            >
              Continue
            </button>
          </div>
        )}
        <div className="cytoscape-element" ref={containerRef} />

        {/* Empty State */}
        {!graphData && !loading && (
          <div className="atlas-empty-canvas">
            <div className="empty-compass-icon">
              <Compass size={36} strokeWidth={1.5} />
            </div>
            {isServerless ? (
              <>
                <h2 className="empty-title">Analyze a public GitHub repository.</h2>
                <p className="empty-description">
                  Enter any public GitHub repository URL to clone and explore its AST symbols, dependencies, and change impact.
                </p>
                {onCloneGitHubRepo && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const validationError = validateGitHubUrlClient(serverlessUrl);
                      if (validationError) {
                        setServerlessUrlError(validationError);
                        return;
                      }
                      setServerlessUrlError(null);
                      void onCloneGitHubRepo(serverlessUrl.trim());
                    }}
                    className="empty-serverless-form"
                  >
                    <div className="empty-serverless-row">
                      <input
                        type="url"
                        value={serverlessUrl}
                        onChange={(e) => {
                          setServerlessUrl(e.target.value);
                          if (serverlessUrlError) setServerlessUrlError(null);
                        }}
                        placeholder="https://github.com/owner/repo"
                        className="target-input font-mono"
                        aria-label="Public GitHub repository URL"
                      />
                      <button
                        type="submit"
                        className="target-submit-btn"
                        disabled={!serverlessUrl.trim()}
                      >
                        Clone &amp; Analyze
                      </button>
                    </div>
                    <div className="empty-serverless-sample">
                      <button
                        type="button"
                        className="filter-chip font-mono"
                        onClick={() => {
                          setServerlessUrl(SAMPLE_PUBLIC_GITHUB_REPO);
                          setServerlessUrlError(null);
                        }}
                      >
                        Quick-fill sample: pmndrs/zustand
                      </button>
                    </div>
                    {serverlessUrlError && (
                      <div className="target-error-banner font-mono">{serverlessUrlError}</div>
                    )}
                  </form>
                )}
              </>
            ) : (
              <>
                <h2 className="empty-title">Understand your codebase. Visually.</h2>
                <p className="empty-description">
                  Select a repository or enter a directory path, then click <strong>Analyze</strong> to explore AST symbols, dependencies, and change impact.
                </p>
              </>
            )}
          </div>
        )}

        {/* Loading State */}
        {loading && (
          <div className="atlas-loading-overlay">
            <div className="loading-card">
              <span className="loading-pulse-spinner" />
              <h3>Analyzing repository structure…</h3>
              <p className="font-mono">Extracting Tree-sitter AST symbols & resolving imports</p>
            </div>
          </div>
        )}

        {/* Floating Zoom & Fit Controls (Linear/Raycast Style) */}
        {graphData && (
          <div className="floating-controls-cluster">
            <div className="floating-zoom-bar">
              <button type="button" className="zoom-btn" onClick={handleZoomOut} title="Zoom out">
                <ZoomOut size={14} />
              </button>
              <span className="zoom-value font-mono">{zoomLevel}%</span>
              <button type="button" className="zoom-btn" onClick={handleZoomIn} title="Zoom in">
                <ZoomIn size={14} />
              </button>
              <button type="button" className="zoom-btn fit" onClick={handleFit} title="Fit to view">
                <Maximize2 size={13} />
              </button>
            </div>
          </div>
        )}

        {/* Floating Minimal Legend */}
        {graphData && (
          <div className="floating-legend">
            <div className="legend-pills-row">
              <span className="legend-item">
                <span className="legend-swatch normal" /> Source
              </span>
              <span className="legend-item">
                <span className="legend-swatch selected" /> Selected
              </span>
              <span className="legend-item">
                <span className="legend-swatch cross-pkg" /> Workspace Pkg
              </span>
              {impactReport && (
                <>
                  <span className="legend-item">
                    <span className="legend-swatch impact-root" /> Root Change
                  </span>
                  <span className="legend-item">
                    <span className="legend-swatch impact-dep" /> Dependent
                  </span>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Footer Status Bar */}
      <footer className="atlas-graph-footer font-mono">
        <div className="footer-left">
          <span>{repositoryName}</span>
          <span className="footer-sep">/</span>
          <span>
            {usedDagreFallback && layoutName === "dagre"
              ? "concentric (dagre fallback)"
              : layoutName}
          </span>
          {graphData && (
            <>
              <span className="footer-sep">/</span>
              <span>{graphData.nodes.length} files</span>
              <span className="footer-sep">·</span>
              <span>{graphData.edges.length} edges</span>
            </>
          )}
        </div>
        <div className="footer-right">
          <span>Scroll to zoom · Drag to pan · Click node to inspect</span>
        </div>
      </footer>
    </section>
  );
};
