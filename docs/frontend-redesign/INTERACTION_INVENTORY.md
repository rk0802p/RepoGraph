# RepoGraph 2.0 — Phased Interaction Inventory & Behavioral Specification

**Document:** `docs/frontend-redesign/INTERACTION_INVENTORY.md`  
**Phase:** Complete System Specification (Phases 1 through 6)  
**Workspace:** `apps/web`  
**Date:** November 2026  
**Status:** Authoritative Specification — Approved with Refinements

---

## 1. Six-Phase Interaction Allocation & Classification

Every interaction in RepoGraph is classified below by its designated implementation phase and status:
- **`[Existing]`**: Functional in baseline code; preserved without regressions.
- **`[Modified]`**: Being refactored to match exact specification.
- **`[New]`**: Newly introduced interaction.
- **`[Deferred]`**: Scoped to subsequent phases to maintain clean boundaries.

---

## 2. Phase 1 Scope: Design System & Workspace Shell Interactions

| Interaction | Trigger Element | Behavior & Transition | Feedback / State Change | Status |
| :--- | :--- | :--- | :--- | :---: |
| **Toggle Explorer Rail** | `Alt + 1` or TopBar rail button | Grid column transitions `264px` $\leftrightarrow$ `0px` (180ms ease-standard) | Left rail collapses cleanly; center canvas expands | **`[Modified]`** |
| **Toggle Inspector Rail**| `Alt + 2` or TopBar rail button | Grid column transitions `328px` $\leftrightarrow$ `0px` (180ms ease-standard) | Right rail collapses cleanly; center canvas expands | **`[Modified]`** |
| **Open Repo Popover** | `.repo-picker-btn` | Toggles repository dropdown popover (120ms fade-in) | Shows available repositories with checkmark on active repo | **`[Modified]`** |
| **Trigger Command Bar** | `.search-trigger-bar` | Opens Command Palette overlay (`⌘K` shortcut hint) | Shifts focus immediately to palette input | **`[Existing]`** |
| **Open About Guide** | `.topbar-action-btn` (Help) | Sets `isAboutOpen: true` | Modal backdrop fades in with 4px blur | **`[Existing]`** |
| **Responsive Resize** | Window viewport resize | CSS grid adapts smoothly across 1024px–2560px viewports | Minimum widths enforced: explorer 220px, inspector 280px | **`[New]`** |
| **Keyboard Focus Ring** | `Tab` / `Shift+Tab` | Traverses topbar and interactive controls | 2px solid `--color-border-focus` outline visible | **`[Modified]`** |

---

## 3. Phase 2 Scope: Repository Explorer & Tree Interactions

| Interaction | Trigger Element | Behavior & Transition | Feedback / State Change | Status |
| :--- | :--- | :--- | :--- | :---: |
| **Select Repository** | `.dropdown-repo-item` | Sets `repositoryPath`, triggers `analyzeRepository(path)` | Shows loading overlay; resets selected file and impact report | **`[Modified]`** |
| **Analyze Custom Path** | `.dropdown-submit-btn` | Submits input directory path to `/api/repositories/analyze` | Clears previous analysis, validates path, displays loading card | **`[Modified]`** |
| **Expand/Collapse Folder**| `.tree-chevron` or folder row | Toggles folder path in `expandedFolders: Set<string>` | Chevron rotates 90°; child rows slide into view | **`[Existing]`** |
| **Select Source File** | `.tree-node-row` | Sets `selectedFile` in application state | Selected row gets `#EEF1FF` background; updates inspector & graph | **`[Modified]`** |
| **Search Files & Symbols**| `.filter-input` | Matches file names, relative paths, and AST symbols | Non-matching rows hidden; matching paths auto-expanded | **`[Modified]`** |
| **Symbol Match Reveal** | `.filter-input` (symbol query) | Matches symbol name; reveals containing file and symbol tag | Highlights matching file row and displays matched symbol tag | **`[New]`** |
| **Clear Tree Search** | `.filter-clear-btn` or `Escape` | Resets filter string to `""`; restores previous expansion state | Restores exact folder expansion state saved before search | **`[New]`** |
| **Tree Keyboard Nav** | `↑` / `↓` / `Enter` | Moves selection highlight up/down; `Enter` opens file/expands | Keyboard-accessible file exploration | **`[New]`** |
| **Switch Explorer Tab** | `.explorer-tab-btn` | Switches between `"WORKSPACE"` and `"INSIGHTS"` | Shows ranked central hubs, module groups, orphan files | **`[Existing]`** |
| **Select Hub from Insights**| `.insights-item-btn` | Selects file in application state | Synchronizes file in tree, inspector, and graph | **`[Existing]`** |
| **Rescan Repository** | `.explorer-action-btn` (Refresh)| Re-invokes `performAnalysis(repositoryPath)` | Refresh icon spins (`.spin`); updates tree with fresh scan | **`[Existing]`** |

