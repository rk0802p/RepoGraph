import { useState, useEffect, useRef, useMemo } from "react";
import {
  analyzeChangeImpact,
  analyzeRepository,
  checkApiHealth,
  cloneAndAnalyzeRepository,
  fetchDiagnostics,
  fetchSavedImpactReports,
  listRepositories,
  saveImpactReport,
  type AnalyzedFile,
  type ApiHealth,
  type ChangeImpactReport,
  type GraphDiagnosticsResponse,
  type ImpactedFile,
  type RepositoryAnalysis,
  type RepositoryItem,
  type SavedImpactReport,
} from "./api";
import { TopBar } from "./components/layout/TopBar";
import { AboutModal } from "./components/layout/AboutModal";
import { RepositoryExplorer } from "./components/explorer/RepositoryExplorer";
import {
  DependencyAtlas,
  shouldAutoAnalyzeInitialRepo,
} from "./components/graph/DependencyAtlas";
import { InspectorPanel } from "./components/inspector/InspectorPanel";
import { AnalysisDrawer } from "./components/drawer/AnalysisDrawer";
import { CommandPalette } from "./components/palette/CommandPalette";
import {
  extractGitHubRepoSlug,
  parseUrlState,
  serializeUrlState,
} from "./utils/urlState";
import "./App.css";

