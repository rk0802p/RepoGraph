# RepoGraph 2.0 — Authoritative Frontend Design & Engineering Specification

**Document:** `docs/frontend-redesign/DESIGN_SPEC.md`  
**Phase:** Complete System Specification (Phases 1 through 6)  
**Theme:** Soft Precision (Linear × Vercel × Raycast)  
**Date:** November 2026  
**Status:** Authoritative Specification — Approved with Refinements

---

## 1. Design Direction & Supersedence Statement

> [!IMPORTANT]
> **Design Supersedence**: The **Soft Precision** design system (inspired by Linear's visual hierarchy, Vercel's technical minimalism, and Raycast's keyboard-first interaction design) **strictly supersedes** the earlier warm-ivory Code Atlas palette (`#FAF7F2`, `#1B4D3E`, `#C85A32`).
> - The primary application canvas is **cool neutral grey-white (`#F6F7F9`)** with pure white panels (`#FFFFFF`) and crisp subtle borders (`#E6E9EF`).
> - The primary interactive accent is **restrained blue (`#526BE8`)** with soft blue highlights (`#EEF1FF`).
> - Burnt orange (`#E87942`) is strictly a **semantic impact color** for change-impact analysis paths; it is never used as a primary application accent.

---

## 2. Six-Phase Implementation Allocation

To prevent building multiple complex subsystems simultaneously, implementation is partitioned into six clear sequential phases with strict dependencies:

| Phase | Title | Scope & Subsystems |
| :---: | :--- | :--- |
| **Phase 1** | **Design System & Shell** | Design tokens, typography, workspace shell, 3-panel CSS grid layout, shared controls & UI primitives, baseline accessibility. |
| **Phase 2** | **Repository Explorer** | Repository selector popover, scanning flow, searchable file tree (28px rows, 16px indent), symbol search, real-time filtering, file selection synchronization. |
| **Phase 3** | **Dependency Atlas** | Cytoscape decoupling (`graphStyles.ts`, `graphLayouts.ts`), 110–150px node cards, 20px `#EDF0F4` dot-grid canvas, directional edges (`A → B`), selection outline, zoom/pan, floating zoom controls. |
| **Phase 4** | **Inspector & Drawer** | 2-column metrics grid (Imports vs Dependencies vs Dependents), symbol kind grouping, outgoing/incoming relationships, responsive drawer clamp (`clamp(240px, 35vh, 420px)`), language distribution, degree centrality hubs. |
| **Phase 5** | **Change Impact Workflow** | Real observed change-impact traversal (`POST /api/repositories/impact`), layered root/dependent node styling, impact breadcrumb navigation, candidate tests. |
| **Phase 6** | **Command Palette & Polish**| `cmdk` command palette (560px), keyboard shortcuts registry, responsive refinement (1024px–2560px), accessibility, performance and regression verification. |

---

## 3. Design Tokens (`tokens.css`)

```css
:root {
  /* 1. Application Surfaces */
  --color-app: #F6F7F9;
  --color-panel: #FFFFFF;
  --color-panel-secondary: #FAFBFC;
  --color-surface-hover: #F1F3F6;
  --color-surface-active: #E9EDF5;

  /* 2. Borders & Outlines */
  --color-border: #E6E9EF;
  --color-border-strong: #D7DCE5;
  --color-border-focus: #526BE8;

  /* 3. Typography & Text */
  --color-text-primary: #20242D;
  --color-text-secondary: #626B7B;
  --color-text-muted: #929AA8;
  --color-text-disabled: #B5BBC5;

  /* 4. Primary Accent: Restrained Blue */
  --color-accent: #526BE8;
  --color-accent-hover: #4059D3;
  --color-accent-soft: #EEF1FF;
  --color-accent-border: #D9E0FF;

  /* 5. Semantic Colors */
  --color-success: #269B79;
  --color-success-soft: #EAF6F1;
  --color-warning: #D99037;
  --color-warning-soft: #FFF5E8;
  --color-danger: #D65F66;
  --color-danger-soft: #FFF0F0;
  --color-purple: #8973D5;
  --color-purple-soft: #F2EEFC;

  /* 6. Graph Semantic Colors */
  --graph-node-fill: #FFFFFF;
  --graph-node-border: #D9DEE7;
  --graph-edge: #BFC7D4;
  --graph-edge-muted: #DCE1E9;
  --graph-selected: #526BE8;
  --graph-root-change: #E87942;
  --graph-root-change-soft: #FFF5E8;
  --graph-dependent: #269B79;
  --graph-dependent-soft: #EAF6F1;

  /* 7. Typography Families */
  --font-ui: "Geist", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  --font-mono: "Geist Mono", "JetBrains Mono", "SFMono-Regular", Menlo, Monaco, Consolas, monospace;

  /* 8. Spacing Scale */
  --space-1: 4px;
  --space-2: 8px;
  --space-3: 12px;
  --space-4: 16px;
  --space-5: 20px;
  --space-6: 24px;
  --space-8: 32px;

  /* 9. Radii */
  --radius-sm: 5px;
  --radius-md: 8px;
  --radius-lg: 10px;
  --radius-xl: 12px;
  --radius-pill: 9999px;

  /* 10. Elevations & Shadows */
  --shadow-popover: 0 4px 16px rgba(28, 39, 60, 0.08), 0 1px 3px rgba(28, 39, 60, 0.05);
  --shadow-drawer: 0 -4px 18px rgba(28, 39, 60, 0.06);

  /* 11. Motion & Transitions */
  --duration-fast: 120ms;
  --duration-normal: 180ms;
  --duration-slow: 240ms;
  --ease-standard: cubic-bezier(0.2, 0, 0, 1);
}
```

---

## 4. Graph Visual Specification & Layered Styling Model

To prevent state precedence from destructively erasing overlapping semantic states (e.g. a selected file that is also an impacted dependent), graph styling uses a **non-destructive layered styling model**:

### 4.1 Layered Node Styling Rules

```
┌────────────────────────────────────────────────────────┐
│ [Layer 1] Outer Selection Ring: 2px #526BE8 (if selected)│
│  ┌──────────────────────────────────────────────────┐  │
│  │ [Layer 2] Node Border:                            │  │
│  │   - Root Change: 2px #E87942 (orange)             │  │
│  │   - Direct Dependent: 2px #269B79 (teal)          │  │
│  │   - Default / Hover: 1px #D9DEE7 / #D7DCE5        │  │
│  │  ┌──────────────────────────────────────────────┐ │  │
│  │  │ [Layer 3] Node Background:                   │ │  │
│  │  │   - Root Change: #FFF5E8 (soft orange)       │ │  │
│  │  │   - Direct Dependent: #EAF6F1 (soft teal)    │ │  │
│  │  │   - Hover: #F1F3F6                           │ │  │
│  │  │   - Default: #FFFFFF                         │ │  │
│  │  │  ┌────────────────────────────────────────┐  │ │  │
│  │  │  │ [Layer 4] Content:                     │  │ │  │
│  │  │  │  TS  TopBar.tsx                        │  │ │  │
│  │  │  └────────────────────────────────────────┘  │ │  │
│  │  └──────────────────────────────────────────────┘ │  │
│  └──────────────────────────────────────────────────┘  │
└────────────────────────────────────────────────────────┘
```

1. **Root Change Node**: Orange fill (`#FFF5E8`), 2px orange border (`#E87942`), bold filename. Highest semantic visual priority.
2. **Selected Node**: Blue selection ring/outline (`2px solid #526BE8` with `outline-offset: 2px`). Can overlay on top of default, root-change, or dependent nodes without removing their border colors.
3. **Direct Dependent Node**: Teal border (`2px solid #269B79`), soft teal fill (`#EAF6F1`).
4. **Impact Highlighted Node**: Visual breadcrumb badge indicating relationship depth (`d=1`, `d=2`).
5. **Hover Node**: Neutral tinted background (`#F1F3F6`), border darkened to `#D7DCE5`.
6. **Default Node**: Compact white card (`110–150px` width × `34px` height, `7px` radius, `1px solid #D9DEE7`, `#FFFFFF` fill).

### 4.2 Consistent Directional Semantics
- **Edge Directionality**: If `File A` imports `File B`, the directional edge points from `A` to `B` (`A → B`).
  - Source: Importing file (`A`)
  - Target: Imported dependency (`B`)
  - Arrow: Directional triangle arrowhead at target (`B`).
- **Edge Types & Styles**:
  - Regular Import: Neutral grey (`#BFC7D4`, 1.5px solid).
  - Selected File Outgoing Dependency: Restrained blue (`#526BE8`, 2px solid).
  - Selected File Incoming Dependent: Teal (`#269B79`, 2px solid).
  - Impact Traversal Path: Burnt orange (`#E87942`, 2.5px solid).
  - Cross-Package / Re-export: Dashed neutral grey (conditional on `isReExport` or `monorepo_workspace` metadata).

---

## 5. Metric Definitions & Data Contracts

To prevent displaying three metrics that measure the same thing, the inspector and analysis drawer strictly follow these distinct definitions:

| Metric Name | Exact Definition | Data Source |
| :--- | :--- | :--- |
| **Imports** | Total number of `import` declarations found in the file's AST source. | `file.imports.length` |
| **Dependencies** | Number of *successfully resolved outgoing file relationships* within the repository/monorepo. | `file.dependencies.length` |
| **Dependents** | Number of *incoming relationships* from other files in the workspace (files that import this file). | Count of edges where `edge.target === file.path` |
| **Total Degree Centrality** | Sum of in-degree (dependents) + out-degree (dependencies) used to rank central hubs. | Count of edges connected to file in `analysis.graph.edges` |
| **Orphan Files** | Files with exactly zero incoming and zero outgoing relationships (`totalDegree === 0`). | Files not present as source or target in `analysis.graph.edges` |
| **Language Distribution** | Exact count of source files per language/extension. Percentages calculated strictly from `(count / totalFiles) * 100`. | `analysis.summary?.languages` or derived from `analysis.files` |

---

## 6. Component Sizing & Layout Geometry

```
┌─────────────────────────────────────────────────────────────────────────────────────────┐
│ TopBar: 56px fixed height (Left 30% | Center 40% max 440px | Right 30%)                 │
├─────────────────────┬───────────────────────────────────────────┬───────────────────────┤
│ Repository Explorer │ Center Graph Canvas                       │ File Inspector        │
│ 264px default       │ 1fr flexible                              │ 328px default         │
│ (220px min / 360px) │ 20px dot grid (#EDF0F4 on #FAFBFC)        │ (280px min / 420px)   │
│                     │ Floating zoom controls bottom-right       │ 2-col metric grid     │
│                     │                                           │ (68–76px card height) │
├─────────────────────┴───────────────────────────────────────────┴───────────────────────┤
│ Analysis Drawer: 40px collapsed | clamp(240px, 35vh, 420px) expanded                    │
└─────────────────────────────────────────────────────────────────────────────────────────┘
```

---

## 7. Command Palette Registry (Phase 6 Specification)

The command palette strictly registers commands that correspond to live, existing workspace functionality:

| Category | Command Title | Shortcut | Action Dispatched |
| :--- | :--- | :---: | :--- |
| **Navigation** | Open Repository Explorer | `Alt + 1` | `setIsSidebarOpen(true)` |
| **Navigation** | Toggle Inspector Rail | `Alt + 2` | `setIsInspectorOpen(v => !v)` |
| **Navigation** | Open Architectural Guide | — | `setIsAboutOpen(true)` |
| **Search** | Find File by Name or Path | `⌘ P` | Opens palette in `"files"` filter mode |
| **Search** | Find AST Symbol | — | Focuses symbol query in palette |
| **Graph** | Fit Graph to Screen | — | Calls `cy.fit(undefined, 40)` |
| **Graph** | Rearrange (Hierarchical Dagre) | — | Sets active layout to `"dagre"` |
| **Graph** | Rearrange (Concentric Degree) | — | Sets active layout to `"concentric"` |
| **Graph** | Rearrange (Force-directed COSE)| — | Sets active layout to `"cose"` |
| **Analysis** | Analyze Selected File Impact | — | Triggers `analyzeChangeImpact` on current file |
| **Workspace**| Rescan Current Repository | — | Triggers `performAnalysis(repositoryPath)` |
| **Workspace**| Expand Analysis Drawer | — | Expands bottom drawer |
