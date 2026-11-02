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

  // Collect all files
  const filesList = useMemo(() => {
    return analysis?.files ?? [];
  }, [analysis]);

  // Collect top symbols (up to 30 for snappy search)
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
            <Search className="palette-search-icon" size={18} />
            <Command.Input
              ref={inputRef}
              value={search}
              onValueChange={setSearch}
              placeholder={
                initialMode === "files"
                  ? "Go to file..."
                  : "Search files, symbols, commands... (Esc to close)"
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
            <kbd className="palette-kbd-shortcut">ESC</kbd>
          </div>

          <Command.List className="palette-list">
            <Command.Empty className="palette-empty">
              No matching files, symbols, or commands found for &ldquo;{search}&rdquo;.
            </Command.Empty>

            {/* QUICK ACTIONS */}
            <Command.Group heading="QUICK ACTIONS" className="palette-group">
              {selectedFile && (
                <Command.Item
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
                      Trace change impact for &ldquo;{selectedFile.path.split("/").pop()}&rdquo;
                    </span>
                    <span className="palette-item-sub font-mono">{selectedFile.path}</span>
                  </div>
                  <div className="palette-item-meta">
                    <span className="palette-action-tag">Impact Analysis</span>
                    <CornerDownLeft size={13} className="palette-enter-icon" />
                  </div>
                </Command.Item>
              )}

              {selectedFile && (
                <Command.Item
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
                    <span className="palette-item-title">Preview source code</span>
                    <span className="palette-item-sub font-mono">{selectedFile.path}</span>
                  </div>
                  <div className="palette-item-meta">
                    <span className="palette-action-tag">Viewer</span>
                    <CornerDownLeft size={13} className="palette-enter-icon" />
                  </div>
                </Command.Item>
              )}

              <Command.Item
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
                  <span className="palette-item-title">Fit graph view to screen</span>
                  <span className="palette-item-sub">Center and frame all dependency clusters</span>
                </div>
                <div className="palette-item-meta">
                  <CornerDownLeft size={13} className="palette-enter-icon" />
                </div>
              </Command.Item>

              <Command.Item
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
                  <span className="palette-item-title">RepoGraph architecture & guide</span>
                  <span className="palette-item-sub">View system documentation and keyboard shortcuts</span>
                </div>
                <div className="palette-item-meta">
                  <CornerDownLeft size={13} className="palette-enter-icon" />
                </div>
              </Command.Item>
            </Command.Group>

            {/* GRAPH LAYOUTS */}
            <Command.Group heading="LAYOUTS & VIEWS" className="palette-group">
              <Command.Item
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
                  <span className="palette-item-title">Switch layout: Hierarchical (Dagre)</span>
                  <span className="palette-item-sub">Top-to-bottom architectural flow</span>
                </div>
                <div className="palette-item-meta">
                  <CornerDownLeft size={13} className="palette-enter-icon" />
                </div>
              </Command.Item>

              <Command.Item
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
                  <span className="palette-item-title">Switch layout: Radial Hubs (Concentric)</span>
                  <span className="palette-item-sub">Clusters nodes by dependency degree centrality</span>
                </div>
                <div className="palette-item-meta">
                  <CornerDownLeft size={13} className="palette-enter-icon" />
                </div>
              </Command.Item>

              <Command.Item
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
                  <span className="palette-item-title">Switch layout: Force-Directed (COSE)</span>
                  <span className="palette-item-sub">Physics-based organic cluster layout</span>
                </div>
                <div className="palette-item-meta">
                  <CornerDownLeft size={13} className="palette-enter-icon" />
                </div>
              </Command.Item>

              <Command.Item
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
                  <span className="palette-item-title">Toggle repository explorer rail</span>
                  <span className="palette-item-sub">Show/hide workspace file tree</span>
                </div>
                <div className="palette-item-meta">
                  <kbd className="palette-shortcut-badge">Alt+1</kbd>
                </div>
              </Command.Item>

              <Command.Item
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
                  <span className="palette-item-title">Toggle inspector panel</span>
                  <span className="palette-item-sub">Show/hide right details inspector</span>
                </div>
                <div className="palette-item-meta">
                  <kbd className="palette-shortcut-badge">Alt+2</kbd>
                </div>
              </Command.Item>
            </Command.Group>

            {/* FILES (INSTANT JUMP) */}
            <Command.Group heading={`FILES (${filesList.length})`} className="palette-group">
              {filesList.map((file) => {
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
                          <span className="palette-item-badge">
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

            {/* AST SYMBOLS */}
            {symbolsList.length > 0 && (
              <Command.Group heading={`SYMBOLS (${symbolsList.length})`} className="palette-group">
                {symbolsList.slice(0, 40).map((sym, idx) => (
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
                        <span className="palette-kind-tag">{sym.kind}</span>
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
                <kbd>↑</kbd> <kbd>↓</kbd> navigate
              </span>
              <span className="palette-footer-item">
                <kbd>↵</kbd> select
              </span>
              <span className="palette-footer-item">
                <kbd>esc</kbd> close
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