export function App() {
  const [health, setHealth] = useState<ApiHealth | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [availableRepos, setAvailableRepos] = useState<RepositoryItem[]>([]);
  const [repositoryPath, setRepositoryPath] = useState("RepoGraph");
  const [activeRepoId, setActiveRepoId] = useState("RepoGraph");
  const [analysis, setAnalysis] = useState<RepositoryAnalysis | null>(null);
  const [selectedFile, setSelectedFile] = useState<AnalyzedFile | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Impact analysis state
  const [impactReport, setImpactReport] = useState<ChangeImpactReport | null>(null);
  const [impactLoading, setImpactLoading] = useState(false);
  const [impactError, setImpactError] = useState<string | null>(null);
  const impactRequestId = useRef(0);
  const [savedReports, setSavedReports] = useState<SavedImpactReport[]>([]);
  const [savingImpactReport, setSavingImpactReport] = useState(false);
  const [diagnostics, setDiagnostics] = useState<GraphDiagnosticsResponse | null>(null);
  const analysisRequestId = useRef(0);
  const analysisAbortRef = useRef<AbortController | null>(null);
  const [activeRemoteUrl, setActiveRemoteUrl] = useState<string | null>(null);
  const [urlHydrationDone, setUrlHydrationDone] = useState(false);
  const pendingUrlSelectionRef = useRef<{ file?: string; impact?: string } | null>(null);

  // Theme state (persisted in localStorage with prefers-color-scheme fallback)
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    if (typeof window === "undefined") return "light";
    const stored = window.localStorage.getItem("repograph-theme");
    if (stored === "light" || stored === "dark") return stored;
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  });

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    window.localStorage.setItem("repograph-theme", theme);
  }, [theme]);

  // Modal state
  const [isAboutOpen, setIsAboutOpen] = useState(false);
  const [isSourceModalOpen, setIsSourceModalOpen] = useState(false);

  // Raycast Command Palette state
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);
  const [paletteMode, setPaletteMode] = useState<"all" | "files">("all");

  // Graph layout, fit & export triggers
  const [activeLayout, setActiveLayout] = useState<"dagre" | "concentric" | "cose">("dagre");
  const [fitTrigger, setFitTrigger] = useState(0);
  const [exportPngTrigger, setExportPngTrigger] = useState(0);
  const [exportSvgTrigger, setExportSvgTrigger] = useState(0);

  // Panel visibility state
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [isInspectorOpen, setIsInspectorOpen] = useState(true);

  // Global keyboard shortcut listeners (⌘K, ⌘P, Alt+1, Alt+2)
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      // ⌘K / Ctrl+K -> Command Palette (All commands)
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteMode("all");
        setIsPaletteOpen((prev) => !prev);
        return;
      }

      // ⌘P / Ctrl+P -> Command Palette (Quick file switcher)
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "p") {
        e.preventDefault();
        setPaletteMode("files");
        setIsPaletteOpen(true);
        return;
      }

      // Alt+1 -> Toggle Repository Explorer sidebar
      if (e.altKey && e.key === "1") {
        e.preventDefault();
        setIsSidebarOpen((v) => !v);
        return;
      }

      // Alt+2 -> Toggle Inspector sidebar
      if (e.altKey && e.key === "2") {
        e.preventDefault();
        setIsInspectorOpen((v) => !v);
        return;
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  function clearImpactState() {
    impactRequestId.current += 1;
    setImpactReport(null);
    setImpactLoading(false);
    setImpactError(null);
  }

  // Check health, list repositories, and hydrate URL query state on initial mount
  useEffect(() => {
    let cancelled = false;
    const initialUrl =
      typeof window !== "undefined" ? parseUrlState(window.location.search) : {};

    if (initialUrl.repo || initialUrl.file || initialUrl.impact) {
      pendingUrlSelectionRef.current = {
        file: initialUrl.file,
        impact: initialUrl.impact,
      };
    }

    if (initialUrl.repo) {
      setRepositoryPath(initialUrl.repo);
      setActiveRepoId(initialUrl.repo);
      void handleCloneGitHubRepo(initialUrl.repo).catch(() => {
        if (!cancelled) {
          pendingUrlSelectionRef.current = null;
          setUrlHydrationDone(true);
        }
      });
    }

    checkApiHealth()
      .then((res) => {
        if (!cancelled) {
          setHealth(res);
          setApiError(null);
          if (!initialUrl.repo) {
            if (shouldAutoAnalyzeInitialRepo(res.serverless)) {
              void performAnalysis("RepoGraph");
            } else {
              setRepositoryPath("");
              setActiveRepoId("");
              pendingUrlSelectionRef.current = null;
              setUrlHydrationDone(true);
            }
          }
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setApiError(err instanceof Error ? err.message : "Unable to reach API");
          if (!initialUrl.repo) {
            pendingUrlSelectionRef.current = null;
            setUrlHydrationDone(true);
          }
        }
      });

    listRepositories()
      .then((res) => {
        if (!cancelled) {
          setAvailableRepos(res.repositories);
        }
      })
      .catch(() => {
        // Fallback default repos if endpoint fails
        if (!cancelled) {
          setAvailableRepos([{ id: "repo-repograph", name: "RepoGraph" }]);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Analyze repository by path with AbortController + request-ID cancellation
  async function performAnalysis(targetPath: string) {
    if (!targetPath.trim()) return;

    analysisAbortRef.current?.abort();
    const controller = new AbortController();
    analysisAbortRef.current = controller;
    const requestId = ++analysisRequestId.current;

    clearImpactState();
    setActiveRemoteUrl(null);
    setLoading(true);
    setError(null);
    setSelectedFile(null);

    try {
      const result = await analyzeRepository(targetPath.trim(), controller.signal);
      if (analysisRequestId.current === requestId) {
        setAnalysis(result);
      }
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      if (analysisRequestId.current === requestId) {
        setError(err instanceof Error ? err.message : "Repository analysis failed.");
        setAnalysis(null);
      }
    } finally {
      if (analysisRequestId.current === requestId) {
        setLoading(false);
      }
    }
  }

  // Initial repository analysis is triggered once health check confirms non-serverless mode

  // Handle repository selection
  function handleSelectRepo(repoName: string) {
    setRepositoryPath(repoName);
    setActiveRepoId(repoName);
    performAnalysis(repoName);
  }

  // Clone and analyze a remote GitHub repository URL
  async function handleCloneGitHubRepo(url: string) {
    clearImpactState();
    setActiveRemoteUrl(null);
    setLoading(true);
    setError(null);
    setSelectedFile(null);

    try {
      const result = await cloneAndAnalyzeRepository(url);
      setAnalysis(result);
      setActiveRemoteUrl(result.remoteUrl ?? url);
      setRepositoryPath(result.repository);
      setActiveRepoId(result.repositoryId || result.repository);
      listRepositories()
        .then((res) => {
          if (res.repositories.length > 0) {
            setAvailableRepos(res.repositories);
          }
        })
        .catch(() => {});
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to clone GitHub repository.";
      setError(msg);
      setAnalysis(null);
      throw err;
    } finally {
      setLoading(false);
    }
  }

  // Handle file selection
  function handleSelectFile(file: AnalyzedFile | null) {
    if (selectedFile?.path !== file?.path) {
      if (
        impactReport &&
        file &&
        (impactReport.changedFile === file.path ||
          impactReport.impactedFiles.some((f) => f.path === file.path))
      ) {
        // Keep impact report active so user can navigate within the blast radius!
      } else {
        clearImpactState();
      }
    }
    setSelectedFile(file);
  }

  // Run change impact analysis on current file
  async function handleAnalyzeImpact() {
    if (!analysis || !selectedFile) {
      setImpactError("Select a file to analyze its change impact.");
      return;
    }

    const requestId = ++impactRequestId.current;
    setImpactLoading(true);
    setImpactError(null);
    setImpactReport(null);

    try {
      const report = await analyzeChangeImpact(analysis.repository, selectedFile.path);
      if (impactRequestId.current === requestId) {
        setImpactReport(report);
      }
    } catch (err: unknown) {
      if (impactRequestId.current === requestId) {
        setImpactError(
          err instanceof Error ? err.message : "Change-impact analysis failed."
        );
      }
    } finally {
      if (impactRequestId.current === requestId) {
        setImpactLoading(false);
      }
    }
  }

  // Inspect an impacted file
  function handleInspectImpactedFile(impactedItem: ImpactedFile) {
    const fileObj = analysis?.files.find((f) => f.path === impactedItem.path);
    if (fileObj) {
      setSelectedFile(fileObj);
    }
  }

  // Hydrate ?file= and ?impact= once initial analysis finishes loading
  useEffect(() => {
    if (!analysis || loading) return;
    const pending = pendingUrlSelectionRef.current;
    if (!pending) {
      if (!urlHydrationDone) {
        setUrlHydrationDone(true);
      }
      return;
    }

    pendingUrlSelectionRef.current = null;
    const validNodes = new Set(analysis.graph.nodes.map((n) => n.path));

    if (pending.file && validNodes.has(pending.file)) {
      const targetFile = analysis.files.find((f) => f.path === pending.file) ?? null;
      if (targetFile) {
        setSelectedFile(targetFile);
      }
    }

    if (pending.impact && validNodes.has(pending.impact)) {
      const impactTarget = pending.impact;
      const requestId = ++impactRequestId.current;
      setImpactLoading(true);
      setImpactError(null);
      analyzeChangeImpact(analysis.repository, impactTarget)
        .then((report) => {
          if (impactRequestId.current === requestId) {
            setImpactReport(report);
          }
        })
        .catch((err: unknown) => {
          if (impactRequestId.current === requestId) {
            setImpactError(
              err instanceof Error ? err.message : "Change-impact analysis failed."
            );
          }
        })
        .finally(() => {
          if (impactRequestId.current === requestId) {
            setImpactLoading(false);
            setUrlHydrationDone(true);
          }
        });
    } else {
      setUrlHydrationDone(true);
    }
  }, [analysis, loading, urlHydrationDone]);

  // Sync active repo/file/impact state back to URL without polluting browser history
  useEffect(() => {
    if (typeof window === "undefined" || !urlHydrationDone || loading) return;
    const remoteRepo = analysis?.remoteUrl ?? activeRemoteUrl;
    const nextSearch = serializeUrlState({
      repoUrl: remoteRepo,
      file: selectedFile?.path ?? null,
      impact: impactReport?.changedFile ?? null,
      existingSearch: window.location.search,
    });
    if (nextSearch !== window.location.search) {
      const nextUrl = `${window.location.pathname}${nextSearch}${window.location.hash}`;
      window.history.replaceState(null, "", nextUrl);
    }
  }, [
    urlHydrationDone,
    loading,
    analysis?.remoteUrl,
    activeRemoteUrl,
    selectedFile?.path,
    impactReport?.changedFile,
  ]);

  const shareableUrl = useMemo(() => {
    if (typeof window === "undefined") return null;
    const remoteRepo = analysis?.remoteUrl ?? activeRemoteUrl;
    if (!extractGitHubRepoSlug(remoteRepo)) return null;
    const search = serializeUrlState({
      repoUrl: remoteRepo,
      file: selectedFile?.path ?? null,
      impact: impactReport?.changedFile ?? null,
    });
    return `${window.location.origin}${window.location.pathname}${search}`;
  }, [analysis?.remoteUrl, activeRemoteUrl, selectedFile?.path, impactReport?.changedFile]);

  // Analysis Limitations Banner state (reset when a new analysis loads)
  const [limitationsDismissed, setLimitationsDismissed] = useState(false);
  useEffect(() => {
    setLimitationsDismissed(false);
  }, [analysis?.scanId]);

  // Set of all impacted paths for fast lookups
  const impactedPathsSet = useMemo(() => {
    if (!impactReport) return new Set<string>();
    return new Set(impactReport.impactedFiles.map((f) => f.path));
  }, [impactReport]);

  // Load saved impact reports when active repository changes
  useEffect(() => {
    const repoKey = analysis?.repositoryId || analysis?.repository;
    if (!repoKey) {
      setSavedReports([]);
      setDiagnostics(null);
      return;
    }
    let cancelled = false;
    fetchSavedImpactReports(repoKey)
      .then((res) => {
        if (!cancelled) {
          setSavedReports(res.reports ?? []);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSavedReports([]);
        }
      });
    fetchDiagnostics(repoKey)
      .then((res) => {
        if (!cancelled) {
          setDiagnostics(res);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDiagnostics(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [analysis?.repository, analysis?.repositoryId, analysis?.scanId]);

  async function handleSaveImpactReport() {
    if (!analysis || !impactReport) return;
    const repoKey = analysis.repositoryId || analysis.repository;
    setSavingImpactReport(true);
    try {
      const saved = await saveImpactReport(repoKey, impactReport);
      setSavedReports((prev) => [saved, ...prev.filter((r) => r.id !== saved.id)]);
    } catch (err: unknown) {
      setImpactError(
        err instanceof Error ? err.message : "Failed to save impact report."
      );
    } finally {
      setSavingImpactReport(false);
    }
  }

  function handleLoadSavedReport(report: ChangeImpactReport) {
    setImpactReport(report);
    const rootFile = analysis?.files.find((f) => f.path === report.changedFile);
    if (rootFile) {
      setSelectedFile(rootFile);
    }
  }

  // Aggregate stats for TopBar
  const repositoryStats = useMemo(() => {
    if (!analysis) return null;
    return {
      files: analysis.totalFiles,
      edges: analysis.graph.edges.length,
      symbols: analysis.files.reduce((acc, f) => acc + f.symbols.length, 0),
    };
  }, [analysis]);

  const activeBranchName = useMemo(() => {
    const match = availableRepos.find(
      (r) =>
        r.name === (analysis?.repository ?? repositoryPath) ||
        r.id === (analysis?.repositoryId ?? activeRepoId)
    );
    return match?.defaultBranch || "main";
  }, [availableRepos, analysis, repositoryPath, activeRepoId]);

  return (
    <main className="atlas-app-shell">
      {/* Precision Top Navigation Bar (Linear / Vercel Aesthetic) */}
      <TopBar
        currentRepo={repositoryPath}
        branchName={activeBranchName}
        onSelectRepo={handleSelectRepo}
        availableRepos={availableRepos}
        health={health}
        apiError={apiError}
        stats={repositoryStats}
        onOpenAbout={() => setIsAboutOpen(true)}
        onOpenPalette={(mode) => {
          setPaletteMode(mode || "all");
          setIsPaletteOpen(true);
        }}
        isSidebarOpen={isSidebarOpen}
        onToggleSidebar={() => setIsSidebarOpen((v) => !v)}
        isInspectorOpen={isInspectorOpen}
        onToggleInspector={() => setIsInspectorOpen((v) => !v)}
        onRescan={() => performAnalysis(activeRepoId)}
        onCloneGitHubRepo={handleCloneGitHubRepo}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
        loading={loading}
        shareUrl={shareableUrl}
      />

      {health?.serverless && (
        <div
          role="status"
          style={{
            padding: "6px 14px",
            fontSize: "12px",
            background: "rgba(245, 158, 11, 0.12)",
            borderBottom: "1px solid rgba(245, 158, 11, 0.35)",
            color: "inherit",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <span>
            Serverless Demo Mode: ephemeral cache, 2,000-file analysis cap, and public GitHub repositories only.
          </span>
        </div>
      )}

      {analysis?.limitations && analysis.limitations.length > 0 && !limitationsDismissed && (
        <div
          role="status"
          className="analysis-limitations-banner"
          style={{
            padding: "6px 14px",
            fontSize: "12px",
            background: "rgba(245, 158, 11, 0.12)",
            borderBottom: "1px solid rgba(245, 158, 11, 0.35)",
            color: "inherit",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "12px",
          }}
        >
          <span>{analysis.limitations.join(" • ")}</span>
          <button
            type="button"
            className="action-pill-btn"
            onClick={() => setLimitationsDismissed(true)}
            aria-label="Dismiss analysis limitations notice"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* 3-Panel Main Workspace */}
      <div className="atlas-main-workspace">
        {/* Left Rail: Repository Explorer */}
        <RepositoryExplorer
          repositoryPath={repositoryPath}
          onRepositoryPathChange={setRepositoryPath}
          onAnalyze={performAnalysis}
          onCloneGitHubRepo={handleCloneGitHubRepo}
          loading={loading}
          error={error}
          analysis={analysis}
          selectedFile={selectedFile}
          onSelectFile={handleSelectFile}
          impactedPaths={impactedPathsSet}
          changedFilePath={impactReport?.changedFile ?? null}
          collapsed={!isSidebarOpen}
          isServerless={Boolean(health?.serverless)}
        />

        {/* Center Panel: Dependency Atlas Canvas */}
        <DependencyAtlas
          graphData={analysis ? analysis.graph : null}
          files={analysis ? analysis.files : []}
          repositoryName={analysis?.repository ?? repositoryPath}
          selectedFile={selectedFile}
          onSelectFile={handleSelectFile}
          impactReport={impactReport}
          onClearImpact={clearImpactState}
          loading={loading}
          isServerless={Boolean(health?.serverless)}
          onCloneGitHubRepo={handleCloneGitHubRepo}
          activeLayout={activeLayout}
          onLayoutChange={setActiveLayout}
          fitTrigger={fitTrigger}
          theme={theme}
          exportPngTrigger={exportPngTrigger}
          exportSvgTrigger={exportSvgTrigger}
        />

        {/* Right Panel: File and Symbol Inspector */}
        <InspectorPanel
          analysis={analysis}
          selectedFile={selectedFile}
          onSelectFile={handleSelectFile}
          impactReport={impactReport}
          impactLoading={impactLoading}
          impactError={impactError}
          onAnalyzeImpact={handleAnalyzeImpact}
          onInspectImpactedFile={handleInspectImpactedFile}
          collapsed={!isInspectorOpen}
          isSourceModalOpen={isSourceModalOpen}
          onToggleSourceModal={setIsSourceModalOpen}
          savedReports={savedReports}
          onSaveImpactReport={handleSaveImpactReport}
          savingImpactReport={savingImpactReport}
          onLoadSavedReport={handleLoadSavedReport}
        />
      </div>

      {/* Bottom Analysis Drawer */}
      <AnalysisDrawer
        analysis={analysis}
        impactReport={impactReport}
        selectedFile={selectedFile}
        onSelectFile={handleSelectFile}
        savedReports={savedReports}
        onSaveImpactReport={handleSaveImpactReport}
        savingImpactReport={savingImpactReport}
        onLoadSavedReport={handleLoadSavedReport}
        diagnostics={diagnostics}
      />

      {/* Raycast-style Command Palette Overlay */}
      <CommandPalette
        isOpen={isPaletteOpen}
        onClose={() => setIsPaletteOpen(false)}
        analysis={analysis}
        selectedFile={selectedFile}
        onSelectFile={(f) => {
          handleSelectFile(f);
          setIsPaletteOpen(false);
        }}
        onAnalyzeImpact={() => {
          setIsPaletteOpen(false);
          handleAnalyzeImpact();
        }}
        onSelectLayout={(layout) => {
          setActiveLayout(layout);
          setIsPaletteOpen(false);
        }}
        onToggleSidebar={() => setIsSidebarOpen((v) => !v)}
        onToggleInspector={() => setIsInspectorOpen((v) => !v)}
        onFitGraph={() => {
          setFitTrigger((n) => n + 1);
          setIsPaletteOpen(false);
        }}
        onOpenSourceModal={() => {
          if (selectedFile) {
            setIsSourceModalOpen(true);
          }
          setIsPaletteOpen(false);
        }}
        onOpenAbout={() => {
          setIsAboutOpen(true);
          setIsPaletteOpen(false);
        }}
        onRescan={() => {
          setIsPaletteOpen(false);
          performAnalysis(activeRepoId);
        }}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
        onExportPng={() => setExportPngTrigger((n) => n + 1)}
        onExportSvg={() => setExportSvgTrigger((n) => n + 1)}
        initialMode={paletteMode}
      />

      {/* About & Architectural Guide Modal */}
      {isAboutOpen && <AboutModal onClose={() => setIsAboutOpen(false)} />}
    </main>
  );
}

export default App;
