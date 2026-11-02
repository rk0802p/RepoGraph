# RepoGraph 2.0 — Current Frontend Architecture Audit

**Document:** `docs/frontend-redesign/CURRENT_ARCHITECTURE.md`  
**Phase:** Phase 0 — Audit and Baseline (Revised)  
**Workspace:** `apps/web` (RepoGraph Monorepo)  
**Date:** November 2026  
**Status:** Audit Completed / Baseline Established & Verified

---

## 1. System Overview & Monorepo Context

RepoGraph is a semantic code dependency and change-impact exploration platform structured as a TypeScript monorepo with `npm` workspaces:

```
RepoGraph/
├── apps/
│   └── web/                   # Vite + React 19 SPA frontend (target of redesign)
├── services/
│   ├── api/                   # Express REST API, repository scanner, AST parser
│   └── worker/                # Background queue worker
├── packages/
│   ├── parser/                # Tree-sitter multi-language AST extraction
│   ├── dependency-graph/      # In-memory dependency graph & BFS impact traversal
│   └── shared-types/          # Domain interfaces, API schemas, relation types
└── qa-artifacts/              # Visual QA evidence and test checkpoints
```

### 1.1 Technical Stack & Dependencies (Frontend)

| Category | Technology | Version | Verified Status | Notes |
| :--- | :--- | :--- | :---: | :--- |
| **Framework** | React / React DOM | `^19.0.0` | Active | React 19 concurrent root |
| **Bundler** | Vite | `^6.0.7` | Active | Fast HMR dev server with manual rollup chunking |
| **Language** | TypeScript | `^5.7.3` | Active | Strict type checking (`tsc -b`) |
| **Graph Engine** | Cytoscape.js | `^3.34.4` | Active | Direct DOM canvas dependency graph renderer |
| **Graph Layout** | Cytoscape-Dagre | `^4.0.1` | Active | Directed acyclic hierarchical graph layout algorithm |
| **Command Palette**| `cmdk` | `^1.1.1` | Active | Installed; deferred to Polish Phase (Phase 7) |
| **Icons** | `lucide-react` | `^1.66.0` | Active | Lightweight SVG outline icon set |
| **Linter / Test** | Oxlint / Node Test Runner | `oxlint` / `tsx` | Active | 76 automated tests passing across monorepo |

### 1.2 Bundle Chunking Architecture

Configured in `apps/web/vite.config.ts`:
- `vendor`: `react`, `react-dom` (~12.5 kB, gzip: 4.4 kB)
- `graph`: `cytoscape`, `cytoscape-dagre` (~490 kB, gzip: 158.5 kB)
- `index`: Application logic, Lucide icons, `cmdk` (~353 kB, gzip: 106.2 kB)
- `index.css`: Stylesheet bundle (~40 kB, gzip: 6.7 kB)

---

## 2. Verified API Contracts & Network Layer

The frontend API client lives in `apps/web/src/api.ts` and communicates with `services/api`. All contracts below have been verified directly against route implementations in `services/api/src/routes/`:

### 2.1 Route Inventory

| Endpoint | Method | Authority File | Request Body / Query | Success Response Shape | Error Format |
| :--- | :---: | :--- | :--- | :--- | :--- |
| `/api/health` | `GET` | `routes/health.ts:5` | None | `{ status: string, service: string, timestamp: string }` | Status 500 `{ error: string }` |
| `/api/repositories` | `GET` | `routes/repositories.ts:58` | None | `{ repositories: RepositoryItem[], total: number }` | Status 500 `{ error: string }` |
| `/api/repositories/scan` | `POST` | `routes/repositories.ts:125`| `{ path: string }` | `{ repository: string, totalFiles: number, files: ScannedFile[] }` | Status 400/403/404 `{ error: string }` |
| `/api/repositories/analyze` | `POST` | `routes/repositories.ts:149`| `{ path: string }` | `RepositoryAnalysis` (files, symbols, resolvedImports, graph) | Status 400/403/404 `{ error: string }` |
| `/api/repositories/impact` | `POST` | `routes/repositories.ts:177`| `{ path: string, file: string }` | `ChangeImpactReport` (impactedFiles, chains, distances) | Status 400/403/404 `{ error: string }` |
| `/api/repositories/:id/file` | `GET` | `routes/repositories.ts:375`| Query: `?path=...` | `FileContentResponse` (content, lines, sizeBytes, extension) | Status 400/403/404/413 `{ error: string }` |
| `/api/repositories/:id/impact-analysis` | `POST` | `routes/analysis.ts:188` | `{ changedFiles: string[] }` | Revision-level impact with candidate tests & affected routes | Status 400/404 `{ error: string }` |

