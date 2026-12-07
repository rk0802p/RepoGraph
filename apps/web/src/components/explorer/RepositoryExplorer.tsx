import React, { useState, useMemo } from "react";
import {
  Search,
  Network,
  Unplug,
  Package,
  RefreshCw,
  FolderTree,
  Activity,
  X,
} from "lucide-react";
import {
  validateGitHubUrlClient,
  type AnalyzedFile,
  type RepositoryAnalysis,
} from "../../api";
import { FileTree } from "./FileTree";

interface RepositoryExplorerProps {
  repositoryPath: string;
  onRepositoryPathChange: (path: string) => void;
  onAnalyze: (path: string) => void;
  onCloneGitHubRepo?: (url: string) => Promise<void> | void;
  loading: boolean;
  error: string | null;
  analysis: RepositoryAnalysis | null;
  selectedFile: AnalyzedFile | null;
  onSelectFile: (file: AnalyzedFile) => void;
  impactedPaths: Set<string>;
  changedFilePath: string | null;
  collapsed?: boolean;
  isServerless?: boolean;
}

export type ExplorerTab = "workspace" | "insights";

export const RepositoryExplorer: React.FC<RepositoryExplorerProps> = ({
  repositoryPath,
  onRepositoryPathChange,
  onAnalyze,
  onCloneGitHubRepo,
  loading,
  error,
  analysis,
  selectedFile,
  onSelectFile,
  impactedPaths,
  changedFilePath,
  collapsed = false,
  isServerless = false,
}) => {
  const [activeTab, setActiveTab] = useState<ExplorerTab>("workspace");
  const [treeSearch, setTreeSearch] = useState("");
  const [selectedLanguage, setSelectedLanguage] = useState<string>("all");
  const [showTests, setShowTests] = useState(true);
  const [githubUrlInput, setGithubUrlInput] = useState("");
  const [githubUrlError, setGithubUrlError] = useState<string | null>(null);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (repositoryPath.trim()) {
      onAnalyze(repositoryPath.trim());
    }
  }

  async function handleGithubCloneSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!onCloneGitHubRepo) return;
    const validationError = validateGitHubUrlClient(githubUrlInput);
    if (validationError) {
      setGithubUrlError(validationError);
      return;
    }
    setGithubUrlError(null);
    try {
      await onCloneGitHubRepo(githubUrlInput.trim());
      setGithubUrlInput("");
    } catch (err: unknown) {
      setGithubUrlError(
        err instanceof Error ? err.message : "Failed to clone GitHub repository."
      );
    }
  }

  // Calculate live total symbols across files
  const totalSymbols = useMemo(() => {
    if (!analysis) return 0;
    if (analysis.summary?.totalSymbols !== undefined) {
      return analysis.summary.totalSymbols;
    }
    return analysis.files.reduce((acc, f) => acc + (f.symbols?.length || 0), 0);
  }, [analysis]);

  // Total files count
  const totalFiles = useMemo(() => {
    if (!analysis) return 0;
    return analysis.totalFiles || analysis.files.length;
  }, [analysis]);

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
    return Array.from(groups.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);
  }, [analysis]);

  return (
    <aside className={`explorer-root ${collapsed ? "collapsed" : ""}`}>
      {/* 1. EXPLORER HEADER */}
      <div className="explorer-header">
        <div className="explorer-title-row">
          <div className="explorer-title-group">
            <span className="explorer-title">EXPLORER</span>
            <span className="explorer-repo-name font-mono">
              {analysis?.repository || repositoryPath || "Workspace"}
            </span>
          </div>

          <div className="explorer-actions">
            {analysis && (
              <span className="explorer-badge font-mono" title={`${totalFiles} files · ${totalSymbols} symbols`}>
                {totalFiles} files · {totalSymbols} symbols
              </span>
            )}
            <button
              type="button"
              className="explorer-action-btn"
              onClick={() => onAnalyze(repositoryPath)}
              disabled={loading}
              title="Rescan repository"
            >
              <RefreshCw size={13} className={loading ? "spin" : ""} />
            </button>
          </div>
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

        {onCloneGitHubRepo && (
          <form onSubmit={handleGithubCloneSubmit} className="target-input-row" style={{ marginTop: 6 }}>
            <input
              type="url"
              value={githubUrlInput}
              onChange={(e) => {
                setGithubUrlInput(e.target.value);
                if (githubUrlError) setGithubUrlError(null);
              }}
              placeholder="Clone GitHub URL (https://github.com/owner/repo)"
              className="target-input font-mono"
              disabled={loading}
              aria-label="Clone GitHub URL"
            />
            <button
              type="submit"
              className="target-submit-btn"
              disabled={loading || !githubUrlInput.trim()}
              title="Clone and analyze public GitHub repository"
            >
              {loading ? <span className="mini-spinner" /> : "Clone"}
            </button>
          </form>
        )}

        {(githubUrlError || error) && (
          <div className="target-error-banner font-mono">{githubUrlError || error}</div>
        )}
      </div>

      {/* 2. TAB SWITCHER: WORKSPACE vs INSIGHTS */}
      <div className="explorer-tabs">
        <button
          type="button"
          className={`explorer-tab-btn ${activeTab === "workspace" ? "active" : ""}`}
          onClick={() => setActiveTab("workspace")}
        >
          <FolderTree size={13} />
          <span>WORKSPACE</span>
          {analysis && <span className="tab-badge font-mono">{totalFiles}</span>}
        </button>

        <button
          type="button"
          className={`explorer-tab-btn ${activeTab === "insights" ? "active" : ""}`}
          onClick={() => setActiveTab("insights")}
        >
          <Activity size={13} />
          <span>INSIGHTS</span>
          {analysis && (
            <span className="tab-badge font-mono">
              {highCouplingFiles.length + orphanFiles.length}
            </span>
          )}
        </button>
      </div>

      {/* 3. WORKSPACE TAB CONTENT */}
      {activeTab === "workspace" && (
        <>
          {/* Search & Filter Toolbar */}
          <div className="explorer-filter-bar">
            <div className="filter-input-wrap">
              <Search size={13} className="filter-icon" />
              <input
                type="text"
                value={treeSearch}
                onChange={(e) => setTreeSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setTreeSearch("");
                  }
                }}
                placeholder="Filter files or symbols..."
                className="filter-input font-sans"
              />
              {treeSearch && (
                <button
                  type="button"
                  className="filter-clear-btn"
                  onClick={() => setTreeSearch("")}
                  title="Clear filter (Esc)"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            {/* Filter Chips */}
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
                title="Toggle test files"
              >
                Tests
              </button>
            </div>
          </div>

          {/* Tree Scroll Area */}
          <div className="explorer-tree-scroll">
            {analysis ? (
              <FileTree
                files={analysis.files}
                selectedFile={selectedFile}
                onSelectFile={onSelectFile}
                impactedPaths={impactedPaths}
                changedFilePath={changedFilePath}
                searchFilter={treeSearch}
                selectedLanguage={selectedLanguage}
                showTests={showTests}
                onClearSearch={() => setTreeSearch("")}
              />
            ) : loading ? (
              <div className="explorer-loading-state">
                <span className="mini-spinner-large" />
                <p>Scanning repository...</p>
              </div>
            ) : (
              <div className="explorer-loading-state">
                <p>
                  {isServerless
                    ? "Clone a public GitHub URL above to explore its files."
                    : "Select a repository and click Scan."}
                </p>
              </div>
            )}
          </div>
        </>
      )}

      {/* 4. INSIGHTS TAB CONTENT */}
      {activeTab === "insights" && (
        <div className="explorer-insights">
          {/* Module Packages Group */}
          <div className="insights-card">
            <div className="insights-header">
              <span className="section-index font-mono">01</span>
              <Package size={13} className="insights-icon" />
              <span className="insights-title">MODULES &amp; PACKAGES</span>
              <span className="badge-muted font-mono" style={{ marginLeft: "auto" }}>
                {modulePackages.length}
              </span>
            </div>
            <ul className="insights-list">
              {modulePackages.map((mod) => (
                <li key={mod.name} className="insights-row font-mono">
                  <span className="insights-label">{mod.name}</span>
                  <span className="insights-value">{mod.count} files</span>
                </li>
              ))}
            </ul>
          </div>

          {/* High Coupling Hubs */}
          <div className="insights-card">
            <div className="insights-header">
              <span className="section-index font-mono">02</span>
              <Network size={13} className="insights-icon accent-orange" />
              <span className="insights-title">HIGH COUPLING HUBS</span>
              <span className="badge-muted font-mono" style={{ marginLeft: "auto" }}>
                {highCouplingFiles.length}
              </span>
            </div>
            <ul className="insights-list">
              {highCouplingFiles.length === 0 ? (
                <li className="insights-empty">No hub files (degree ≥ 3)</li>
              ) : (
                highCouplingFiles.map(({ file, degree }) => (
                  <li key={file.path}>
                    <button
                      type="button"
                      className={`insights-item-btn font-mono ${selectedFile?.path === file.path ? "active" : ""}`}
                      onClick={() => onSelectFile(file)}
                      title={`Select ${file.path}`}
                    >
                      <span className="insights-file-path">{file.path}</span>
                      <span className="badge-accent font-mono">{degree} deg</span>
                    </button>
                  </li>
                ))
              )}
            </ul>
          </div>

          {/* Orphan Files */}
          <div className="insights-card">
            <div className="insights-header">
              <span className="section-index font-mono">03</span>
              <Unplug size={13} className="insights-icon" />
              <span className="insights-title">ORPHAN FILES</span>
              <span className="badge-muted font-mono" style={{ marginLeft: "auto" }}>
                {orphanFiles.length}
              </span>
            </div>
            <ul className="insights-list">
              {orphanFiles.length === 0 ? (
                <li className="insights-empty">No disconnected orphan files</li>
              ) : (
                orphanFiles.slice(0, 15).map((file) => (
                  <li key={file.path}>
                    <button
                      type="button"
                      className={`insights-item-btn font-mono ${selectedFile?.path === file.path ? "active" : ""}`}
                      onClick={() => onSelectFile(file)}
                      title={`Select ${file.path}`}
                    >
                      <span className="insights-file-path">{file.path}</span>
                      <span className="badge-muted font-mono">0 edges</span>
                    </button>
                  </li>
                ))
              )}
            </ul>
          </div>
        </div>
      )}
    </aside>
  );
};
