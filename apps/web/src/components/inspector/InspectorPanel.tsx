import React, { useState, useMemo, useEffect } from "react";
import {
  Code2,
  Copy,
  Check,
  Flame,
  ArrowUpRight,
  ArrowDownRight,
  Box,
  Compass,
  AlertCircle,
  Package,
  FlaskConical,
  Bookmark,
  FileJson,
  FileText,
} from "lucide-react";
import {
  formatImpactReportMarkdown,
  type AnalyzedFile,
  type ChangeImpactReport,
  type ImpactedFile,
  type RepositoryAnalysis,
  type SavedImpactReport,
} from "../../api";
import { isTestFile } from "@repograph/shared-types";
import { triggerBlobDownload } from "../graph/graphExport";
import { SourcePreviewModal } from "./SourcePreviewModal";

interface InspectorPanelProps {
  analysis: RepositoryAnalysis | null;
  selectedFile: AnalyzedFile | null;
  onSelectFile: (file: AnalyzedFile | null) => void;
  impactReport: ChangeImpactReport | null;
  impactLoading: boolean;
  impactError: string | null;
  onAnalyzeImpact: () => void;
  onInspectImpactedFile: (item: ImpactedFile) => void;
  collapsed?: boolean;
  isSourceModalOpen?: boolean;
  onToggleSourceModal?: (open: boolean) => void;
  savedReports?: SavedImpactReport[];
  onSaveImpactReport?: () => Promise<void> | void;
  savingImpactReport?: boolean;
  onLoadSavedReport?: (report: ChangeImpactReport) => void;
}

