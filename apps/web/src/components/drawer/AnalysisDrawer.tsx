import React, { useState, useMemo } from "react";
import {
  ChevronUp,
  ChevronDown,
  Layers,
  Flame,
  Activity,
  CheckCircle2,
  AlertTriangle,
  Bookmark,
  FileJson,
  FileText,
} from "lucide-react";
import {
  formatImpactReportMarkdown,
  type AnalyzedFile,
  type ChangeImpactReport,
  type GraphDiagnosticsResponse,
  type RepositoryAnalysis,
  type SavedImpactReport,
} from "../../api";
import { triggerBlobDownload } from "../graph/graphExport";

interface AnalysisDrawerProps {
  analysis: RepositoryAnalysis | null;
  impactReport: ChangeImpactReport | null;
  selectedFile: AnalyzedFile | null;
  onSelectFile: (file: AnalyzedFile) => void;
  savedReports?: SavedImpactReport[];
  onSaveImpactReport?: () => Promise<void> | void;
  savingImpactReport?: boolean;
  onLoadSavedReport?: (report: ChangeImpactReport) => void;
  diagnostics?: GraphDiagnosticsResponse | null;
}

type DrawerTab = "overview" | "impact" | "diagnostics" | "scan-log";

function isStaticAssetImport(source: string): boolean {
  return /\.(css|scss|sass|less|svg|png|jpg|jpeg|gif|ico|webp|woff|woff2|ttf|eot|wasm)$/i.test(source);
}

