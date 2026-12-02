# RepoGraph 2.0 — Implementation Roadmap & Execution Log

**Document:** `docs/frontend-redesign/IMPLEMENTATION_LOG.md`  
**Phase:** Complete System Specification (Phases 1 through 6)  
**Workspace:** `apps/web`  
**Date:** November 2026  
**Status:** Authoritative Specification Approved — Ready for Phase 1 & 2 Execution

---

## 1. Authoritative Six-Phase Implementation Roadmap

| Phase | Title | Scope Summary | Deliverables | Gate Criteria |
| :---: | :--- | :--- | :--- | :--- |
| **Phase 0** | **Audit & Baseline** | 4 audit documents, verified API contracts, verified test & build baseline. | Verified specification docs & baseline test run. | **DONE** (76 tests pass, build succeeds). |
| **Phase 1** | **Design System & Shell** | Soft Precision tokens, global reset, 56px TopBar, 3-panel CSS grid layout. | `tokens.css`, `index.css`, `TopBar.tsx`, shell grid in `App.css`. | Checkpoint 1 screenshot at 1440×900, 0 test regressions. |
| **Phase 2** | **Repository Explorer** | Searchable tree (28px rows, 16px indent), symbol search, real-time filtering, live counts. | `RepositoryExplorer.tsx`, `FileTree.tsx`. | Checkpoint 2 screenshot at 1440×900, accurate tree sync. |
| **Phase 3** | **Dependency Atlas** | Cytoscape decoupling, 110–150px cards, 20px grid, directional edges, zoom controls. | `graphStyles.ts`, `graphLayouts.ts`, `DependencyAtlas.tsx`. | Checkpoint 3 screenshot, 100% graph semantic preservation. |
| **Phase 4** | **Inspector & Drawer** | 2-col metric grid (Imports vs Deps vs Dependents), symbols grouping, responsive drawer clamp. | `InspectorPanel.tsx`, `AnalysisDrawer.tsx`. | Checkpoint 4 screenshot, accurate metrics & live counts. |
| **Phase 5** | **Change Impact** | Real observed change-impact traversal (`/impact`), layered root/dependent styling, breadcrumbs. | Impact state handling, breadcrumbs, candidate tests. | Checkpoint 5 screenshot, verified reverse BFS path display. |
| **Phase 6** | **Command Palette & Polish**| `cmdk` registry (560px), keyboard shortcuts, responsive refinement (1024–2560px), accessibility. | `CommandPalette.tsx`, final QA review & visual audit. | Checkpoint 6 final visual release, all tests pass. |

---

## 2. Phase 1 & Phase 2 Acceptance Criteria

### Phase 1 Acceptance Criteria (Design System & Workspace Shell)
1. **Visual Acceptance**:
   - Background matches cool neutral grey-white (`#F6F7F9`).
   - Panels render pure white (`#FFFFFF`) with crisp `1px solid #E6E9EF` borders.
   - TopBar height is exactly `56px` with 3 sections: Left (30%), Center (40%, max 440px), Right (30%).
   - Active repository in TopBar popover displays soft blue fill (`#EEF1FF`) and visible checkmark.
   - Center search bar displays `"Search files, symbols, commands..."` and `⌘K` badge.
   - Right stats pill displays live data: `{files} files · {edges} edges · {symbols} symbols`.
2. **Layout & Functional Acceptance**:
   - Workspace shell uses CSS Grid: Left Explorer `264px`, Center Canvas `1fr`, Right Inspector `328px`.
   - `Alt + 1` smoothly collapses/expands the left rail (`264px` $\leftrightarrow$ `0px`) in 180ms without resetting the graph.
   - `Alt + 2` smoothly collapses/expands the right rail (`328px` $\leftrightarrow$ `0px`) in 180ms without resetting the graph.
   - Focus outline (`2px solid var(--color-border-focus)`) is visible on keyboard navigation.
3. **Regression Acceptance**:
   - Existing repository analysis, graph rendering, inspector content, and test suite (76 tests) continue to pass without errors.
   - Production build (`npm -w web run build`) succeeds with zero errors.

### Phase 2 Acceptance Criteria (Repository Explorer & Tree)
1. **Visual Acceptance**:
   - Header displays `EXPLORER Repository` with live metrics `{files} files · {symbols} symbols`.
   - Tree rows are exactly `28px` high with `16px` indentation per directory level.
   - Folder icons use outline Lucide icons (`Folder` / `FolderOpen`, 16px).
   - Selected file row is highlighted with `#EEF1FF` background and `#4059D3` text.
   - Dependency badges show the exact number of resolved outgoing dependencies (`file.dependencies.length`).