### 2.2 Critical Clarification on Impact Endpoints
RepoGraph contains two distinct impact analysis mechanisms:
1. **Lightweight Interactive Traversal (`POST /api/repositories/impact`)**:
   - Implemented in `services/api/src/routes/repositories.ts:177`.
   - Used directly by `apps/web/src/api.ts` via `analyzeChangeImpact(repositoryPath, filePath)`.
   - Takes `{ path: string, file: string }`.
   - Runs in-memory reverse BFS on the analyzed dependency graph.
   - Returns actual observed dependents, dependency chains, and distance metrics.
2. **Revision-Level Batch Analysis (`POST /api/repositories/:id/impact-analysis`)**:
   - Implemented in `services/api/src/routes/analysis.ts:188`.
   - Used for full commit revision diffing with database persistence, test suite mapping, and route analysis.
   - Not used for the single-file canvas change impact workflow.

### 2.3 Safe Error Handling Specification
Raw filesystem error messages (e.g. `ENOENT: no such file or directory, stat 'D:\...'`) and stack traces must never be exposed directly to users. The frontend client maps status codes to human-readable messages:
- `400`: "Invalid repository path or file request."
- `403`: "Access denied: requested path is outside the repository workspace."
- `404`: "File or directory not found in the workspace."
- `413`: "File exceeds the 5MB preview limit."
- `500`: "Analysis service error. Please try again."

---

## 3. Data Flow & State Ownership

### 3.1 State Ownership Architecture

```
App.tsx (Root State Coordinator)
│
├── Workspace State:
│   ├── repositoryPath: string ("RepoGraph")
│   ├── availableRepos: RepositoryItem[]
│   ├── analysis: RepositoryAnalysis | null
│   ├── selectedFile: AnalyzedFile | null
│   ├── isSidebarOpen: boolean (Alt+1)
│   └── isInspectorOpen: boolean (Alt+2)
│
├── Phase 1 Scope (Design System & Shell):
│   ├── TopBar state (repo popover visibility, custom input)
│   └── Shell layout grid dimensions & panel toggle transitions
│
├── Phase 2 Scope (Repository Explorer):
│   ├── Tree expansion state (expandedFolders: Set<string>)
│   ├── Filter text & search query
│   └── Active explorer tab ("WORKSPACE" vs "INSIGHTS")
│
├── Phase 3 & 5 Scope (Graph & Impact - Deferred):
│   ├── Cytoscape Core instance (cyRef)
│   ├── activeLayout ("dagre" | "concentric" | "cose")
│   ├── impactReport: ChangeImpactReport | null
│   └── impactLoading: boolean
│
└── Phase 4 Scope (Inspector & Drawer - Deferred):
    ├── inspectorTab ("overview" | "symbols" | "dependencies" | "dependents")
    ├── isSourceModalOpen: boolean
    ├── drawerTab ("overview" | "impact" | "scan-log")
    └── isDrawerOpen: boolean (responsive clamp)
```

---

## 4. Current Styling Architecture & Technical Debt

### 4.1 Token Supersedence
- The earlier **Code Atlas** design (warm ivory `#FAF7F2`, forest green `#1B4D3E`, terracotta `#C85A32`) is **completely superseded** by the **Soft Precision** design system.
- Primary application surfaces: `#F6F7F9` (cool neutral grey-white) and `#FFFFFF` (pure white panels).
- Primary accent: `#526BE8` (restrained blue).
- Burnt orange (`#E87942`) is strictly reserved as a semantic impact color, never as a primary UI accent.

### 4.2 Stylesheet Structure
- `apps/web/src/styles/tokens.css`: Source of truth for all CSS custom properties.
- `apps/web/src/index.css`: Global baseline, font declarations (Geist Sans, Geist Mono), box-sizing reset, full-height viewport container.
- `apps/web/src/App.css`: Component styling. Currently monolithic (~2,387 lines); will be structured into clean, modular sections starting with Phase 1 primitives and shell grid.

---

## 5. Audit Conclusion & Baseline Sign-Off

- **Automated Tests**: **76/76 passing** (71 API + 5 frontend).
- **Production Build**: Successful across all workspaces in 5.17s.
- **Visual Baseline**: 21 visual checkpoints archived in `qa-artifacts/` documenting all states.
- **Git State**: Clean working tree on `main` ahead of origin by 1 commit.
