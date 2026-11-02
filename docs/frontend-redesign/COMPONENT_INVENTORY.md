# RepoGraph 2.0 — Component Inventory & Migration Classification

**Document:** `docs/frontend-redesign/COMPONENT_INVENTORY.md`  
**Phase:** Phase 0 — Audit and Baseline (Revised)  
**Workspace:** `apps/web/src/components`  
**Date:** November 2026  
**Status:** Audit Completed / Baseline Established & Verified

---

## 1. Migration Classification Matrix (Reuse / Refactor / Replace)

| Component | File Path | Lines | Classification | Implementation Phase | Responsibility & Scope |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **`WorkspaceShell`** | `App.tsx` + `App.css` | 273 | **[Refactor]** | **Phase 1** | Establish 56px topbar, 3-panel CSS grid (264px/flex/328px), responsive transitions. |
| **`TopBar`** | `layout/TopBar.tsx` | 264 | **[Refactor]** | **Phase 1** | Standardize 56px height, 3-section layout (30%/40%/30%), repo popover checkmarks. |
| **`AboutModal`** | `layout/AboutModal.tsx` | 134 | **[Reuse]** | **Phase 1** | Keep existing architectural guide and shortcut list; update surface styling. |
| **`RepositoryExplorer`**| `explorer/RepositoryExplorer.tsx` | 286 | **[Refactor]** | **Phase 2** | Live file/symbol counts, search filter input, workspace vs insights tabs. |
| **`FileTree`** | `explorer/FileTree.tsx` | 237 | **[Refactor]** | **Phase 2** | 28px row height, 16px indent, Lucide outline icons, selection highlight sync. |
| **`DependencyAtlas`** | `graph/DependencyAtlas.tsx` | 734 | **[Preserve in P1/P2; Refactor in P3]** | **Phase 3** | Cytoscape graph canvas. Decouple into `graphStyles.ts`, `graphLayouts.ts`. |
| **`InspectorPanel`** | `inspector/InspectorPanel.tsx` | 559 | **[Preserve in P1/P2; Refactor in P4]** | **Phase 4** | 2-column metrics grid (68–76px), symbols grouping, outgoing/incoming deps. |
| **`SourcePreviewModal`**| `inspector/SourcePreviewModal.tsx`| 131 | **[Preserve in P1/P2; Refactor in P4]** | **Phase 4** | Code viewer with line numbers and copy path; line-level highlighting. |
| **`AnalysisDrawer`** | `drawer/AnalysisDrawer.tsx` | 386 | **[Preserve in P1/P2; Refactor in P4]** | **Phase 4** | Responsive clamp height (`clamp(240px, 35vh, 420px)`), language distribution, hubs. |
| **`CommandPalette`** | `palette/CommandPalette.tsx` | 404 | **[Preserve in P1/P2; Refactor in P7]** | **Phase 7** | `cmdk` modal overlay (560px width, 10px radius, categories: Actions, Files, Layout). |

---

## 2. Phase 1 Scope: Design System & Workspace Shell

### 2.1 `WorkspaceShell` (`App.tsx` / `App.css`) — **[Refactor]**
- **Role:** Structural grid layout for the desktop application.
- **Current State:** Flexbox column and row layout with hardcoded sizes and inline collapsible styles.
- **Refactoring Scope:**
  - Transition shell to a predictable CSS grid layout:
    ```css
    .workspace-shell {
      display: grid;
      grid-template-columns: 264px 1fr 328px;
      grid-template-rows: 56px 1fr auto;
      height: 100vh;
      width: 100vw;
      overflow: hidden;
      background-color: var(--color-app);
    }
    ```
  - Collapsed state handling for rails (`width: 0`, `overflow: hidden`, `border: none`) with 180ms ease-standard transitions.
  - Preserve all existing state handlers (`performAnalysis`, `handleSelectRepo`, `handleSelectFile`, `handleAnalyzeImpact`).