2. **Functional Acceptance**:
   - Search input matches file names, relative paths, and AST symbols in real time.
   - Symbol match reveals the containing file and indicates the matching symbol.
   - Parent folders of matching results expand automatically.
   - Clearing search (button or `Escape`) restores previous folder expansion state.
   - Arrow keys navigate visible rows; `Enter` opens/selects file; `Escape` clears search.
   - Selecting a file updates `selectedFile` in `App.tsx`, highlighting the node in the canvas and updating the inspector.
3. **Regression Acceptance**:
   - Monorepo tests (76 passing) and production build pass with zero warnings.

---

## 3. Visual Checkpoint Evidence Log

| Checkpoint | Target Phase | Viewport | Artifact Name | Description | Status |
| :---: | :---: | :---: | :--- | :--- | :---: |
| **Baseline** | Phase 0 | 1440 × 900 | `16_precision_desktop_overview.png` | Current application baseline before redesign | **Captured** |
| **Checkpoint 1** | Phase 1 | 1440 × 900 | `checkpoint_01_shell_grid.png` | 56px TopBar, 3-panel CSS grid layout, panel toggles | **Captured** |
| **Checkpoint 2** | Phase 2 | 1440 × 900 | `checkpoint_02_explorer_tree.png` | 264px Explorer, 28px tree rows, live counts, search filter | **Captured** |
| **Checkpoint 3** | Phase 3 | 1440 × 900 | `checkpoint_03_dependency_atlas.png` | Decoupled Cytoscape, 110–150px cards, 20px grid, zoom bar | **Captured** |
| **Checkpoint 4** | Phase 4 | 1440 × 900 | `checkpoint_04_inspector_drawer.png` | 2-col metric grid, symbol groups, responsive drawer clamp | **Captured** |
| **Checkpoint 5** | Phase 5 | 1440 × 900 | `checkpoint_05_impact_workflow.png` | Observed impact traversal, layered root/dependent styling | *Queued* |
| **Checkpoint 6** | Phase 6 | 1440 × 900 | `checkpoint_06_final_release.png` | Command palette registry, responsive polish, final release | *Queued* |

---

## 4. Phase 1 Verification & Gate Log

- **Audit Date**: November 2026
- **Test Suite**: 76/76 passing (71 API/shared tests + 5 Web helper tests)
- **Production Build**: Succeeded (`tsc -b && vite build` clean, 0 errors)
- **TopBar Dimensions**: Exactly 56px height, 3-section flex distribution (Left 30%, Center 40% max 440px, Right 30%)
- **TopBar Popover**: Active repository highlights with `#EEF1FF` soft blue fill and `#526BE8` checkmark
- **Stats Pill**: Verified live data display: `44 files · 89 edges · 177 symbols`
- **Workspace CSS Grid**: `display: grid; grid-template-columns: auto 1fr auto;`
  - Explorer Rail: 264px (`var(--sidebar-width)`)
  - Dependency Atlas Canvas: 1fr (`822px` at 1440px viewport)
  - Details Inspector: 328px (`var(--inspector-width)`)
- **Panel Collapse Transitions**:
  - Left rail collapse: `264px` $\rightarrow$ `0px` with 180ms cubic-bezier transition, canvas expands to `1086px`.
  - Right rail collapse: `328px` $\rightarrow$ `0px` with 180ms cubic-bezier transition, canvas expands to `1150px`.
- **Artifacts Saved**:
  - `qa-artifacts/checkpoint_01_shell_grid.png` (218,299 bytes)
  - `qa-artifacts/checkpoint_01_repo_dropdown.png` (229,753 bytes)
- **Gate Status**: **PHASE 1 COMPLETE — PROCEEDING TO PHASE 2**

---

## 5. Phase 2 Verification & Gate Log

- **Audit Date**: November 2026
- **Test Suite**: 76/76 passing (71 API/shared tests + 5 Web helper tests)
- **Production Build**: Succeeded (`tsc -b && vite build` clean, 0 errors)
- **Explorer Dimensions**: Exactly 264px width (`var(--sidebar-width)`)
- **Header Live Metrics**: Verified dynamic display: `EXPLORER RepoGraph` with badge `44 files · 178 symbols`
- **Tree Row Precision**: Exactly 28px height with 16px per directory level indentation
- **Selected File Row**: Highlighted with `#EEF1FF` background and `#526BE8` text (`hasSelectedClass: true`)
- **Real-Time AST Symbol Search**:
  - Filter query `"scanRepository"` auto-expanded parent directories (`services/api/src/services`)
  - Filtered tree down to matching file: `services/api/src/services/repositoryScanner.ts`
  - Rendered symbol reveal badge: `ƒ scanRepository`
