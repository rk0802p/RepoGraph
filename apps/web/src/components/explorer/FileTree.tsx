import React, { useState, useMemo, useEffect, useRef } from "react";
import {
  Folder,
  FolderOpen,
  ChevronRight,
  ChevronDown,
} from "lucide-react";
import type { AnalyzedFile } from "../../api";
import { isTestFile } from "@repograph/shared-types";

export interface FileTreeProps {
  files: AnalyzedFile[];
  selectedFile: AnalyzedFile | null;
  onSelectFile: (file: AnalyzedFile) => void;
  impactedPaths: Set<string>;
  changedFilePath: string | null;
  searchFilter: string;
  selectedLanguage: string;
  showTests: boolean;
  onClearSearch?: () => void;
}

interface TreeNode {
  name: string;
  path: string;
  isDirectory: boolean;
  file?: AnalyzedFile;
  children: Map<string, TreeNode>;
  matchedSymbol?: string;
}

interface FlattenedRow {
  key: string;
  path: string;
  isDirectory: boolean;
  depth: number;
  node: TreeNode;
}

function getLanguageBadge(ext: string): { label: string; badgeClass: string } {
  switch (ext.toLowerCase()) {
    case ".ts":
      return { label: "TS", badgeClass: "lang-ts" };
    case ".tsx":
      return { label: "TSX", badgeClass: "lang-ts" };
    case ".js":
      return { label: "JS", badgeClass: "lang-js" };
    case ".jsx":
      return { label: "JSX", badgeClass: "lang-js" };
    case ".json":
      return { label: "JSON", badgeClass: "lang-json" };
    case ".css":
      return { label: "CSS", badgeClass: "lang-css" };
    case ".md":
      return { label: "MD", badgeClass: "lang-md" };
    default:
      return { label: ext.replace(".", "").toUpperCase() || "FILE", badgeClass: "lang-default" };
  }
}

function collectDefaultCollapsedFolders(files: AnalyzedFile[]): Set<string> {
  if (files.length <= 200) return new Set();
  const folders = new Set<string>();
  for (const f of files) {
    const parts = f.path.replace(/\\/g, "/").split("/");
    for (let i = 1; i < parts.length; i++) {
      folders.add(parts.slice(0, i).join("/"));
    }
  }
  return folders;
}