### 2.2 `TopBar` (`components/layout/TopBar.tsx`) — **[Refactor]**
- **Role:** 56px precision application header.
- **Props Signature:**
  ```typescript
  interface TopBarProps {
    currentRepo: string;
    onSelectRepo: (repo: string) => void;
    availableRepos: RepositoryItem[];
    health: ApiHealth | null;
    apiError: string | null;
    searchQuery: string;
    onSearchChange: (query: string) => void;
    stats?: { files: number; edges: number; symbols: number; } | null;
    onOpenAbout: () => void;
    onOpenPalette: (mode?: "all" | "files") => void;
    isSidebarOpen?: boolean;
    onToggleSidebar?: () => void;
    isInspectorOpen?: boolean;
    onToggleInspector?: () => void;
    onRescan?: () => void;
    loading?: boolean;
  }
  ```
- **Refactoring Scope:**
  - Enforce exact `56px` height and 3-section layout (Left 30%, Center 40% with max 440px, Right 30%).
  - In repository selector popover: active repository styled with soft blue background (`#EEF1FF`) and visible checkmark icon.
  - Search trigger input displaying `"Search files, symbols, commands..."` and `⌘K` badge.
  - Right stats pill displaying live data: `{files} files · {edges} edges · {symbols} symbols`.

### 2.3 `AboutModal` (`components/layout/AboutModal.tsx`) — **[Reuse]**
- **Role:** Architectural guide and keyboard shortcuts reference.
- **Scope:** Reuse existing component markup and shortcuts table (`⌘K`, `⌘P`, `Alt+1`, `Alt+2`, `Esc`); align styling to Soft Precision tokens (`--color-panel`, `--color-border`).

---

## 3. Phase 2 Scope: Repository Explorer & Tree

### 3.1 `RepositoryExplorer` (`components/explorer/RepositoryExplorer.tsx`) — **[Refactor]**
- **Role:** 264px left sidebar for directory navigation and codebase insights.
- **Props Signature:**
  ```typescript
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
  ```
- **Refactoring Scope:**
  - Width: `264px` default (`220px` min, `360px` max).
  - Header: `EXPLORER Repository` with live metrics `{files} files · {symbols} symbols` derived directly from `analysis`.
  - Search input with clear button: filters file tree by name or path in real time.
  - Tab switcher: `"WORKSPACE"` (tree view) vs `"INSIGHTS"` (module breakdown, high-coupling hubs, orphan files).

### 3.2 `FileTree` (`components/explorer/FileTree.tsx`) — **[Refactor]**
- **Role:** Recursive directory tree rendering folders and source files.
- **Props Signature:**
  ```typescript
  interface FileTreeProps {
    files: AnalyzedFile[];
    selectedFile: AnalyzedFile | null;
    onSelectFile: (file: AnalyzedFile) => void;
    impactedPaths: Set<string>;
    changedFilePath: string | null;
    searchFilter: string;
  }
  ```
- **Refactoring Scope:**
  - Row height: exactly `28px`.
  - Indentation: `16px` per nesting level.
  - 16px outline Lucide folder icons (`Folder`, `FolderOpen`), 14px file icons.
  - Selected row: `#EEF1FF` background, `#4059D3` text.
  - Hover row: `#F1F3F6`.
  - Extension badges (`TS`, `TSX`, `JS`, `JSON`) and dependency counts: muted and compact.
  - Selection synchronization: selecting a file notifies `App.tsx` and synchronizes with existing graph and inspector state.

---

## 4. Preserved Components (Deferred to Subsequent Phases)

The following components remain functionally preserved and working during Phase 1 & 2 without regressions:

| Component | Designated Phase | Planned Refactoring |
| :--- | :---: | :--- |
| **`DependencyAtlas`** | **Phase 3** | Modularize Cytoscape styling into `graphStyles.ts`, layouts into `graphLayouts.ts`; apply 110–150px node cards, 20px `#EDF0F4` dot-grid canvas, curved directional edges. |
| **`InspectorPanel`** | **Phase 4** | 328px rail, compact 2-column metric grid (`68–76px`), symbol kind grouping (Functions, Classes, Interfaces), line-level evidence citations. |
| **`SourcePreviewModal`**| **Phase 4** | Full syntax viewer with line numbering, symbol line jump navigation, copy path action. |
| **`AnalysisDrawer`** | **Phase 4** | Sizing refactored to responsive `clamp(240px, 35vh, 420px)`, live language distribution bar, ranked central hubs table. |
| **`CommandPalette`** | **Phase 7** | Raycast command overlay via `cmdk` (560px width, 10px radius, categorized actions). |