- **Search Restoration**: Clearing search restored previous folder expansion state (68 rows restored)
- **Insights Tab**: Verified 3 categorized insight cards:
  - Modules & Packages: 4 groups
  - High Coupling Hubs: 23 hub files with degree badges
  - Orphan Files: 2 disconnected files
- **Artifacts Saved**:
  - `qa-artifacts/checkpoint_02_explorer_tree.png` (158,540 bytes)
  - `qa-artifacts/checkpoint_02_symbol_search.png` (139,950 bytes)
  - `qa-artifacts/checkpoint_02_insights_tab.png` (168,921 bytes)
- **Gate Status**: **PHASE 2 COMPLETE — PROCEEDING TO PHASE 3**

---

## 6. Phase 3 Verification & Gate Log

- **Audit Date**: November 2026
- **Test Suite**: 76/76 passing (71 API/shared tests + 5 Web helper tests)
- **Production Build**: Succeeded (`tsc -b && vite build` clean, 0 errors)
- **Cytoscape Decoupling**:
  - `graphStyles.ts`: Authoritative layered node and directional edge stylesheet.
  - `graphLayouts.ts`: Clean layout algorithms (Dagre, Concentric, COSE) with `runLayoutWithSafeFit`.
- **Canvas Visual Specification**:
  - Background: 20px `#EDF0F4` dot grid on `#FAFBFC` canvas background.
  - Node Cards: 130px × 36px with 7px rounded corners and `#FFFFFF` panel fill.
  - Directional Edges: `A → B` with triangle arrowheads at imported target.
  - Layered Selection: `#EEF1FF` fill with `#526BE8` selection ring; outgoing edges blue (`#526BE8`), incoming edges teal (`#269B79`).
- **Floating Controls & Legend**:
  - Floating zoom bar with percentage display (`{zoomLevel}%`) and zoom in/out/fit triggers.
  - Floating legend displaying Source, Selected, Workspace Pkg, Root Change, and Dependent swatches.
  - Dynamic status bar displaying repository, active layout, files, and edges count.
- **Artifacts Saved**:
  - `qa-artifacts/checkpoint_03_dependency_atlas.png` (227,331 bytes)
  - `qa-artifacts/checkpoint_03_node_selection.png` (162,921 bytes)
  - `qa-artifacts/checkpoint_03_layout_concentric.png` (216,378 bytes)
- **Gate Status**: **PHASE 3 COMPLETE — PROCEEDING TO PHASE 4**

---

## 7. Phase 4 Verification & Gate Log

- **Audit Date**: November 2026
- **Test Suite**: 76/76 passing (71 API/shared tests + 5 Web helper tests)
- **Production Build**: Succeeded (`tsc -b && vite build` clean, 0 errors)
- **Inspector Geometry**: Exactly 328px default width (`var(--inspector-width)`), collapsible to 0px via `Alt + 2`.
- **Distinct 2-Column Metrics Grid**:
  - `IMPORTS`: Total AST import declarations (`selectedFile.imports.length`).
  - `DEPENDENCIES`: Successfully resolved outgoing repository/monorepo file dependencies (`selectedFile.dependencies.length`).
  - `DEPENDENTS`: Verified incoming file relationships (`edge.target === file.path`).
  - `TOTAL CENTRALITY`: Sum of in-degree + out-degree (`dependencies + dependents`).
- **AST Symbol Grouping**:
  - Grouped by kind: Functions & Methods, Classes, Interfaces & Types, Variables & Constants.
  - Section headers with category counts (e.g., `Functions & Methods (1)`, `Interfaces & Types (1)`).
  - Symbol kind badges (`func`, `iface`, `class`, `var`) with subtle semantic color treatments.
  - Interactive line citations (`L${startLine}–${endLine}`) trigger the Source Viewer Modal.
- **Analysis Drawer Geometry & Sizing**:
  - Collapsed height: Exactly 40px (`var(--drawer-collapsed-height)`).
  - Expanded height: `271px` (responsive clamp `clamp(240px, 35vh, 420px)`).
  - Smooth 180ms ease height transition with `--shadow-drawer` elevation.