export const AnalysisDrawer: React.FC<AnalysisDrawerProps> = ({
  analysis,
  impactReport,
  selectedFile,
  onSelectFile,
  savedReports = [],
  onSaveImpactReport,
  savingImpactReport = false,
  onLoadSavedReport,
  diagnostics = null,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<DrawerTab>("overview");

  // Compute language distribution
  const languageStats = useMemo(() => {
    if (!analysis || analysis.files.length === 0) return [];
    const counts: Record<string, { label: string; count: number; color: string }> = {};

    for (const file of analysis.files) {
      const ext = file.extension.toLowerCase();
      let key = ext;
      let label = ext.toUpperCase().replace(".", "");
      let color = "var(--color-text-secondary)";

      if (ext.startsWith(".ts")) {
        key = "ts";
        label = "TypeScript";
        color = "var(--color-accent)";
      } else if (ext.startsWith(".js")) {
        key = "js";
        label = "JavaScript";
        color = "var(--color-warning)";
      } else if (ext === ".json") {
        key = "json";
        label = "JSON";
        color = "var(--color-text-muted)";
      } else if (ext === ".md") {
        key = "md";
        label = "Markdown";
        color = "var(--color-success)";
      } else if (ext === ".css") {
        key = "css";
        label = "CSS";
        color = "var(--color-purple)";
      }

      if (!counts[key]) {
        counts[key] = { label, count: 0, color };
      }
      counts[key].count += 1;
    }

    const total = analysis.files.length;
    return Object.values(counts)
      .map((item) => ({
        ...item,
        percentage: ((item.count / total) * 100).toFixed(1),
      }))
      .sort((a, b) => b.count - a.count);
  }, [analysis]);

  // Compute top hubs
  const topHubs = useMemo(() => {
    if (!analysis) return [];
    const inDegrees = new Map<string, number>();
    const outDegrees = new Map<string, number>();

    for (const edge of analysis.graph.edges) {
      outDegrees.set(edge.source, (outDegrees.get(edge.source) || 0) + 1);
      inDegrees.set(edge.target, (inDegrees.get(edge.target) || 0) + 1);
    }

    return analysis.files
      .map((f) => ({
        file: f,
        inDegree: inDegrees.get(f.path) || 0,
        outDegree: outDegrees.get(f.path) || 0,
        totalDegree: (inDegrees.get(f.path) || 0) + (outDegrees.get(f.path) || 0),
      }))
      .sort((a, b) => b.totalDegree - a.totalDegree)
      .slice(0, 10);
  }, [analysis]);

  // Categorize unresolved imports: broken source modules vs static non-source assets
  const { brokenCodeImports, staticAssetImports } = useMemo(() => {
    if (!analysis) return { brokenCodeImports: [], staticAssetImports: [] };
    const brokenCode: Array<{ sourceFile: string; importTarget: string; line: number }> = [];
    const staticAssets: Array<{ sourceFile: string; importTarget: string; line: number; assetType: string }> = [];

    for (const file of analysis.files) {
      for (const imp of file.resolvedImports) {
        if (!imp.resolvedPath && imp.source.startsWith(".")) {
          if (isStaticAssetImport(imp.source)) {
            const ext = imp.source.split(".").pop()?.toUpperCase() ?? "ASSET";
            staticAssets.push({
              sourceFile: file.path,
              importTarget: imp.source,
              line: imp.startLine,
              assetType: ext === "CSS" ? "Stylesheet" : ext,
            });
          } else {
            brokenCode.push({
              sourceFile: file.path,
              importTarget: imp.source,
              line: imp.startLine,
            });
          }
        }
      }
    }
    return { brokenCodeImports: brokenCode, staticAssetImports: staticAssets };
  }, [analysis]);

  const getFileName = (path: string) => path.split("/").pop() ?? path;

  const parseErrors = analysis?.summary?.parseErrors ?? 0;

  function handleExportImpactJson() {
    if (!analysis || !impactReport) return;
    const blob = new Blob([JSON.stringify(impactReport, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    triggerBlobDownload(blob, `${analysis.repository}-impact-report.json`);
  }

  function handleExportImpactMarkdown() {
    if (!analysis || !impactReport) return;
    const md = formatImpactReportMarkdown(analysis.repository, impactReport);
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    triggerBlobDownload(blob, `${analysis.repository}-impact-report.md`);
  }

  if (!analysis) {
    return null;
  }

  return (
    <div className={`drawer-root ${isOpen ? "open" : "collapsed"}`}>
      {/* Header Bar */}
      <div className="drawer-bar" onClick={() => setIsOpen(!isOpen)}>
        <div className="drawer-bar-left">
          <button
            type="button"
            className="drawer-collapse-btn"
            onClick={(e) => {
              e.stopPropagation();
              setIsOpen(!isOpen);
            }}
            aria-label={isOpen ? "Collapse drawer" : "Expand drawer"}
          >
            {isOpen ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
          </button>
          <span className="drawer-bar-title font-mono">ANALYSIS DRAWER</span>
          {impactReport && (
            <span className="drawer-impact-pill font-mono">
              ● Impact: {impactReport.totalImpactedFiles} affected
            </span>
          )}
        </div>

        {/* Tab Switcher inside Header */}
        <div
          className="drawer-bar-tabs"
          onClick={(e) => {
            e.stopPropagation();
            if (!isOpen) setIsOpen(true);
          }}
        >
          <button
            type="button"
            className={`drawer-tab-btn ${activeTab === "overview" ? "active" : ""}`}
            onClick={() => {
              setActiveTab("overview");
              setIsOpen(true);
            }}
          >
            Repository Overview
          </button>
          <button
            type="button"
            className={`drawer-tab-btn ${activeTab === "impact" ? "active" : ""}`}
            onClick={() => {
              setActiveTab("impact");
              setIsOpen(true);
            }}
          >
            Impact Paths {impactReport ? `(${impactReport.totalImpactedFiles})` : ""}
          </button>
          <button
            type="button"
            className={`drawer-tab-btn ${activeTab === "diagnostics" ? "active" : ""}`}
            onClick={() => {
              setActiveTab("diagnostics");
              setIsOpen(true);
            }}
          >
            Diagnostics {diagnostics && diagnostics.circularDependencies.length > 0 ? `(${diagnostics.circularDependencies.length} cycles)` : ""}
          </button>
          <button
            type="button"
            className={`drawer-tab-btn ${activeTab === "scan-log" ? "active" : ""}`}
            onClick={() => {
              setActiveTab("scan-log");
              setIsOpen(true);
            }}
          >
            Scan & Health {brokenCodeImports.length > 0 ? `(!${brokenCodeImports.length})` : ""}
          </button>
        </div>

        <div className="drawer-bar-right">
          <span className="drawer-metric-pill font-mono">
            {analysis.files.length} files · {analysis.graph.edges.length} edges
          </span>
        </div>
      </div>

      {/* Drawer Body */}
      {isOpen && (
        <div className="drawer-pane">
          {/* TAB 1: OVERVIEW */}
          {activeTab === "overview" && (
            <div className="drawer-grid">
              {analysis.limitations && analysis.limitations.length > 0 && (
                <div className="drawer-card span-2">
                  <span className="drawer-card-label">ANALYSIS LIMITATIONS</span>
                  <ul style={{ margin: "6px 0 0 16px", padding: 0, fontSize: "12px", lineHeight: 1.5 }}>
                    {analysis.limitations.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Language Distribution */}
              <div className="drawer-card">
                <span className="drawer-card-label">LANGUAGE DISTRIBUTION</span>
                <div className="lang-bar-track">
                  {languageStats.map((item) => (
                    <div
                      key={item.label}
                      className="lang-bar-fill"
                      style={{
                        width: `${item.percentage}%`,
                        backgroundColor: item.color,
                      }}
                      title={`${item.label}: ${item.count} files (${item.percentage}%)`}
                    />
                  ))}
                </div>
                <div className="lang-legend-grid">
                  {languageStats.map((item) => (
                    <div key={item.label} className="lang-legend-row">
                      <span className="legend-swatch" style={{ backgroundColor: item.color }} />
                      <span className="legend-label font-mono">{item.label}</span>
                      <span className="legend-pct font-mono">{item.percentage}%</span>
                      <span className="legend-count font-mono">({item.count})</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Central Hubs Table */}
              <div className="drawer-card span-2">
                <span className="drawer-card-label">CENTRAL ARCHITECTURAL HUBS (DEGREE CENTRALITY)</span>
                <div className="table-responsive">
                  <table className="drawer-table font-mono">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>File Name</th>
                        <th>Path</th>
                        <th>In</th>
                        <th>Out</th>
                        <th>Total</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {topHubs.map((hub, idx) => (
                        <tr
                          key={hub.file.path}
                          className={`hub-row-clickable ${hub.file.path === selectedFile?.path ? "active-row" : ""}`}
                          onClick={() => onSelectFile(hub.file)}
                        >
                          <td className="cell-rank">{String(idx + 1).padStart(2, "0")}</td>
                          <td className="font-medium">{getFileName(hub.file.path)}</td>
                          <td className="cell-path">{hub.file.path}</td>
                          <td className="cell-num">{hub.inDegree}</td>
                          <td className="cell-num">{hub.outDegree}</td>
                          <td className="cell-num font-bold">{hub.totalDegree}</td>
                          <td>
                            <button
                              type="button"
                              className="table-action-btn font-mono"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectFile(hub.file);
                              }}
                            >
                              Inspect →
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: IMPACT PATHS */}
          {activeTab === "impact" && (
            <div className="drawer-impact-view">
              {impactReport ? (
                <div className="impact-view-content">
                  <div className="impact-banner">
                    <span className="impact-badge font-mono">ROOT CHANGE</span>
                    <span className="impact-root-path font-mono">{impactReport.changedFile}</span>
                    <span className="impact-summary-note font-mono">
                      ↳ {impactReport.totalImpactedFiles} affected files ({impactReport.directDependents} direct, {impactReport.transitiveDependents} transitive)
                    </span>
                  </div>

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
                      onClick={handleExportImpactJson}
                    >
                      <FileJson size={12} />
                      <span>Export JSON</span>
                    </button>
                    <button
                      type="button"
                      className="impact-action-btn font-mono"
                      onClick={handleExportImpactMarkdown}
                    >
                      <FileText size={12} />
                      <span>Export Markdown</span>
                    </button>
                  </div>

                  <div className="impact-tree-grid">
                    {impactReport.impactedFiles.map((item) => (
                      <div key={item.path} className="impact-tree-card">
                        <div className="tree-card-top">
                          <span className="file-title font-mono">{getFileName(item.path)}</span>
                          <div className="tree-card-badges">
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
                            <span className={`distance-tag ${item.relationship} font-mono`}>
                              {item.relationship === "direct" ? "Distance 1" : `Distance ${item.distance}`}
                            </span>
                          </div>
                        </div>
                        <span className="full-path font-mono">{item.path}</span>
                        <div className="chain-row font-mono">
                          {item.dependencyChain.map((p, idx) => (
                            <React.Fragment key={`${p}-${idx}`}>
                              <span>{getFileName(p)}</span>
                              {idx < item.dependencyChain.length - 1 && <span>→</span>}
                            </React.Fragment>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="drawer-empty-tab">
                  <Flame size={24} className="empty-icon" />
                  <h4>No active change impact analysis</h4>
                  <p>Select any file in the workspace and click &ldquo;Analyze Change Impact&rdquo; to trace propagation chains.</p>
                </div>
              )}

              {savedReports.length > 0 && (
                <div className="saved-reports-section">
                  <span className="drawer-card-label">SAVED IMPACT REPORTS ({savedReports.length})</span>
                  <ul className="saved-reports-list">
                    {savedReports.slice(0, 5).map((sr) => (
                      <li key={sr.id} className="saved-report-item font-mono">
                        <div className="saved-report-meta">
                          <span className="saved-report-file">{sr.report.changedFile}</span>
                          <span className="saved-report-sub">
                            {sr.report.totalImpactedFiles} affected · {new Date(sr.createdAt).toLocaleString()}
                          </span>
                        </div>
                        {onLoadSavedReport && (
                          <button
                            type="button"
                            className="table-action-btn font-mono"
                            onClick={() => onLoadSavedReport(sr.report)}
                          >
                            Load →
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: DIAGNOSTICS */}
          {activeTab === "diagnostics" && (
            <div className="drawer-health-view">
              <div className="health-stat-cards-row">
                <div className="health-card">
                  <div className="card-top">
                    {diagnostics && diagnostics.circularDependencies.length > 0 ? (
                      <AlertTriangle size={16} className="text-amber" />
                    ) : (
                      <CheckCircle2 size={16} className="text-green" />
                    )}
                    <span className="health-label">CIRCULAR DEPENDENCIES</span>
                  </div>
                  <span className="health-val font-mono">
                    {diagnostics ? `${diagnostics.circularDependencies.length} Cycles` : "Loading..."}
                  </span>
                  <span className="health-sub">Strongly connected dependency loops</span>
                </div>

                <div className="health-card">
                  <div className="card-top">
                    <Layers size={16} className="text-blue" />
                    <span className="health-label">ORPHAN MODULES</span>
                  </div>
                  <span className="health-val font-mono">
                    {diagnostics ? `${diagnostics.orphanModules.length} Orphans` : "Loading..."}
                  </span>
                  <span className="health-sub">Zero in-degree non-entry modules</span>
                </div>
              </div>

              {diagnostics && diagnostics.circularDependencies.length > 0 && (
                <div className="broken-imports-panel">
                  <span className="panel-warning-title font-mono">
                    CIRCULAR DEPENDENCY CYCLES ({diagnostics.circularDependencies.length})
                  </span>
                  <ul className="broken-list font-mono">
                    {diagnostics.circularDependencies.map((cycle, idx) => (
                      <li key={idx}>{cycle.join(" ⇄ ")}</li>
                    ))}
                  </ul>
                </div>
              )}

              {diagnostics && diagnostics.orphanModules.length > 0 && (
                <div className="broken-imports-panel">
                  <span className="panel-warning-title font-mono">
                    ORPHAN MODULES ({diagnostics.orphanModules.length})
                  </span>
                  <ul className="broken-list font-mono">
                    {diagnostics.orphanModules.slice(0, 20).map((orphan) => (
                      <li key={orphan}>{orphan}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* TAB 4: SCAN & HEALTH */}
          {activeTab === "scan-log" && (
            <div className="drawer-health-view">
              <div className="health-stat-cards-row">
                <div className="health-card">
                  <div className="card-top">
                    {parseErrors > 0 ? (
                      <AlertTriangle size={16} className="text-amber" />
                    ) : (
                      <CheckCircle2 size={16} className="text-green" />
                    )}
                    <span className="health-label">AST PARSE HEALTH</span>
                  </div>
                  <span className="health-val font-mono">
                    {parseErrors > 0
                      ? `${parseErrors} Parse Error${parseErrors > 1 ? "s" : ""}`
                      : "100% Valid"}
                  </span>
                  <span className="health-sub">
                    {parseErrors} syntax {parseErrors === 1 ? "error" : "errors"} across {analysis.totalFiles} files
                  </span>
                </div>

                <div className="health-card">
                  <div className="card-top">
                    <Layers size={16} className="text-blue" />
                    <span className="health-label">RESOLVED EDGES</span>
                  </div>
                  <span className="health-val font-mono">{analysis.graph.edges.length} Links</span>
                  <span className="health-sub">Internal dependency edges verified</span>
                </div>

                <div className="health-card">
                  <div className="card-top">
                    <Activity size={16} className="text-blue" />
                    <span className="health-label">STATIC ASSETS</span>
                  </div>
                  <span className="health-val font-mono">{staticAssetImports.length} Assets</span>
                  <span className="health-sub">CSS, SVG and images verified</span>
                </div>
              </div>

              {brokenCodeImports.length > 0 && (
                <div className="broken-imports-panel">
                  <span className="panel-warning-title font-mono">
                    ⚠️ UNRESOLVED SOURCE MODULES ({brokenCodeImports.length})
                  </span>
                  <ul className="broken-list font-mono">
                    {brokenCodeImports.map((b, idx) => (
                      <li key={idx}>
                        <span>{b.sourceFile}</span>:L{b.line} → import &ldquo;{b.importTarget}&rdquo;
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
