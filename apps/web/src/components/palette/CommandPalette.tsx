import React, { useState, useEffect, useRef, useMemo } from "react";
import { Command } from "cmdk";
import {
  Search,
  FileCode,
  Zap,
  GitBranch,
  Layers,
  Compass,
  Layout,
  CornerDownLeft,
  X,
  Code2,
  FolderTree,
  SlidersHorizontal,
  Flame,
  ArrowRight,
  RefreshCw,
  Sun,
  Moon,
  FileImage,
  Download,
} from "lucide-react";
import type { AnalyzedFile, RepositoryAnalysis } from "../../api";

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  analysis: RepositoryAnalysis | null;
  selectedFile: AnalyzedFile | null;
  onSelectFile: (file: AnalyzedFile | null) => void;
  onAnalyzeImpact: () => void;
  onSelectLayout: (layout: "dagre" | "concentric" | "cose") => void;
  onToggleSidebar: () => void;
  onToggleInspector: () => void;
  onFitGraph: () => void;
  onOpenSourceModal: () => void;
  onOpenAbout: () => void;
  onRescan?: () => void;
  theme?: "light" | "dark";
  onToggleTheme?: () => void;
  onExportPng?: () => void;
  onExportSvg?: () => void;
  initialMode?: "all" | "files";
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  isOpen,
  onClose,
  analysis,
  selectedFile,
  onSelectFile,
  onAnalyzeImpact,
  onSelectLayout,
  onToggleSidebar,
  onToggleInspector,
  onFitGraph,
  onOpenSourceModal,
  onOpenAbout,
  onRescan,
  theme = "light",
  onToggleTheme,
  onExportPng,
  onExportSvg,
  initialMode = "all",
}) => {
  const [search, setSearch] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setSearch("");
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [isOpen]);

  // Collect all files and cap rendered matches to top 50
  const filesList = useMemo(() => {
    return analysis?.files ?? [];
  }, [analysis]);

  const visibleFiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matched = q
      ? filesList.filter((f) => f.path.toLowerCase().includes(q))
      : filesList;
    return matched.slice(0, 50);
  }, [filesList, search]);

  // Collect top symbols (up to 50 for snappy search)
  const symbolsList = useMemo(() => {
    if (!analysis) return [];
    const list: Array<{ name: string; kind: string; file: AnalyzedFile; line: number }> = [];
    for (const file of analysis.files) {
      for (const sym of file.symbols) {
        list.push({
          name: sym.name,
          kind: sym.kind,
          file,
          line: sym.startLine,
        });
      }
    }
    return list;
  }, [analysis]);

  if (!isOpen) return null;

  return (
    <div className="palette-backdrop" onClick={onClose}>
      <div
        className="palette-container"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Raycast Command Palette"
      >
        <Command label="Command Palette" shouldFilter={true}>
          <div className="palette-input-wrapper">
            <Search className="palette-search-icon" size={17} />
            <Command.Input
              ref={inputRef}
              value={search}
              onValueChange={setSearch}
              placeholder={
                initialMode === "files"
                  ? "Jump to file..."
                  : "Search commands, files, or symbols... (Esc to close)"
              }
              className="palette-input font-sans"
            />
            {search && (
              <button
                type="button"
                className="palette-clear-btn"
                onClick={() => setSearch("")}
                title="Clear query"
              >
                <X size={14} />
              </button>
            )}
            <kbd className="palette-kbd-shortcut font-mono">ESC</kbd>
          </div>

          <Command.List className="palette-list">
            <Command.Empty className="palette-empty font-sans">
              No matching commands, files, or symbols found for &ldquo;{search}&rdquo;.
            </Command.Empty>

            {/* 1. NAVIGATION & WORKSPACE */}
            {initialMode !== "files" && (
              <>
                <Command.Group heading="NAVIGATION & WORKSPACE" className="palette-group">
                {onToggleTheme && (
                  <Command.Item
                    value={`toggle theme dark light mode appearance ${theme}`}
                    className="palette-item"
                    onSelect={() => {
                      onClose();
                      onToggleTheme();
                    }}
                  >
                    <div className="palette-item-icon">
                      {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
                    </div>
                    <div className="palette-item-content">
                      <span className="palette-item-title">
                        Switch to {theme === "dark" ? "Light" : "Dark"} Mode
                      </span>
                      <span className="palette-item-sub">
                        Toggle workspace and graph canvas color theme
                      </span>
                    </div>
                    <div className="palette-item-meta">
                      <span className="palette-action-tag font-mono">Theme</span>
                    </div>
                  </Command.Item>
                )}

                {onExportPng && analysis && (
                  <Command.Item
                    value="export graph png image high dpi"
                    className="palette-item"
                    onSelect={() => {
                      onClose();
                      onExportPng();
                    }}
                  >
                    <div className="palette-item-icon">
                      <FileImage size={15} />
                    </div>
                    <div className="palette-item-content">
                      <span className="palette-item-title">Export Dependency Graph as PNG</span>
                      <span className="palette-item-sub">Download high-DPI raster image of current graph</span>
                    </div>
                    <div className="palette-item-meta">
                      <span className="palette-action-tag font-mono">Export</span>
                    </div>
                  </Command.Item>
                )}

                {onExportSvg && analysis && (
                  <Command.Item
                    value="export graph svg vector diagram"
                    className="palette-item"
                    onSelect={() => {
                      onClose();
                      onExportSvg();
                    }}
                  >
                    <div className="palette-item-icon">
                      <Download size={15} />
                    </div>
                    <div className="palette-item-content">
                      <span className="palette-item-title">Export Dependency Graph as SVG</span>
                      <span className="palette-item-sub">Download scalable vector diagram of current graph</span>
                    </div>
                    <div className="palette-item-meta">
                      <span className="palette-action-tag font-mono">Export</span>
                    </div>
                  </Command.Item>
                )}

                <Command.Item
                value="toggle repository explorer file tree sidebar alt+1"
                className="palette-item"
                onSelect={() => {
                  onClose();
                  onToggleSidebar();
                }}
              >
                <div className="palette-item-icon">
                  <FolderTree size={15} />
                </div>
                <div className="palette-item-content">
                  <span className="palette-item-title">Toggle Repository Explorer</span>
                  <span className="palette-item-sub">Expand or collapse left workspace file tree</span>
                </div>
                <div className="palette-item-meta">
                  <kbd className="palette-shortcut-badge font-mono">Alt+1</kbd>
                </div>
              </Command.Item>

              <Command.Item
                value="toggle inspector code intelligence panel alt+2"
                className="palette-item"
                onSelect={() => {
                  onClose();
                  onToggleInspector();
                }}
              >
                <div className="palette-item-icon">
                  <SlidersHorizontal size={15} />
                </div>
                <div className="palette-item-content">
                  <span className="palette-item-title">Toggle Inspector Rail</span>
                  <span className="palette-item-sub">Expand or collapse right details inspector</span>
                </div>
                <div className="palette-item-meta">
                  <kbd className="palette-shortcut-badge font-mono">Alt+2</kbd>
                </div>
              </Command.Item>

              {onRescan && (
                <Command.Item
                  value="rescan refresh reload repository code analyze"
                  className="palette-item"
                  onSelect={() => {
                    onClose();
                    onRescan();
                  }}
                >
                  <div className="palette-item-icon accent-blue">
                    <RefreshCw size={15} />
                  </div>
                  <div className="palette-item-content">
                    <span className="palette-item-title">Rescan Current Repository</span>
                    <span className="palette-item-sub">Re-parse ASTs and recalculate graph dependencies</span>
                  </div>
                  <div className="palette-item-meta">
                    <span className="palette-action-tag font-mono">Rescan</span>
                  </div>
                </Command.Item>
              )}

              <Command.Item
                value="architecture guide system documentation about help"
                className="palette-item"
                onSelect={() => {
                  onClose();
                  onOpenAbout();
                }}
              >
                <div className="palette-item-icon">
                  <SlidersHorizontal size={15} />
                </div>
                <div className="palette-item-content">
                  <span className="palette-item-title">Open Architectural Guide</span>
                  <span className="palette-item-sub">View system documentation and keyboard shortcuts</span>
                </div>
                <div className="palette-item-meta">
                  <span className="palette-action-tag font-mono">Docs</span>
                </div>
              </Command.Item>
            </Command.Group>

            {/* 2. GRAPH & ATLAS CONTROLS */}
            <Command.Group heading="GRAPH & ATLAS" className="palette-group">
              <Command.Item
                value="fit graph center zoom view screen"
                className="palette-item"
                onSelect={() => {
                  onClose();
                  onFitGraph();
                }}
              >
                <div className="palette-item-icon accent-blue">
                  <Compass size={15} />
                </div>
                <div className="palette-item-content">
                  <span className="palette-item-title">Fit Graph to Screen</span>
                  <span className="palette-item-sub">Center and frame all dependency clusters in viewport</span>
                </div>
                <div className="palette-item-meta">
                  <CornerDownLeft size={13} className="palette-enter-icon" />
                </div>
              </Command.Item>

              <Command.Item
                value="switch layout hierarchical dagre top-to-bottom"
                className="palette-item"
                onSelect={() => {
                  onClose();
                  onSelectLayout("dagre");
                }}
              >
                <div className="palette-item-icon">
                  <Layout size={15} />
                </div>
                <div className="palette-item-content">
                  <span className="palette-item-title">Rearrange (Hierarchical Dagre)</span>
                  <span className="palette-item-sub">Top-to-bottom architectural import flow</span>
                </div>
                <div className="palette-item-meta">
                  <span className="palette-action-tag font-mono">Layout</span>
                </div>
              </Command.Item>

              <Command.Item
                value="switch layout radial hubs concentric degree centrality"
                className="palette-item"
                onSelect={() => {
                  onClose();
                  onSelectLayout("concentric");
                }}
              >
                <div className="palette-item-icon">
                  <Layers size={15} />
                </div>
                <div className="palette-item-content">
                  <span className="palette-item-title">Rearrange (Concentric Degree)</span>
                  <span className="palette-item-sub">Rings ordered by architectural coupling centrality</span>
                </div>
                <div className="palette-item-meta">
                  <span className="palette-action-tag font-mono">Layout</span>
                </div>
              </Command.Item>

              <Command.Item
                value="switch layout force-directed cose physics organic cluster"
                className="palette-item"
                onSelect={() => {
                  onClose();
                  onSelectLayout("cose");
                }}
              >
                <div className="palette-item-icon">
                  <GitBranch size={15} />
                </div>
                <div className="palette-item-content">
                  <span className="palette-item-title">Rearrange (Force-Directed COSE)</span>
                  <span className="palette-item-sub">Physics-based organic dependency clustering</span>
                </div>
                <div className="palette-item-meta">
                  <span className="palette-action-tag font-mono">Layout</span>
                </div>
              </Command.Item>
            </Command.Group>

            {/* 3. CONTEXTUAL FILE ACTIONS */}
            {selectedFile && (
              <Command.Group heading="SELECTED FILE ACTIONS" className="palette-group">
                <Command.Item
                  value={`trace change impact blast radius ${selectedFile.path}`}
                  className="palette-item"
                  onSelect={() => {
                    onClose();
                    onAnalyzeImpact();
                  }}
                >
                  <div className="palette-item-icon accent-orange">
                    <Flame size={15} />
                  </div>
                  <div className="palette-item-content">
                    <span className="palette-item-title">
                      Analyze Change Impact for &ldquo;{selectedFile.path.split("/").pop()}&rdquo;
                    </span>
                    <span className="palette-item-sub font-mono">{selectedFile.path}</span>
                  </div>
                  <div className="palette-item-meta">
                    <span className="palette-action-tag accent-orange-tag font-mono">Impact Analysis</span>
                    <CornerDownLeft size={13} className="palette-enter-icon" />
                  </div>
                </Command.Item>

                <Command.Item
                  value={`preview source code viewer ${selectedFile.path}`}
                  className="palette-item"
                  onSelect={() => {
                    onClose();
                    onOpenSourceModal();
                  }}
                >
                  <div className="palette-item-icon accent-blue">
                    <Code2 size={15} />
                  </div>
                  <div className="palette-item-content">
                    <span className="palette-item-title">Preview Source Code</span>
                    <span className="palette-item-sub font-mono">{selectedFile.path}</span>
                  </div>
                  <div className="palette-item-meta">
                    <span className="palette-action-tag font-mono">Source Viewer</span>
                    <CornerDownLeft size={13} className="palette-enter-icon" />
                  </div>
                </Command.Item>
              </Command.Group>
            )}
              </>
            )}

            {/* 4. WORKSPACE FILES */}
            <Command.Group
              heading={`WORKSPACE FILES (${visibleFiles.length}${filesList.length > 50 ? ` of ${filesList.length}` : ""})`}
              className="palette-group"
            >
              {visibleFiles.map((file) => {
                const base = file.path.split("/").pop() ?? file.path;
                const isSelected = selectedFile?.path === file.path;
                return (
                  <Command.Item
                    key={file.path}
                    value={`${base} ${file.path}`}
                    className={`palette-item ${isSelected ? "selected" : ""}`}
                    onSelect={() => {
                      onClose();
                      onSelectFile(file);
                    }}
                  >
                    <div className="palette-item-icon file-icon">
                      <FileCode size={15} />
                    </div>
                    <div className="palette-item-content">
                      <div className="palette-file-header">
                        <span className="palette-item-title font-medium">{base}</span>
                        {file.symbols.length > 0 && (
                          <span className="palette-item-badge font-mono">
                            {file.symbols.length} symbols
                          </span>
                        )}
                      </div>
                      <span className="palette-item-sub font-mono">{file.path}</span>
                    </div>
                    <div className="palette-item-meta">
                      <span className="palette-jump-label font-mono">Jump</span>
                      <ArrowRight size={13} className="palette-arrow-icon" />
                    </div>
                  </Command.Item>
                );
              })}
            </Command.Group>

            {/* 5. AST SYMBOLS */}
            {initialMode !== "files" && symbolsList.length > 0 && (
              <Command.Group heading={`AST SYMBOLS (${symbolsList.length})`} className="palette-group">
                {symbolsList.slice(0, 50).map((sym, idx) => (
                  <Command.Item
                    key={`${sym.file.path}-${sym.name}-${idx}`}
                    value={`${sym.name} ${sym.kind} ${sym.file.path}`}
                    className="palette-item"
                    onSelect={() => {
                      onClose();
                      onSelectFile(sym.file);
                    }}
                  >
                    <div className="palette-item-icon symbol-icon">
                      <Zap size={14} />
                    </div>
                    <div className="palette-item-content">
                      <div className="palette-file-header">
                        <span className="palette-item-title font-mono font-medium">{sym.name}</span>
                        <span className={`palette-kind-tag kind-${sym.kind} font-mono`}>{sym.kind}</span>
                      </div>
                      <span className="palette-item-sub font-mono">
                        {sym.file.path}:{sym.line}
                      </span>
                    </div>
                    <div className="palette-item-meta">
                      <ArrowRight size={13} className="palette-arrow-icon" />
                    </div>
                  </Command.Item>
                ))}
              </Command.Group>
            )}
          </Command.List>

          <div className="palette-footer">
            <div className="palette-footer-actions">
              <span className="palette-footer-item">
                <kbd className="palette-kbd font-mono">↑</kbd> <kbd className="palette-kbd font-mono">↓</kbd> navigate
              </span>
              <span className="palette-footer-item">
                <kbd className="palette-kbd font-mono">↵</kbd> select
              </span>
              <span className="palette-footer-item">
                <kbd className="palette-kbd font-mono">esc</kbd> close
              </span>
            </div>
            <div className="palette-footer-brand font-mono">
              RepoGraph 2.0 · Raycast UI
            </div>
          </div>
        </Command>
      </div>
    </div>
  );
};