- **Language Distribution**:
  - Multi-segment progress bar with Soft Precision color tokens:
    - TypeScript: `#526BE8`
    - JavaScript: `#D99037`
    - JSON: `#929AA8`
    - Markdown: `#269B79`
    - CSS: `#8973D5`
  - Legend grid displaying name, percentage, and file count.
- **Central Architectural Hubs Table**:
  - Ranked by Degree Centrality with In, Out, Total columns and sticky headers.
  - Interactive rows and "Inspect →" action buttons selecting file in canvas and inspector.
  - Highlighted active row when hub matches selected file.
- **Scan & Health View**:
  - Verified 3 status cards: AST Parse Health (100% Valid, 0 syntax errors across 46 files), Resolved Edges (91 Links), Static Assets (2 Assets).
- **Artifacts Saved**:
  - `qa-artifacts/checkpoint_04_inspector_drawer.png` (172,204 bytes)
  - `qa-artifacts/checkpoint_04_symbol_grouping.png` (194,080 bytes)
  - `qa-artifacts/checkpoint_04_drawer_scan_health.png` (161,931 bytes)
- **Gate Status**: **PHASE 4 COMPLETE — PROCEEDING TO PHASE 5**

---

## 8. Phase 5 Verification & Gate Log

- **Audit Date**: November 2026
- **Test Suite**: 76/76 passing (71 API/shared tests + 5 Web helper tests)
- **Production Build**: Succeeded (`tsc -b && vite build` clean, 0 errors in 3.93s)
- **Change Impact Workflow & Traversal Highlights**:
  - Verified real reverse-BFS impact traversal via `POST /api/repositories/impact`.
  - For target file `services/api/src/services/repositoryScanner.ts`:
    - Total affected files: 19
    - Direct dependents: 6
    - Transitive dependents: 13
    - Candidate automated tests at risk: 6
  - **Layered Cytoscape Visual Semantics**:
    - Root change node: Emphasized with burnt orange `#E87942` border, warm tinted background (`#FFF8F4`), and bold contrast.
    - Direct dependent nodes: Crisp teal `#269B79` styling (`var(--color-success)`).
    - Transitive dependent nodes: Secondary violet/accent stroke (`#8973D5`).
    - Impact paths: Traversal edges highlighted in saturated orange (`#E87942`) with 2.2px stroke; non-impact elements subtly dimmed to 0.18 opacity.
  - **Inspector Impact Tab & Navigation**:
    - Dedicated `Impact (19)` tab automatically activated on impact calculation.
    - Overview metrics row: `DIRECT: 6`, `TRANSITIVE: 13`, `TESTS AT RISK: 6`.
    - **Candidate Tests to Re-Run Section**:
      - Identifies unit/integration test files in the blast radius: `importResolver.test.ts` (D1), `repositoryScanner.test.ts` (D1), `dependencyGraph.test.ts` (D2), `impactAndParserEdgeCases.test.ts` (D2), `repositoryAnalyzer.test.ts` (D2), `api.test.ts` (D4).
      - Quick "Inspect →" actions jump directly to candidate tests in the graph.
    - **Interactive Breadcrumb Navigation**:
      - Clickable chain pills (`.chain-node-btn`) allow navigating multi-hop paths (e.g. `repositoryScanner.ts → benchmark.ts`).
      - Clicking any impacted file in the chain or canvas retains the impact radius context, renders the dependent banner (`DIRECT DEPENDENT (1)`), and provides a `Root Change →` button to jump back.
- **Artifacts Saved**:
  - `qa-artifacts/checkpoint_05_impact_workflow.png` (176,552 bytes)
  - `qa-artifacts/checkpoint_05_impact_breadcrumbs.png` (179,800 bytes)
- **Gate Status**: **PHASE 5 COMPLETE — PROCEEDING TO PHASE 6**

---

## 9. Phase 6 Verification & Final Release Gate Log

