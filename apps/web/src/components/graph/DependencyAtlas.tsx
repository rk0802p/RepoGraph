import React, { useEffect, useRef, useState } from "react";
import cytoscape, { type Core, type LayoutOptions } from "cytoscape";
import dagre from "cytoscape-dagre";
import {
  ZoomIn,
  ZoomOut,
  Maximize2,
  RotateCcw,
  X,
  Compass,
} from "lucide-react";
import type { AnalyzedFile, ChangeImpactReport, DependencyGraph } from "../../api";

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
  activeLayout?: "dagre" | "concentric" | "cose";
  onLayoutChange?: (layout: "dagre" | "concentric" | "cose") => void;
  fitTrigger?: number;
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
  activeLayout,
  onLayoutChange,
  fitTrigger,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);
  const [layoutName, setLayoutName] = useState<"dagre" | "concentric" | "cose">(activeLayout || "dagre");
  const [viewMode, setViewMode] = useState<"map" | "symbols" | "imports">("map");
  const [zoomLevel, setZoomLevel] = useState(100);

  // Sync external activeLayout if provided
  useEffect(() => {
    if (activeLayout && activeLayout !== layoutName) {
      setLayoutName(activeLayout);
    }
  }, [activeLayout]);

  // Trigger fit when fitTrigger updates
  useEffect(() => {
    if (fitTrigger && cyRef.current) {
      cyRef.current.fit(undefined, 40);
      setZoomLevel(Math.round(cyRef.current.zoom() * 100));
    }
  }, [fitTrigger]);

  // Layout configurations
  const getLayoutConfig = (name: "dagre" | "concentric" | "cose"): LayoutOptions => {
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
          padding: 30,
        } as unknown as LayoutOptions;
      case "concentric":
        return {
          name: "concentric" as const,
          concentric: (node: cytoscape.NodeSingular) => node.degree(),
          levelWidth: () => 2,
          padding: 40,
          nodeDimensionsIncludeLabels: true,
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
        };
    }
  };

  const getFileBaseName = (path: string) => path.split("/").pop() ?? path;

  // Initialize and update Cytoscape graph
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !graphData || graphData.nodes.length === 0) return;

    cyRef.current?.destroy();

    const elements: cytoscape.ElementDefinition[] = [
      ...graphData.nodes.map((node) => {
        const fileObj = files.find((f) => f.path === node.path);
        const symbolCount = fileObj?.symbols.length ?? 0;
        const baseName = getFileBaseName(node.path);
        const ext = node.extension.toLowerCase();
        let langColor = "#3178C6"; // TS default
        if (ext.startsWith(".js")) langColor = "#D97706";
        else if (ext === ".json") langColor = "#6B7280";
        else if (ext === ".md") langColor = "#0D9488";
        else if (ext === ".css") langColor = "#8B5CF6";

        return {
          data: {
            id: node.id,
            label: baseName,
            fullPath: node.path,
            language: node.language,
            extension: node.extension,
            symbolCount,
            langColor,
          },
        };
      }),
      ...graphData.edges.map((edge, idx) => ({
        data: {
          id: edge.id || `edge-${idx}`,
          source: edge.source,
          target: edge.target,
          importSource: edge.importSource,
          startLine: edge.startLine,
          relationType: edge.relationType || "IMPORTS",
          resolutionMethod: edge.resolutionMethod || "ast_relative",
          confidence: edge.confidence || "observed",
        },
        classes: edge.resolutionMethod === "monorepo_workspace" ? "edge-cross-pkg" : "",
      })),
    ];

    const cy = cytoscape({
      container,
      elements,
      style: [
        {
          selector: "node",
          style: {
            shape: "round-rectangle",
            label: "data(label)",
            color: "#17191F",
            "font-size": 11,
            "font-family": "Geist, Inter, -apple-system, sans-serif",
            "font-weight": 500,
            "text-valign": "center",
            "text-halign": "center",
            "text-wrap": "ellipsis",
            "text-max-width": "120px",
            "background-color": "#FFFFFF",
            width: 140,
            height: 36,
            "border-width": 1.5,
            "border-color": "#E5E7EB",
            "overlay-opacity": 0,
            "min-zoomed-font-size": 8,
          },
        },
        {
          selector: "node:selected",
          style: {
            "background-color": "#EDF1FF",
            "border-color": "#4563EB",
            "border-width": 2,
            color: "#4563EB",
            "font-weight": 600,
            "z-index": 10,
          },
        },
        {
          selector: "node.neighbor-connected",
          style: {
            "border-color": "#4563EB",
            "border-width": 1.5,
            "background-color": "#F4F7FF",
            "z-index": 5,
          },
        },
        {
          selector: "node.dimmed",
          style: {
            opacity: 0.18,
            "text-opacity": 0.25,
          },
        },
        {
          selector: "node.impact-changed",
          style: {
            "background-color": "#FDF1EB",
            "border-color": "#E87942",
            "border-width": 2.5,
            width: 148,
            height: 40,
            color: "#E87942",
            "font-weight": 600,
            opacity: 1,
            "text-opacity": 1,
            "z-index": 20,
          },
        },
        {
          selector: "node.impact-direct",
          style: {
            "background-color": "#FFF5EE",
            "border-color": "#E87942",
            "border-width": 2,
            color: "#E87942",
            "font-weight": 500,
            opacity: 1,
            "text-opacity": 1,
            "z-index": 15,
          },
        },
        {
          selector: "node.impact-transitive",
          style: {
            "background-color": "#FAFAFA",
            "border-color": "#FB923C",
            "border-width": 1.5,
            color: "#EA580C",
            opacity: 1,
            "text-opacity": 1,
            "z-index": 12,
          },
        },
        {
          selector: "edge",
          style: {
            width: 1.5,
            "line-color": "#E5E7EB",
            "target-arrow-color": "#9BA3B1",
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
            "line-color": "#4563EB",
            "target-arrow-color": "#4563EB",
          },
        },
        {
          selector: "edge:selected",
          style: {
            "line-color": "#4563EB",
            "target-arrow-color": "#4563EB",
            width: 2,
            opacity: 1,
          },
        },
        {
          selector: "edge.edge-connected",
          style: {
            "line-color": "#4563EB",
            "target-arrow-color": "#4563EB",
            width: 2,
            opacity: 1,
          },
        },
        {
          selector: "edge.dimmed",
          style: {
            opacity: 0.1,
          },
        },
        {
          selector: "edge.impact-path",
          style: {
            "line-color": "#E87942",
            "target-arrow-color": "#E87942",
            width: 2.5,
            opacity: 1,
            "arrow-scale": 1.1,
            "z-index": 15,
          },
        },
      ],
      minZoom: 0.15,
      maxZoom: 3.5,
      wheelSensitivity: 0.25,
      selectionType: "single",
    });

    cyRef.current = cy;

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

    // Node selection
    cy.on("tap", "node", (evt) => {
      const fullPath = evt.target.data("fullPath") as string;
      const file = files.find((f) => f.path === fullPath);
      onSelectFile(file ?? null);
    });

    // Background tap
    cy.on("tap", (evt) => {
      if (evt.target === cy) {
        onSelectFile(null);
      }
    });

    // Initial layout execution
    const layout = cy.layout(getLayoutConfig(layoutName));
    layout.one("layoutstop", () => {
      if (!cy.destroyed()) {
        cy.resize();
        cy.fit(cy.elements(), 35);
        if (cy.zoom() < 0.32) {
          cy.zoom(0.42);
          cy.center();
        }
      }
    });
    layout.run();

    return () => {
      resizeObserver.disconnect();
      cy.destroy();
      if (cyRef.current === cy) {
        cyRef.current = null;
      }
    };
  }, [graphData, layoutName]);

  // Handle Impact Highlighting & Selection Highlighting
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || cy.destroyed()) return;

    const allNodes = cy.nodes();
    const allEdges = cy.edges();

    allNodes.removeClass("dimmed impact-changed impact-direct impact-transitive neighbor-connected");
    allEdges.removeClass("dimmed impact-path edge-connected");

    // Case 1: Impact Report Active
    if (impactReport) {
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

      const pathEdgeKeys = new Set<string>();
      for (const item of impactReport.impactedFiles) {
        const chain = item.dependencyChain;
        for (let i = 0; i < chain.length - 1; i++) {
          const dep = chain[i];
          const importer = chain[i + 1];
          if (dep && importer) {
            pathEdgeKeys.add(`${importer}\u0000${dep}`);
          }
        }
      }

      allEdges.forEach((edge) => {
        const key = `${edge.data("source")}\u0000${edge.data("target")}`;
        if (pathEdgeKeys.has(key)) {
          edge.removeClass("dimmed").addClass("impact-path");
        }
      });

      const impactCluster = cy.elements(".impact-changed, .impact-direct, .impact-transitive");
      if (impactCluster.length > 0) {
        cy.animate(
          {
            fit: { eles: impactCluster, padding: 85 },
            duration: 400,
          },
          { queue: false }
        );
      }

      return;
    }

    // Case 2: Selected File
    if (selectedFile) {
      const selectedNode = cy.getElementById(selectedFile.path);
      if (selectedNode.length > 0) {
        cy.elements().unselect();
        selectedNode.select();

        const neighborhood = selectedNode.neighborhood();
        allNodes.addClass("dimmed");
        allEdges.addClass("dimmed");

        selectedNode.removeClass("dimmed");
        neighborhood.nodes().removeClass("dimmed").addClass("neighbor-connected");
        neighborhood.edges().removeClass("dimmed").addClass("edge-connected");
      }
    }
  }, [impactReport, selectedFile]);

  // Synchronize with external selectedFile change
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || cy.destroyed() || !selectedFile) return;

    const node = cy.getElementById(selectedFile.path);
    if (node.length > 0) {
      const cluster = node.neighborhood().nodes().add(node);
      cy.animate(
        {
          fit: { eles: cluster, padding: 85 },
          duration: 350,
        },
        { queue: false }
      );
    }
  }, [selectedFile]);

  // Handle Global Search filtering/focus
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
    if (!cy) return;
    if (selectedFile) {
      const node = cy.getElementById(selectedFile.path);
      if (node.length > 0) {
        const cluster = node.neighborhood().nodes().add(node);
        cy.animate({ fit: { eles: cluster, padding: 80 }, duration: 300 });
        return;
      }
    }
    if (impactReport) {
      const impactCluster = cy.elements(".impact-changed, .impact-direct, .impact-transitive");
      if (impactCluster.length > 0) {
        cy.animate({ fit: { eles: impactCluster, padding: 80 }, duration: 300 });
        return;
      }
    }
    cy.animate({ fit: { eles: cy.elements(), padding: 40 }, duration: 300 });
  }

  function handleZoomIn() {
    const cy = cyRef.current;
    if (!cy) return;
    cy.zoom({
      level: cy.zoom() * 1.25,
      renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
    });
  }

  function handleZoomOut() {
    const cy = cyRef.current;
    if (!cy) return;
    cy.zoom({
      level: cy.zoom() * 0.8,
      renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
    });
  }

  function handleResetLayout() {
    const cy = cyRef.current;
    if (!cy) return;
    const layout = cy.layout(getLayoutConfig(layoutName));
    layout.one("layoutstop", () => {
      cy.fit(cy.elements(), 40);
    });
    layout.run();
  }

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
                  const val = e.target.value as "dagre" | "concentric" | "cose";
                  setLayoutName(val);
                  onLayoutChange?.(val);
                }}
                className="layout-select font-sans"
                title="Change graph layout algorithm"
              >
                <option value="dagre">Hierarchical (Dagre)</option>
                <option value="concentric">Concentric (Degree)</option>
                <option value="cose">Force-directed (COSE)</option>
              </select>
            </div>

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
              <span>Rearrange</span>
            </button>

            <button
              type="button"
              className="action-pill-btn"
              onClick={handleFit}
              title="Fit map to viewport"
            >
              <Maximize2 size={13} />
              <span>Fit Map</span>
            </button>
          </div>
        )}
      </div>

      {/* Main Canvas Area */}
      <div className="atlas-canvas-container">
        <div className="cytoscape-element" ref={containerRef} />

        {/* Empty State */}
        {!graphData && !loading && (
          <div className="atlas-empty-canvas">
            <div className="empty-compass-icon">
              <Compass size={36} strokeWidth={1.5} />
            </div>
            <h2 className="empty-title">Understand your codebase. Visually.</h2>
            <p className="empty-description">
              Select a repository or enter a directory path, then click <strong>Analyze</strong> to explore AST symbols, dependencies, and change impact.
            </p>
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
          <span>{layoutName}</span>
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