---

## 4. Phase 3 Scope: Dependency Atlas Graph Interactions (`[Deferred]`)

| Interaction | Trigger Element | Behavior & Transition | Status |
| :--- | :--- | :--- | :---: |
| **Single Click Node** | Cytoscape file node (`tap`) | Selects file; applies blue outline ring without removing dependent teal border | **`[Deferred]`** |
| **Double Click Node** | Cytoscape file node (`dblclick`)| Focuses 1-hop neighborhood, smooth camera zoom | **`[Deferred]`** |
| **Hover Node Tooltip** | Cytoscape file node (`mouseover`)| Displays tooltip with filename, path, language, degree counts after 400ms | **`[Deferred]`** |
| **Single Click Edge** | Cytoscape edge (`tap`) | Highlights edge, displays source file $\rightarrow$ target file with line citation | **`[Deferred]`** |
| **Canvas Pan & Zoom** | Mouse drag / scroll wheel | Smooth canvas translation and scaling; updates floating zoom percentage | **`[Deferred]`** |
| **Floating Zoom Bar** | `.zoom-btn` (Zoom In / Out) | Increments/decrements zoom level by 15% | **`[Deferred]`** |
| **Fit Map Button** | `.action-pill-btn` / floating fit | Calls `cy.fit(undefined, 40)` to fit entire graph within canvas | **`[Deferred]`** |
| **Switch Layout** | `.layout-select` | Re-runs selected algorithm (`dagre`, `concentric`, `cose`); preserves selection | **`[Deferred]`** |

---

## 5. Phase 4 Scope: Inspector & Bottom Drawer Interactions (`[Deferred]`)

| Interaction | Trigger Element | Behavior & Transition | Status |
| :--- | :--- | :--- | :---: |
| **Switch Inspector Tab** | `.inspector-tab-btn` | Switches Overview, Symbols, Deps, Dependents, Impact | **`[Deferred]`** |
| **Symbol Line Jump** | `.symbol-item` click | Priority: if source modal open, scrolls to line; if closed, highlights in canvas | **`[Deferred]`** |
| **Copy File Path** | `.action-icon-btn` (Copy) | Writes relative path to clipboard; shows checkmark for 2s | **`[Deferred]`** |
| **Open Source Preview** | `.action-icon-btn` (Code) | Fetches `/api/repositories/:id/file?path=...`; opens syntax viewer | **`[Deferred]`** |
| **Toggle Bottom Drawer** | `.drawer-handle-bar` | Transitions height between `40px` and `clamp(240px, 35vh, 420px)` | **`[Deferred]`** |
| **Hover Language Bar** | `.distribution-segment` | Displays tooltip with exact file count and percentage from scanner data | **`[Deferred]`** |
| **Click Central Hub Row**| `.hub-link-btn` | Selects file in application state; synchronizes inspector | **`[Deferred]`** |

---

## 6. Phase 5 Scope: Change Impact Workflow Interactions (`[Deferred]`)

| Interaction | Trigger Element | Behavior & Transition | Status |
| :--- | :--- | :--- | :---: |
| **Trigger Impact Analysis**| `.impact-cta-btn` | Calls `POST /api/repositories/impact`; renders observed dependent paths in orange | **`[Deferred]`** |
| **Inspect Impacted Node** | `.inspect-impact-btn` | Navigates inspector to impacted file; centers node in Atlas | **`[Deferred]`** |
| **Clear Impact State** | `.clear-impact-btn` | Clears active impact highlight; restores neutral edge styling | **`[Deferred]`** |
| **Retry Impact Analysis** | `.impact-retry-btn` | Repeats `POST /api/repositories/impact` with identical `{ path, file }` context | **`[Deferred]`** |

---

## 7. Phase 6 Scope: Command Palette & Polish Interactions (`[Deferred]`)

| Interaction | Trigger Element | Behavior & Transition | Status |
| :--- | :--- | :--- | :---: |
| **Open Command Palette** | `⌘K` / `Ctrl+K` | Opens modal overlay in `"all"` mode (actions, files, symbols, layouts) | **`[Deferred]`** |
| **Quick File Switcher** | `⌘P` / `Ctrl+P` | Opens modal overlay in `"files"` mode | **`[Deferred]`** |
| **Keyboard Navigation** | `↑` / `↓` / `Enter` / `Esc` | Navigates results, executes highlighted action on Enter, dismisses on Esc | **`[Deferred]`** |
| **Focus Restoration** | Palette close | Restores focus to the element active prior to opening the palette | **`[Deferred]`** |