- **Audit Date**: November 2026
- **Test Suite**: 76/76 passing (71 API/shared tests + 5 Web helper tests)
- **Production Build**: Succeeded (`tsc -b && vite build` clean, 0 errors in 4.19s)
- **Raycast Command Palette (`cmdk` Integration)**:
  - Floating modal geometry: Exactly 560px width (`var(--palette-width)`), 12vh offset, subtle backdrop blur (`backdrop-filter: blur(6px)`), box shadow (`var(--shadow-palette)`), `#FFFFFF` panel background.
  - Keyboard trigger bindings: `⌘K` / `Ctrl+K` for full command palette, `⌘P` / `Ctrl+P` for instant file jumper, `Alt+1` for explorer rail toggle, `Alt+2` for inspector toggle, `Esc` to close.
  - Live workspace command registry verified:
    1. **Navigation & Workspace**:
       - Toggle Repository Explorer (`Alt+1`)
       - Toggle Inspector Rail (`Alt+2`)
       - Rescan Current Repository
       - Open Architectural Guide
    2. **Graph & Atlas Controls**:
       - Fit Graph to Screen (centers and frames clusters)
       - Rearrange: Hierarchical (Dagre)
       - Rearrange: Radial Hubs (Concentric)
       - Rearrange: Force-Directed (COSE)
    3. **Selected File Actions**:
       - Contextual: "Analyze Change Impact for `<file>`" (triggers real BFS traversal)
       - Contextual: "Preview Source Code" (opens source preview modal with line citations)
    4. **Workspace Files**:
       - Instant searchable list of all 46 repository source files with extension badges, symbol counts, and jump-to-atlas actions.
    5. **AST Symbols**:
       - Instant searchable registry of top symbols with kind tags (`function`, `class`, `interface`, `variable`) and file:line citations.
  - Fuzzy Search Verification:
    - Querying `"layout"` seamlessly returns Dagre, Concentric, COSE layout switchers, layout definitions in AST, and relevant source files.
  - Footer & Shortcuts:
    - Raycast keyboard hints (`↑ ↓ navigate`, `↵ select`, `esc close`) and subtle `RepoGraph 2.0 · Raycast UI` brand mark.
- **Responsive Viewport Polish (1024px – 2560px)**:
  - Verified across 1024×768 (compact desktop), 1440×900 (standard laptop), and 1920×1080/2560px (ultrawide).
  - Clean collapsible behavior: explorer scales to 220px on <=1024px, inspector scales to 270px; stats pill collapses non-critical metrics gracefully without horizontal overflow.
- **Artifacts Saved**:
  - `qa-artifacts/checkpoint_06_final_release.png` (168,655 bytes)
  - `qa-artifacts/checkpoint_06_command_palette.png` (216,652 bytes)
  - `qa-artifacts/checkpoint_06_palette_filtered.png` (215,077 bytes)
  - `qa-artifacts/checkpoint_06_responsive_1024.png` (145,066 bytes)
- **Gate Status**: **ALL 6 PHASES COMPLETE — PRODUCTION-READY SOFT PRECISION RELEASE**


---

## Cognition Editorial Restyle (2026-12-03)

### Summary
Re-skinned `apps/web` to match the measured visual language of `https://cognition.com/` across all 8 phases without altering any application behavior, API calls, or backend code.

### Key Changes
- **Tokens & Typography (`src/styles/tokens.css`, `index.html`, `src/index.css`, `public/favicon.svg`)**: Warm stone `#F7F6F5` light / `#111110` dark surfaces, `#2200FF` / `#6E7BFF` electric cobalt accent, `#D9531E` / `#F0784A` semantic impact, sharp `0px` radii, hairline borders, `Geist` + `Geist Mono` + `Newsreader` fonts, and `prefers-reduced-motion` support.
- **Shell & TopBar (`TopBar.tsx`, `App.css`)**: Flat editorial header with sharp `0px` controls, ink/outline button primitives, and a `<=768px` Cognition-style `Menu` / `Close` full-screen overlay.
- **Explorer (`RepositoryExplorer.tsx`, `App.css`)**: Hairline underline tabs, `0px` filter chips, and numbered `01`–`03` Insights sections.
- **Graph & Export (`graphStyles.ts`, `graphExport.ts`, `DependencyAtlas.tsx`, `tests/phase5.test.ts`)**: Single-source `GRAPH_PALETTES[theme].canvasBg`, sharp `rectangle` Cytoscape nodes (`rx="0"` in SVG export), updated `tests/phase5.test.ts` canvas hex assertions (`#F7F6F5` / `#111110`).
- **Inspector, Drawer, Modals & Palette (`InspectorPanel.tsx`, `AnalysisDrawer.tsx`, `AboutModal.tsx`, `App.css`)**: Ruled stat blocks, numbered `01`/`02` sections, `YYYY.MM.DD` saved-report dates, ranked `01`..`N` Central Hubs leaderboard table, tokenized language distribution colors, and `0px` Command Palette.