export const FileTree: React.FC<FileTreeProps> = ({
  files,
  selectedFile,
  onSelectFile,
  impactedPaths,
  changedFilePath,
  searchFilter,
  selectedLanguage,
  showTests,
  onClearSearch,
}) => {
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() =>
    collectDefaultCollapsedFolders(files)
  );
  const preSearchCollapsedFolders = useRef<Set<string> | null>(null);
  const [focusedPath, setFocusedPath] = useState<string | null>(null);
  const treeContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setCollapsedFolders(collectDefaultCollapsedFolders(files));
    preSearchCollapsedFolders.current = null;
  }, [files]);

  useEffect(() => {
    if (!selectedFile) return;
    const parts = selectedFile.path.replace(/\\/g, "/").split("/");
    if (parts.length <= 1) return;
    setCollapsedFolders((prev) => {
      let changed = false;
      const next = new Set(prev);
      for (let i = 1; i < parts.length; i++) {
        const ancestor = parts.slice(0, i).join("/");
        if (next.delete(ancestor)) changed = true;
      }
      return changed ? next : prev;
    });
  }, [selectedFile]);

  // 1. Filter files by language, test toggle, and search query (file path + AST symbols)
  const { filteredFiles, matchedSymbolsMap, autoExpandedFolders } = useMemo(() => {
    const matchedMap = new Map<string, string>();
    const ancestorFolders = new Set<string>();
    const query = searchFilter.trim().toLowerCase();

    const filtered = files.filter((f) => {
      const normPath = f.path.replace(/\\/g, "/");

      if (!showTests && isTestFile(normPath)) {
        return false;
      }

      if (selectedLanguage !== "all") {
        const ext = f.extension.toLowerCase();
        if (selectedLanguage === "ts" && !ext.startsWith(".ts")) return false;
        if (selectedLanguage === "js" && !ext.startsWith(".js")) return false;
        if (selectedLanguage === "json" && ext !== ".json") return false;
      }

      if (query) {
        const matchesPath = normPath.toLowerCase().includes(query);
        const matchingSymbol = f.symbols.find((s) => s.name.toLowerCase().includes(query));

        if (!matchesPath && !matchingSymbol) {
          return false;
        }

        if (matchingSymbol) {
          matchedMap.set(f.path, matchingSymbol.name);
        }

        // Collect all parent ancestor paths for auto-expansion
        const parts = normPath.split("/");
        for (let i = 1; i < parts.length; i++) {
          ancestorFolders.add(parts.slice(0, i).join("/"));
        }
      }

      return true;
    });

    return {
      filteredFiles: filtered,
      matchedSymbolsMap: matchedMap,
      autoExpandedFolders: ancestorFolders,
    };
  }, [files, searchFilter, selectedLanguage, showTests]);

  // 2. Auto-expand parent folders on search, and restore pre-search state on clear
  useEffect(() => {
    if (searchFilter.trim()) {
      if (preSearchCollapsedFolders.current === null) {
        // Save pre-search state
        preSearchCollapsedFolders.current = new Set(collapsedFolders);
      }
      // Expand matching parent directories by removing them from collapsed set
      setCollapsedFolders((prev) => {
        const next = new Set(prev);
        for (const folder of autoExpandedFolders) {
          next.delete(folder);
        }
        return next;
      });
    } else {
      // Search is cleared: restore pre-search state
      if (preSearchCollapsedFolders.current !== null) {
        setCollapsedFolders(preSearchCollapsedFolders.current);
        preSearchCollapsedFolders.current = null;
      }
    }
  }, [searchFilter, autoExpandedFolders]);

  // 3. Build tree node hierarchy
  const rootNode = useMemo(() => {
    const root: TreeNode = {
      name: "root",
      path: "",
      isDirectory: true,
      children: new Map(),
    };

    for (const file of filteredFiles) {
      const parts = file.path.replace(/\\/g, "/").split("/");
      let current = root;

      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        const isFile = i === parts.length - 1;
        const currentPath = parts.slice(0, i + 1).join("/");

        if (!current.children.has(part)) {
          current.children.set(part, {
            name: part,
            path: currentPath,
            isDirectory: !isFile,
            file: isFile ? file : undefined,
            children: new Map(),
            matchedSymbol: isFile ? matchedSymbolsMap.get(file.path) : undefined,
          });
        }

        current = current.children.get(part)!;
      }
    }

    return root;
  }, [filteredFiles, matchedSymbolsMap]);

  // 4. Flatten visible tree rows for keyboard navigation
  const visibleRows = useMemo(() => {
    const rows: FlattenedRow[] = [];

    function traverse(node: TreeNode, depth: number) {
      const entries = Array.from(node.children.values()).sort((a, b) => {
        if (a.isDirectory && !b.isDirectory) return -1;
        if (!a.isDirectory && b.isDirectory) return 1;
        return a.name.localeCompare(b.name);
      });

      for (const item of entries) {
        rows.push({
          key: item.path,
          path: item.path,
          isDirectory: item.isDirectory,
          depth,
          node: item,
        });

        if (item.isDirectory && !collapsedFolders.has(item.path)) {
          traverse(item, depth + 1);
        }
      }
    }

    traverse(rootNode, 0);
    return rows;
  }, [rootNode, collapsedFolders]);

  // 5. Toggle folder collapse
  function toggleFolder(folderPath: string) {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folderPath)) {
        next.delete(folderPath);
      } else {
        next.add(folderPath);
      }
      return next;
    });
  }

  // 6. Keyboard navigation: ArrowUp, ArrowDown, Enter, Escape
  function handleKeyDown(e: React.KeyboardEvent) {
    if (visibleRows.length === 0) return;

    const currentIndex = visibleRows.findIndex((r) => r.path === focusedPath);

    if (e.key === "ArrowDown") {
      e.preventDefault();
      const nextIndex = currentIndex < visibleRows.length - 1 ? currentIndex + 1 : 0;
      setFocusedPath(visibleRows[nextIndex].path);
      return;
    }

    if (e.key === "ArrowUp") {
      e.preventDefault();
      const prevIndex = currentIndex > 0 ? currentIndex - 1 : visibleRows.length - 1;
      setFocusedPath(visibleRows[prevIndex].path);
      return;
    }

    if (e.key === "Enter" && currentIndex >= 0) {
      e.preventDefault();
      const currentRow = visibleRows[currentIndex];
      if (currentRow.isDirectory) {
        toggleFolder(currentRow.path);
      } else if (currentRow.node.file) {
        onSelectFile(currentRow.node.file);
      }
      return;
    }

    if (e.key === "Escape") {
      e.preventDefault();
      if (onClearSearch) {
        onClearSearch();
      }
    }
  }

  // If selectedFile changes, make sure its path is focused
  useEffect(() => {
    if (selectedFile) {
      setFocusedPath(selectedFile.path);
    }
  }, [selectedFile]);

  // 7. Render recursive tree or empty state
  if (filteredFiles.length === 0) {
    return (
      <div className="tree-empty-state">
        <p className="empty-hint">No matching files found</p>
        <span className="empty-sub">
          {searchFilter ? `No results for "${searchFilter}"` : "Adjust your language or test filter."}
        </span>
      </div>
    );
  }

  return (
    <div
      className="file-tree-container"
      ref={treeContainerRef}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      role="tree"
      aria-label="Repository File Tree"
    >
      {visibleRows.map((row) => {
        const { node, depth } = row;
        const indentPx = depth * 16 + 8;

        if (row.isDirectory) {
          const isCollapsed = collapsedFolders.has(row.path);
          const isFocused = focusedPath === row.path;

          return (
            <div
              key={row.path}
              className={`tree-node-row directory-row ${isFocused ? "focused" : ""}`}
              style={{ paddingLeft: `${indentPx}px` }}
              onClick={() => {
                setFocusedPath(row.path);
                toggleFolder(row.path);
              }}
              role="treeitem"
              aria-expanded={!isCollapsed}
              title={row.path}
            >
              <div className="tree-node-left">
                <span className="tree-chevron">
                  {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                </span>
                <span className="tree-folder-icon">
                  {isCollapsed ? <Folder size={16} /> : <FolderOpen size={16} />}
                </span>
                <span className="file-name-label font-mono">{node.name}</span>
              </div>
            </div>
          );
        }

        const file = node.file!;
        const isSelected = selectedFile?.path === file.path;
        const isFocused = focusedPath === file.path;
        const isChanged = changedFilePath === file.path;
        const isImpacted = impactedPaths.has(file.path);
        const badge = getLanguageBadge(file.extension);

        return (
          <div
            key={file.path}
            className={`tree-node-row file-row ${isSelected ? "selected" : ""} ${isFocused ? "focused" : ""} ${isChanged ? "is-changed-root" : ""} ${isImpacted ? "is-impacted" : ""}`}
            style={{ paddingLeft: `${indentPx + 16}px` }}
            onClick={() => {
              setFocusedPath(file.path);
              onSelectFile(file);
            }}
            role="treeitem"
            aria-selected={isSelected}
            title={file.path}
          >
            <div className="tree-node-left">
              <span className={`tree-file-icon lang-badge ${badge.badgeClass}`}>
                {badge.label}
              </span>
              <span className="file-name-label font-mono">{node.name}</span>

              {/* Symbol match reveal indicator */}
              {node.matchedSymbol && (
                <span className="symbol-match-tag font-mono" title={`Matched symbol: ${node.matchedSymbol}`}>
                  ƒ {node.matchedSymbol}
                </span>
              )}
            </div>

            <div className="file-badge-group">
              {/* Dependency count badge */}
              {file.dependencies.length > 0 && (
                <span
                  className="dependency-count-pill font-mono"
                  title={`${file.dependencies.length} outgoing dependencies`}
                >
                  {file.dependencies.length}d
                </span>
              )}

              {/* AST Symbol count pill */}
              {file.symbols.length > 0 && (
                <span
                  className="symbol-count-pill font-mono"
                  title={`${file.symbols.length} AST symbols`}
                >
                  {file.symbols.length}s
                </span>
              )}

              {/* Semantic Impact Badges */}
              {isChanged && (
                <span className="impact-badge root-badge" title="Source file of change impact">
                  ROOT
                </span>
              )}
              {!isChanged && isImpacted && (
                <span className="impact-badge affected-badge" title="Dependent file in impact path">
                  ●
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};