type InspectorTab = "overview" | "symbols" | "dependencies" | "dependents" | "impact";

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  analysis,
  selectedFile,
  onSelectFile,
  impactReport,
  impactLoading,
  impactError,
  onAnalyzeImpact,
  onInspectImpactedFile,
  collapsed = false,
  isSourceModalOpen: externalSourceModalOpen,
  onToggleSourceModal,
  savedReports = [],
  onSaveImpactReport,
  savingImpactReport = false,
  onLoadSavedReport,
}) => {
  const [activeTab, setActiveTab] = useState<InspectorTab>("overview");

  // Auto-switch to impact tab when impactReport arrives
  useEffect(() => {
    if (impactReport) {
      setActiveTab("impact");
    }
  }, [impactReport]);
  const [internalSourceModalOpen, setInternalSourceModalOpen] = useState(false);
  const [highlightLine, setHighlightLine] = useState<number | null>(null);
  const showSourceModal =
    externalSourceModalOpen !== undefined ? externalSourceModalOpen : internalSourceModalOpen;
  const setSourceModalState = (open: boolean, line: number | null = null) => {
    setHighlightLine(open ? line : null);
    setInternalSourceModalOpen(open);
    onToggleSourceModal?.(open);
  };
  const [copiedPath, setCopiedPath] = useState(false);

  // Compute incoming dependents for selected file from graph edges
  const dependents = useMemo(() => {
    if (!analysis || !selectedFile) return [];
    const incomingSources = new Set<string>();
    for (const edge of analysis.graph.edges) {
      if (edge.target === selectedFile.path) {
        incomingSources.add(edge.source);
      }
    }
    return Array.from(incomingSources)
      .map((srcPath) => analysis.files.find((f) => f.path === srcPath))
      .filter((f): f is AnalyzedFile => Boolean(f));
  }, [analysis, selectedFile]);

  // Top connected hub files across the entire repository
  const topHubFiles = useMemo(() => {
    if (!analysis) return [];
    const degrees = new Map<string, number>();
    for (const edge of analysis.graph.edges) {
      degrees.set(edge.source, (degrees.get(edge.source) || 0) + 1);
      degrees.set(edge.target, (degrees.get(edge.target) || 0) + 1);
    }
    return Array.from(degrees.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([filePath, count]) => {
        const fileObj = analysis.files.find((f) => f.path === filePath);
        return {
          path: filePath,
          file: fileObj,
          connections: count,
        };
      });
  }, [analysis]);

  // Group AST symbols by kind for structured code navigation
  const groupedSymbols = useMemo(() => {
    if (!selectedFile || selectedFile.symbols.length === 0) return [];
    const functions: typeof selectedFile.symbols = [];
    const classes: typeof selectedFile.symbols = [];
    const interfaces: typeof selectedFile.symbols = [];
    const variables: typeof selectedFile.symbols = [];
    const other: typeof selectedFile.symbols = [];

    for (const sym of selectedFile.symbols) {
      if (sym.kind === "function") {
        functions.push(sym);
      } else if (sym.kind === "class") {
        classes.push(sym);
      } else if (sym.kind === "interface" || sym.kind === "type") {
        interfaces.push(sym);
      } else if (sym.kind === "variable") {
        variables.push(sym);
      } else {
        other.push(sym);
      }
    }

    const groups: Array<{ label: string; kind: string; symbols: typeof selectedFile.symbols }> = [];
    if (functions.length > 0) groups.push({ label: "Functions & Methods", kind: "function", symbols: functions });
    if (classes.length > 0) groups.push({ label: "Classes", kind: "class", symbols: classes });
    if (interfaces.length > 0) groups.push({ label: "Interfaces & Types", kind: "interface", symbols: interfaces });
    if (variables.length > 0) groups.push({ label: "Variables & Constants", kind: "variable", symbols: variables });
    if (other.length > 0) groups.push({ label: "Other Declarations", kind: "other", symbols: other });

    return groups;
  }, [selectedFile]);

  // Impact status relative to current selected file
  const isRootChangedFile = Boolean(
    impactReport && selectedFile && impactReport.changedFile === selectedFile.path
  );
  const impactedItemForThisFile = useMemo(() => {
    if (!impactReport || !selectedFile || isRootChangedFile) return null;
    return impactReport.impactedFiles.find((f) => f.path === selectedFile.path) ?? null;
  }, [impactReport, selectedFile, isRootChangedFile]);

  const hasImpactForThisFile = Boolean(isRootChangedFile || impactedItemForThisFile);

  // Candidate tests in blast radius
  const candidateTests = useMemo(() => {
    if (!impactReport) return [];
    return impactReport.impactedFiles.filter((item) => isTestFile(item.path));
  }, [impactReport]);

  function handleCopyPath() {
    if (selectedFile) {
      navigator.clipboard.writeText(selectedFile.path).catch(() => {});
      setCopiedPath(true);
      setTimeout(() => setCopiedPath(false), 2000);
    }
  }

  const getFileName = (path: string) => path.split("/").pop() ?? path;

  // Render Repository Overview when no file is selected
  if (!selectedFile) {
    return (
      <aside className={`inspector-root ${collapsed ? "collapsed" : ""}`}>
        <div className="inspector-header">
          <div className="section-eyebrow">
            <span>INSPECTOR</span>
          </div>
          <h2 className="inspector-title">Repository Blueprint</h2>
          <p className="inspector-subtitle">
            {analysis
              ? `Structural summary for ${analysis.repository}`
              : "No repository currently loaded"}
          </p>
        </div>

        {analysis ? (
          <div className="inspector-body">
            {/* Top Metric Cards */}
            <div className="metric-tiles-grid">
              <div className="metric-tile">
                <span className="metric-label">FILES</span>
                <span className="metric-value font-mono">{analysis.totalFiles}</span>
              </div>
              <div className="metric-tile">
                <span className="metric-label">EDGES</span>
                <span className="metric-value font-mono">{analysis.graph.edges.length}</span>
              </div>
              <div className="metric-tile">
                <span className="metric-label">SYMBOLS</span>
                <span className="metric-value font-mono">
                  {analysis.files.reduce((sum, f) => sum + f.symbols.length, 0)}
                </span>
              </div>
              <div className="metric-tile">
                <span className="metric-label">DENSITY</span>
                <span className="metric-value font-mono">
                  {analysis.totalFiles > 1
                    ? (
                        analysis.graph.edges.length /
                        (analysis.totalFiles * (analysis.totalFiles - 1))
                      ).toFixed(3)
                    : "0.000"}
                </span>
              </div>
            </div>

            {/* Monorepo Package Links card */}
            {analysis.summary && analysis.summary.crossPackageEdges > 0 && (
              <div className="insight-highlight-card">
                <div className="insight-card-icon">
                  <Package size={16} />
                </div>
                <div className="insight-card-content">
                  <span className="insight-card-title">Monorepo Workspace Packages</span>
                  <span className="insight-card-desc">
                    {analysis.summary.crossPackageEdges} observed cross-package boundaries linked
                  </span>
                </div>
              </div>
            )}

            {/* Most Connected Hubs */}
            <div className="inspector-section">
              <span className="section-label">MOST CONNECTED FILES (HUBS)</span>
              <ul className="hub-list">
                {topHubFiles.map((hub) => (
                  <li key={hub.path} className="hub-item">
                    <button
                      type="button"
                      className="hub-btn"
                      onClick={() => hub.file && onSelectFile(hub.file)}
                    >
                      <div className="hub-info">
                        <span className="hub-name font-mono">{getFileName(hub.path)}</span>
                        <span className="hub-path font-mono">{hub.path}</span>
                      </div>
                      <span className="hub-count-badge font-mono">
                        {hub.connections} edges
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            <div className="inspector-tip-card">
              <div className="tip-header">
                <Compass size={14} className="tip-icon" />
                <span>INTERACTIVE GRAPH</span>
              </div>
              <p>
                Click any file node in the graph or select from the left rail to view AST symbols, incoming dependents, outgoing imports, or run change impact analysis.
              </p>
            </div>
          </div>
        ) : (
          <div className="inspector-empty-state">
            <Box size={32} className="empty-icon" />
            <h3>No file selected</h3>
            <p>Select any node in the graph or file in the rail to inspect its code intelligence.</p>
          </div>
        )}
      </aside>
    );
  }

  return (
    <aside className={`inspector-root ${collapsed ? "collapsed" : ""}`}>
      {/* 1. FILE HEADER */}
      <div className="inspector-header">
        <div className="inspector-header-top">
          <div className="file-title-wrap">
            <span className="section-eyebrow">INSPECTOR</span>
            <h2 className="selected-filename font-mono">
              {getFileName(selectedFile.path)}
            </h2>
            <div className="selected-file-meta">
              <span className="lang-tag font-mono">{selectedFile.language}</span>
              <span className="file-path font-mono">{selectedFile.path}</span>
            </div>
          </div>

          <div className="inspector-header-actions">
            <button
              type="button"
              className="action-icon-btn"
              onClick={handleCopyPath}
              title="Copy relative file path"
            >
              {copiedPath ? <Check size={14} className="text-green" /> : <Copy size={14} />}
            </button>
            <button
              type="button"
              className="action-icon-btn"
              onClick={() => setSourceModalState(true)}
              title="View source code preview"
            >
              <Code2 size={14} />
            </button>
          </div>
        </div>

        {/* Change Impact Analysis CTA / Dependent Status Card */}
        {impactedItemForThisFile ? (
          <div className="impact-dependent-card">
            <div className="dependent-card-header">
              <span className="impact-badge-dependent font-mono">
                {impactedItemForThisFile.relationship.toUpperCase()} DEPENDENT ({impactedItemForThisFile.distance})
              </span>
              <button
                type="button"
                className="jump-root-btn font-mono"
                onClick={() => {
                  const rootObj = analysis?.files.find((f) => f.path === impactReport?.changedFile);
                  if (rootObj) onSelectFile(rootObj);
                }}
                title="Jump to root of change in graph"
              >
                Root Change →
              </button>
            </div>
            <p className="dependent-card-desc font-mono">
              In blast radius of {getFileName(impactReport!.changedFile)}
            </p>
          </div>
        ) : (
          <div className="inspector-cta-bar">
            <button
              type="button"
              className={`impact-cta-btn ${isRootChangedFile ? "active" : ""}`}
              onClick={onAnalyzeImpact}
              disabled={impactLoading}
            >
              {impactLoading ? (
                <>
                  <span className="mini-spinner" />
                  <span>Tracing Impact...</span>
                </>
              ) : isRootChangedFile ? (
                <>
                  <Flame size={14} />
                  <span>Impact Traced ({impactReport!.totalImpactedFiles} files)</span>
                </>
              ) : (
                <>
                  <Flame size={14} />
                  <span>Analyze Change Impact</span>
                </>
              )}
            </button>
          </div>
        )}

        {impactError && (
          <div className="impact-error-toast font-mono">
            <AlertCircle size={13} />
            <span>{impactError}</span>
          </div>
        )}
      </div>

      {/* 2. INSPECTOR TABS */}
      <div className="inspector-tabs-bar">
        <button
          type="button"
          className={`inspector-tab ${activeTab === "overview" ? "active" : ""}`}
          onClick={() => setActiveTab("overview")}
        >
          Overview
        </button>
        <button
          type="button"
          className={`inspector-tab ${activeTab === "symbols" ? "active" : ""}`}
          onClick={() => setActiveTab("symbols")}
        >
          Symbols ({selectedFile.symbols.length})
        </button>
        <button
          type="button"
          className={`inspector-tab ${activeTab === "dependencies" ? "active" : ""}`}
          onClick={() => setActiveTab("dependencies")}
        >
          Deps ({selectedFile.dependencies.length})
        </button>
        <button
          type="button"
          className={`inspector-tab ${activeTab === "dependents" ? "active" : ""}`}
          onClick={() => setActiveTab("dependents")}
        >
          Dependents ({dependents.length})
        </button>
        {hasImpactForThisFile && (
          <button
            type="button"
            className={`inspector-tab tab-impact ${activeTab === "impact" ? "active" : ""}`}
            onClick={() => setActiveTab("impact")}
          >
            Impact ({impactReport.totalImpactedFiles})
          </button>
        )}
      </div>

      {/* 3. TAB CONTENTS */}
      <div className="inspector-body">
        {/* TAB 1: OVERVIEW */}
        {activeTab === "overview" && (
          <div className="tab-pane">
            <div className="metric-tiles-grid">
              <div className="metric-tile">
                <span className="metric-label">IMPORTS</span>
                <span className="metric-value font-mono">{selectedFile.imports.length}</span>
              </div>
              <div className="metric-tile">
                <span className="metric-label">DEPENDENCIES</span>
                <span className="metric-value font-mono">{selectedFile.dependencies.length}</span>
              </div>
              <div className="metric-tile">
                <span className="metric-label">DEPENDENTS</span>
                <span className="metric-value font-mono">{dependents.length}</span>
              </div>
              <div className="metric-tile">
                <span className="metric-label">TOTAL CENTRALITY</span>
                <span className="metric-value font-mono">{selectedFile.dependencies.length + dependents.length}</span>
              </div>
            </div>

            <div className="inspector-section">
              <span className="section-label"><span className="section-index font-mono">01</span> FILE SPECIFICATIONS</span>
              <div className="property-table">
                <div className="property-row">
                  <span className="prop-name">Extension</span>
                  <span className="prop-value font-mono">{selectedFile.extension}</span>
                </div>
                <div className="property-row">
                  <span className="prop-name">Parser</span>
                  <span className="prop-value font-mono">
                    {selectedFile.language} (
                    {selectedFile.extension === ".py" || selectedFile.extension === ".go"
                      ? "Regex adapter"
                      : "Tree-sitter"}
                    )
                  </span>
                </div>
                <div className="property-row">
                  <span className="prop-name">Test File</span>
                  <span className="prop-value font-mono">
                    {isTestFile(selectedFile.path) ? "Yes" : "No"}
                  </span>
                </div>
              </div>
            </div>

            {isRootChangedFile && impactReport && (
              <div className="impact-overview-card">
                <div className="impact-card-header">
                  <span className="impact-card-title">Change Impact Propagation</span>
                  <span className="impact-card-badge font-mono">
                    {impactReport.totalImpactedFiles} affected
                  </span>
                </div>
                <p className="impact-card-desc">
                  Changes to this file statically propagate to{" "}
                  <strong>{impactReport.directDependents} direct</strong> and{" "}
                  <strong>{impactReport.transitiveDependents} transitive</strong> dependents.
                  {candidateTests.length > 0 && (
                    <> Identified <strong>{candidateTests.length} candidate test{candidateTests.length > 1 ? "s" : ""}</strong> at risk.</>
                  )}
                </p>
              </div>
            )}

            {impactedItemForThisFile && impactReport && (
              <div className="impact-overview-card dependent-card">
                <div className="impact-card-header">
                  <span className="impact-card-title">Impact Propagation Dependent</span>
                  <span className="impact-card-badge font-mono">
                    Distance {impactedItemForThisFile.distance}
                  </span>
                </div>
                <p className="impact-card-desc">
                  This file is a <strong>{impactedItemForThisFile.relationship}</strong> dependent affected by changes in{" "}
                  <strong>{getFileName(impactReport.changedFile)}</strong>.
                </p>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: SYMBOLS */}
        {activeTab === "symbols" && (
          <div className="tab-pane">
            {groupedSymbols.length === 0 ? (
              <p className="empty-tab-text">No top-level declarations extracted from AST.</p>
            ) : (
              <div className="symbols-grouped-view">
                {groupedSymbols.map((group) => (
                  <div key={group.kind} className="symbol-group">
                    <div className="symbol-group-header">
                      <span className="symbol-group-title font-mono">{group.label}</span>
                      <span className="symbol-group-count font-mono">{group.symbols.length}</span>
                    </div>
                    <ul className="symbols-list">
                      {group.symbols.map((sym, idx) => (
                        <li key={`${sym.name}-${idx}`} className="symbol-item">
                          <div className="symbol-info">
                            <span className={`symbol-kind-badge kind-${sym.kind} font-mono`}>
                              {sym.kind === "interface" ? "iface" : sym.kind.slice(0, 4)}
                            </span>
                            <span className="symbol-name font-mono" title={sym.name}>
                              {sym.name}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="symbol-line-btn font-mono"
                            onClick={() => setSourceModalState(true, sym.startLine)}
                            title="Jump to code location in source viewer"
                          >
                            L{sym.startLine}–{sym.endLine}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: DEPENDENCIES (Outgoing) */}
        {activeTab === "dependencies" && (
          <div className="tab-pane">
            {selectedFile.dependencies.length === 0 ? (
              <p className="empty-tab-text">This file has no local repository dependencies.</p>
            ) : (
              <ul className="deps-list">
                {selectedFile.dependencies.map((depPath) => {
                  const targetFile = analysis?.files.find((f) => f.path === depPath);
                  const matchingResolved = selectedFile.resolvedImports.find(
                    (ri) => ri.resolvedPath === depPath
                  );
                  const graphEdge = analysis?.graph.edges.find(
                    (e) => e.source === selectedFile.path && e.target === depPath
                  );
                  const confidence =
                    graphEdge?.confidence ??
                    (matchingResolved?.isDynamic ? "likely" : "observed");
                  const isCrossPackage =
                    matchingResolved?.resolutionMethod === "monorepo_workspace";

                  return (
                    <li key={depPath} className="dep-item">
                      <div className="dep-item-body">
                        <div className="dep-item-header">
                          <span className="dep-name font-mono">{getFileName(depPath)}</span>
                          <span
                            className={`confidence-badge ${confidence} font-mono`}
                            title={
                              confidence === "likely"
                                ? "Inferred or dynamic dependency"
                                : "Statically observed dependency"
                            }
                          >
                            {confidence}
                          </span>
                          {isCrossPackage && (
                            <span className="workspace-pkg-badge font-mono">
                              Workspace Package
                            </span>
                          )}
                        </div>
                        <span className="dep-path font-mono">{depPath}</span>
                        {matchingResolved && (
                          <span className="dep-evidence font-mono">
                            Line {matchingResolved.startLine}: import &ldquo;{matchingResolved.source}&rdquo;
                          </span>
                        )}
                      </div>
                      {targetFile && (
                        <button
                          type="button"
                          className="jump-btn font-mono"
                          onClick={() => onSelectFile(targetFile)}
                          title="Jump to this dependency in atlas"
                        >
                          Jump <ArrowUpRight size={12} />
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {/* TAB 4: DEPENDENTS (Incoming) */}
        {activeTab === "dependents" && (
          <div className="tab-pane">
            {dependents.length === 0 ? (
              <p className="empty-tab-text">No other files in this repository import this file.</p>
            ) : (
              <ul className="deps-list">
                {dependents.map((depFile) => {
                  const incomingEdge = analysis?.graph.edges.find(
                    (e) => e.source === depFile.path && e.target === selectedFile.path
                  );
                  const confidence = incomingEdge?.confidence ?? "observed";

                  return (
                    <li key={depFile.path} className="dep-item">
                      <div className="dep-item-body">
                        <div className="dep-item-header">
                          <span className="dep-name font-mono">{getFileName(depFile.path)}</span>
                          <span
                            className={`confidence-badge ${confidence} font-mono`}
                            title={
                              confidence === "likely"
                                ? "Inferred or dynamic dependent"
                                : "Statically observed dependent"
                            }
                          >
                            {confidence}
                          </span>
                        </div>
                        <span className="dep-path font-mono">{depFile.path}</span>
                      </div>
                      <button
                        type="button"
                        className="jump-btn font-mono"
                        onClick={() => onSelectFile(depFile)}
                        title="Jump to this dependent in atlas"
                      >
                        Jump <ArrowDownRight size={12} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {/* TAB 5: IMPACT */}
        {activeTab === "impact" && impactReport && (
          <div className="tab-pane">
            {/* Root Change Banner */}
            <div className="impact-root-banner">
              <div className="banner-top">
                <span className="impact-root-badge font-mono">ROOT CHANGE</span>
                <span className="impact-root-file font-mono">{getFileName(impactReport.changedFile)}</span>
                {!isRootChangedFile && (
                  <button
                    type="button"
                    className="jump-root-btn font-mono"
                    onClick={() => {
                      const rootObj = analysis?.files.find((f) => f.path === impactReport.changedFile);
                      if (rootObj) onSelectFile(rootObj);
                    }}
                    title="Jump to root of change"
                  >
                    View Root →
                  </button>
                )}
              </div>
              <span className="impact-root-path font-mono">{impactReport.changedFile}</span>
            </div>

            {/* Save & Export Impact Report Actions */}
            <div className="impact-actions-bar">
              {onSaveImpactReport && (
                <button
                  type="button"
                  className="impact-action-btn font-mono"
                  onClick={() => void onSaveImpactReport()}
                  disabled={savingImpactReport}
                >
                  <Bookmark size={12} />
                  <span>{savingImpactReport ? "Saving..." : "Save Report"}</span>
                </button>
              )}
              <button
                type="button"
                className="impact-action-btn font-mono"
                onClick={() => {
                  if (!analysis) return;
                  const blob = new Blob([JSON.stringify(impactReport, null, 2)], {
                    type: "application/json;charset=utf-8",
                  });
                  triggerBlobDownload(blob, `${analysis.repository}-impact-report.json`);
                }}
              >
                <FileJson size={12} />
                <span>Export JSON</span>
              </button>
              <button
                type="button"
                className="impact-action-btn font-mono"
                onClick={() => {
                  if (!analysis) return;
                  const md = formatImpactReportMarkdown(analysis.repository, impactReport);
                  const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
                  triggerBlobDownload(blob, `${analysis.repository}-impact-report.md`);
                }}
              >
                <FileText size={12} />
                <span>Export Markdown</span>
              </button>
            </div>

            {/* Impact Blast Radius Metric Tiles */}
            <div className="impact-stats-row">
              <div className="metric-tile">
                <span className="metric-label">DIRECT</span>
                <span className="metric-value font-mono">{impactReport.directDependents}</span>
              </div>
              <div className="metric-tile">
                <span className="metric-label">TRANSITIVE</span>
                <span className="metric-value font-mono">{impactReport.transitiveDependents}</span>
              </div>
              <div className="metric-tile">
                <span className="metric-label">TESTS AT RISK</span>
                <span className="metric-value font-mono">{candidateTests.length}</span>
              </div>
            </div>

            {/* Candidate Tests to Re-Run Section */}
            {candidateTests.length > 0 ? (
              <div className="inspector-section candidate-tests-section">
                <div className="candidate-tests-header">
                  <FlaskConical size={13} className="text-amber" />
                  <span className="section-label">CANDIDATE TESTS TO RE-RUN</span>
                  <span className="candidate-tests-count font-mono">{candidateTests.length}</span>
                </div>
                <ul className="candidate-tests-list">
                  {candidateTests.map((t) => (
                    <li key={t.path} className="candidate-test-item">
                      <div className="candidate-test-info">
                        <span className="candidate-test-badge font-mono">TEST</span>
                        <span className="candidate-test-name font-mono">{getFileName(t.path)}</span>
                        <span className={`impact-distance-badge ${t.relationship} font-mono`}>
                          D{t.distance}
                        </span>
                      </div>
                      <span className="candidate-test-path font-mono">{t.path}</span>
                      <button
                        type="button"
                        className="jump-btn font-mono"
                        onClick={() => onInspectImpactedFile(t)}
                        title="Focus test file in atlas"
                      >
                        Inspect <ArrowUpRight size={12} />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="candidate-tests-empty font-mono">
                <span>No automated test files directly in this blast radius.</span>
              </div>
            )}

            {/* Impacted Propagation Chains */}
            <div className="inspector-section">
              <span className="section-label">IMPACT PROPAGATION PATHS ({impactReport.totalImpactedFiles})</span>
              <ul className="impact-chain-list">
                {impactReport.impactedFiles.map((item) => {
                  const isCurrentSelected = item.path === selectedFile?.path;
                  return (
                    <li key={item.path} className={`impact-chain-item ${isCurrentSelected ? "active-item" : ""}`}>
                      <div className="impact-item-header">
                        <span className="impact-file-name font-mono">{getFileName(item.path)}</span>
                        <div className="impact-item-badges">
                          {item.confidence && (
                            <span
                              className={`confidence-badge ${item.confidence} font-mono`}
                              title={
                                item.confidence === "likely"
                                  ? "Path includes inferred or dynamic link"
                                  : "Statically observed impact path"
                              }
                            >
                              {item.confidence}
                            </span>
                          )}
                          <span className={`impact-distance-badge ${item.relationship} font-mono`}>
                            {item.relationship === "direct" ? "Direct (1)" : `Transitive (${item.distance})`}
                          </span>
                        </div>
                      </div>
                      <span className="impact-chain-path font-mono">{item.path}</span>
                      <div className="impact-chain-breadcrumbs font-mono">
                        {item.dependencyChain.map((p, idx) => {
                          const chainFile = analysis?.files.find((f) => f.path === p);
                          const isStepSelected = p === selectedFile?.path;
                          return (
                            <React.Fragment key={`${p}-${idx}`}>
                              <button
                                type="button"
                                className={`chain-node-btn ${isStepSelected ? "active" : ""}`}
                                onClick={() => chainFile && onSelectFile(chainFile)}
                                title={`Focus ${p} in graph`}
                              >
                                {getFileName(p)}
                              </button>
                              {idx < item.dependencyChain.length - 1 && <span className="chain-sep">→</span>}
                            </React.Fragment>
                          );
                        })}
                      </div>
                      <button
                        type="button"
                        className="inspect-impact-btn font-mono"
                        onClick={() => onInspectImpactedFile(item)}
                      >
                        Inspect in Atlas →
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>

            {savedReports.length > 0 && (
              <div className="saved-reports-section">
                <span className="section-label"><span className="section-index font-mono">02</span> SAVED REPORTS ({savedReports.length})</span>
                <ul className="saved-reports-list">
                  {savedReports.slice(0, 5).map((sr) => {
                    const d = sr.createdAt ? new Date(sr.createdAt) : null;
                    const dateStr = d && !Number.isNaN(d.getTime())
                      ? `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`
                      : null;
                    return (
                      <li key={sr.id} className="saved-report-item font-mono">
                        <div className="saved-report-meta">
                          <span className="saved-report-file">{getFileName(sr.report.changedFile)}</span>
                          <span className="saved-report-sub">
                            {dateStr ? `${dateStr} · ` : ""}{sr.report.totalImpactedFiles} affected
                          </span>
                        </div>
                        {onLoadSavedReport && (
                          <button
                            type="button"
                            className="jump-btn font-mono"
                            onClick={() => onLoadSavedReport(sr.report)}
                          >
                            Load
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Source Preview Modal */}
      {showSourceModal && (
        <SourcePreviewModal
          repositoryName={analysis?.repository ?? "RepoGraph"}
          filePath={selectedFile.path}
          highlightLine={highlightLine}
          onClose={() => setSourceModalState(false)}
        />
      )}
    </aside>
  );
};
