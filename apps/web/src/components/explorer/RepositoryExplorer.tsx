import React, { useState, useMemo } from "react";
import {
  Search,
  Network,
  Unplug,
  Package,
} from "lucide-react";
import type { AnalyzedFile, RepositoryAnalysis } from "../../api";
import { FileTree } from "./FileTree";

interface RepositoryExplorerProps {
  repositoryPath: string;
  onRepositoryPathChange: (path: string) => void;
  onAnalyze: (path: string) => void;
  loading: boolean;
  error: string | null;
  analysis: RepositoryAnalysis | null;
  selectedFile: AnalyzedFile | null;
  onSelectFile: (file: AnalyzedFile) => void;
  impactedPaths: Set<string>;
  changedFilePath: string | null;
  collapsed?: boolean;
}

export type InsightFilter = "none" | "modules" | "hubs" | "orphans";

export const RepositoryExplorer: React.FC<RepositoryExplorerProps> = ({
  repositoryPath,
  onRepositoryPathChange,
  onAnalyze,
  loading,
  error,
  analysis,
  selectedFile,
  onSelectFile,
  impactedPaths,
  changedFilePath,
  collapsed = false,
}) => {
  const [treeSearch, setTreeSearch] = useState("");
  const [selectedLanguage, setSelectedLanguage] = useState<string>("all");
  const [showTests, setShowTests] = useState(true);
  const [activeInsight, setActiveInsight] = useState<InsightFilter>("none");

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (repositoryPath.trim()) {
      onAnalyze(repositoryPath.trim());
    }
  }

  // Identify high-coupling hub files (degree >= 3)
  const highCouplingFiles = useMemo(() => {
    if (!analysis) return [];
    const degreeMap = new Map<string, number>();
    for (const edge of analysis.graph.edges) {
      degreeMap.set(edge.source, (degreeMap.get(edge.source) || 0) + 1);
      degreeMap.set(edge.target, (degreeMap.get(edge.target) || 0) + 1);
    }
    return analysis.files
      .map((f) => ({ file: f, degree: degreeMap.get(f.path) || 0 }))
      .filter((item) => item.degree >= 3)
      .sort((a, b) => b.degree - a.degree);
  }, [analysis]);

  // Identify orphan files (degree === 0)
  const orphanFiles = useMemo(() => {
    if (!analysis) return [];
    const connected = new Set<string>();
    for (const edge of analysis.graph.edges) {
      connected.add(edge.source);
      connected.add(edge.target);
    }
    return analysis.files.filter((f) => !connected.has(f.path));
  }, [analysis]);

  // Modules / packages groups
  const modulePackages = useMemo(() => {
    if (!analysis) return [];
    const groups = new Map<string, number>();
    for (const file of analysis.files) {
      const parts = file.path.split("/");
      const prefix = parts.length > 2 ? `${parts[0]}/${parts[1]}` : parts[0];
      groups.set(prefix, (groups.get(prefix) || 0) + 1);
    }
    return Array.from(groups.entries()).map(([name, count]) => ({ name, count }));
  }, [analysis]);

  // Files to display based on active insight filter
  const displayedFiles = useMemo(() => {
    if (!analysis) return [];
    if (activeInsight === "hubs") {
      return highCouplingFiles.map((h) => h.file);
    }
    if (activeInsight === "orphans") {
      return orphanFiles;
    }
    return analysis.files;
  }, [analysis, activeInsight, highCouplingFiles, orphanFiles]);

  return (
    <aside className={`explorer-root ${collapsed ? "collapsed" : ""}`}>
      {/* 1. WORKSPACE HEADER */}
      <div className="explorer-header">
        <div className="section-eyebrow">
          <span>WORKSPACE</span>
          {analysis && (
            <span className="file-count-badge font-mono">{analysis.totalFiles}</span>
          )}
        </div>

        {/* Compact Target Path Form */}
        <form onSubmit={handleSubmit} className="target-input-row">
          <input
            type="text"
            value={repositoryPath}
            onChange={(e) => onRepositoryPathChange(e.target.value)}
            placeholder="Target path (e.g. .)"
            className="target-input font-mono"
            disabled={loading}
          />
          <button
            type="submit"
            className="target-submit-btn"
            disabled={loading || !repositoryPath.trim()}
            title="Scan target repository"
          >
            {loading ? <span className="mini-spinner" /> : "Scan"}
          </button>
        </form>

        {error && <div className="target-error-banner font-mono">{error}</div>}

        {/* Tree Search & Filter Toolbar */}
        <div className="tree-search-bar">
          <Search size={13} className="tree-search-icon" />
          <input
            type="text"
            value={treeSearch}
            onChange={(e) => setTreeSearch(e.target.value)}
            placeholder="Filter files or symbols..."
            className="tree-search-input font-sans"
          />
          {treeSearch && (
            <button
              type="button"
              className="tree-search-clear"
              onClick={() => setTreeSearch("")}
            >
              ×
            </button>
          )}
        </div>

        {/* Language & Test filter chips */}
        <div className="filter-chips-row">
          <button
            type="button"
            className={`filter-chip ${selectedLanguage === "all" ? "active" : ""}`}
            onClick={() => setSelectedLanguage("all")}
          >
            All
          </button>
          <button
            type="button"
            className={`filter-chip ${selectedLanguage === "ts" ? "active" : ""}`}
            onClick={() => setSelectedLanguage("ts")}
          >
            TS
          </button>
          <button
            type="button"
            className={`filter-chip ${selectedLanguage === "js" ? "active" : ""}`}
            onClick={() => setSelectedLanguage("js")}
          >
            JS
          </button>
          <button
            type="button"
            className={`filter-chip toggle-chip ${showTests ? "active" : ""}`}
            onClick={() => setShowTests((v) => !v)}
            title="Toggle unit test and spec files"
          >
            Tests
          </button>
        </div>
      </div>

      {/* 2. FILE TREE SCROLL AREA */}
      <div className="explorer-tree-area">
        {analysis ? (
          <FileTree
            files={displayedFiles}
            selectedFile={selectedFile}
            onSelectFile={onSelectFile}
            impactedPaths={impactedPaths}
            changedFilePath={changedFilePath}
            searchFilter={treeSearch}
            selectedLanguage={selectedLanguage}
            showTests={showTests}
          />
        ) : (
          <div className="explorer-loading-state">
            <span className="mini-spinner-large" />
            <p>Scanning repository...</p>
          </div>
        )}
      </div>

      {/* 3. INSIGHTS SECTION (Raycast/Linear Style) */}
      <div className="explorer-insights-section">
        <div className="insights-header">
          <span className="section-eyebrow">INSIGHTS</span>
          {activeInsight !== "none" && (
            <button
              type="button"
              className="insights-reset-btn font-mono"
              onClick={() => setActiveInsight("none")}
            >
              Reset
            </button>
          )}
        </div>

        <div className="insights-nav">
          {/* Modules Filter */}
          <button
            type="button"
            className={`insight-item-btn ${activeInsight === "modules" ? "active" : ""}`}
            onClick={() =>
              setActiveInsight((prev) => (prev === "modules" ? "none" : "modules"))
            }
          >
            <div className="insight-icon">
              <Package size={14} />
            </div>
            <span className="insight-title">Modules</span>
            <span className="insight-badge font-mono">{modulePackages.length}</span>
          </button>

          {/* High Coupling (Hubs) Filter */}
          <button
            type="button"
            className={`insight-item-btn ${activeInsight === "hubs" ? "active" : ""}`}
            onClick={() =>
              setActiveInsight((prev) => (prev === "hubs" ? "none" : "hubs"))
            }
          >
            <div className="insight-icon accent-orange">
              <Network size={14} />
            </div>
            <span className="insight-title">High coupling</span>
            <span className="insight-badge font-mono">{highCouplingFiles.length}</span>
          </button>

          {/* Orphan Files Filter */}
          <button
            type="button"
            className={`insight-item-btn ${activeInsight === "orphans" ? "active" : ""}`}
            onClick={() =>
              setActiveInsight((prev) => (prev === "orphans" ? "none" : "orphans"))
            }
          >
            <div className="insight-icon">
              <Unplug size={14} />
            </div>
            <span className="insight-title">Orphan files</span>
            <span className="insight-badge font-mono">{orphanFiles.length}</span>
          </button>
        </div>

        {/* Expanded Modules Preview if active */}
        {activeInsight === "modules" && (
          <div className="modules-expanded-list">
            {modulePackages.map((mod) => (
              <div key={mod.name} className="module-row font-mono">
                <span className="module-name">{mod.name}</span>
                <span className="module-count">{mod.count} files</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
};
