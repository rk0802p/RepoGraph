# RepoGraph

> **Semantic Code Dependency & Change-Impact Explorer**

[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-blue.svg)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19-61dafb.svg)](https://react.dev/)
[![Express](https://img.shields.io/badge/Express-4.21-lightgrey.svg)](https://expressjs.com/)
[![Tree--sitter](https://img.shields.io/badge/Parser-Tree--sitter-green.svg)](https://tree-sitter.github.io/)
[![Cytoscape.js](https://img.shields.io/badge/Visualization-Cytoscape.js-orange.svg)](https://js.cytoscape.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16%20%2B%20pgvector-336791.svg)](https://github.com/pgvector/pgvector)
[![Docker](https://img.shields.io/badge/Docker-Compose-2496ED.svg)](https://www.docker.com/)

**RepoGraph** is an open-source developer tool that turns an unfamiliar codebase into an explorable map of its structure, behavior, and relationships. It combines **Tree-sitter AST static code analysis**, **interactive dependency graphs**, **code search**, and **change-impact analysis** to help engineers understand how a repository works and estimate what could break when code changes.

---

## 1. Core Value Proposition

- **Understand:** Discover how modules, functions, classes, and tests fit together across frontend and backend boundaries.
- **Search:** Query symbols, functions, and file paths with relevance scoring and live source code snippets.
- **Trace:** Follow dependency, call, and import chains across your repository.
- **Assess (Signature Feature):** Analyze a changed file or Git diff to identify directly affected dependents, transitive reach, and candidate test suites.
- **Explain:** Ask architecture questions and receive answers citing exact files, symbols, and lines of code.
- **Verify:** Separate statically observed facts (`Observed`), high-probability dependencies (`Likely`), and inferred connections (`Uncertain`).

---

## 2. System Architecture

```text
                                 +-----------------------------+
                                 |  React 19 + TypeScript Web  |
                                 |  Workspace (apps/web)       |
                                 |  - Cytoscape.js + Dagre     |
                                 |  - Change-Impact Visualizer |
                                 +--------------+--------------+
                                                |
                                                | HTTP / REST (Vite Proxy)
                                                v
                                 +-----------------------------+
                                 |    Node.js / Express API    |
                                 |    (services/api)           |
                                 |  - Tree-sitter AST Parser   |
                                 |  - BFS Dependency Traverser |
                                 |  - Modular Express Routes   |
                                 +-------+-------------+-------+
                                         |             |
                     +-------------------+             +------------------+
                     v                                                    v
       +----------------------------+                       +----------------------------+
       |   PostgreSQL 16 + pgvector |                       |       Redis 7 Cache        |
       |  - Repositories & Revisions|                       |  - Background Job Queue    |
       |  - Files & Symbols (AST)   |                       |  - Invalidation Pub/Sub    |
       |  - Edges & Relationships   |                       +--------------+-------------+
       |  - Code Embeddings (HNSW)  |                                      |
       +--------------^-------------+                                      v
                      |                             +------------------------------------+
                      +-----------------------------+  Background Analysis Workers       |
                                                    |  (services/worker)                 |
                                                    |  - High-concurrency embeddings     |
                                                    |  - Heavy batch chunking            |
                                                    +------------------------------------+
```

---

## 3. Monorepo Structure

```text
repograph/
├── apps/
│   └── web/                     # React 19 + TypeScript workstation: RepoGraph: The Code Atlas
│       ├── src/
│       │   ├── components/      # Modular Code Atlas components
│       │   │   ├── layout/      # TopBar (repo switcher, ⌘K search, API status) & AboutModal
│       │   │   ├── explorer/    # RepositoryExplorer & searchable FileTree with language filters
│       │   │   ├── graph/       # DependencyAtlas (Cytoscape + Dagre/Concentric/COSE, zoom, legend)
│       │   │   ├── inspector/   # InspectorPanel (symbols, incoming/outgoing deps, impact report) & SourcePreviewModal
│       │   │   └── drawer/      # AnalysisDrawer (language distribution bar, hubs, impact paths, scan log)
│       │   ├── styles/tokens.css# Warm ivory Code Atlas design system tokens
│       │   ├── App.tsx          # Cohesive workspace coordinator
│       │   ├── App.css          # Editorial layout & responsive styles
│       │   └── api.ts           # Typed API client connecting to backend
│       └── vite.config.ts       # Code-split bundler with API reverse-proxy
├── services/
│   ├── api/                     # Node.js + Express REST API & Code Intelligence
│   │   ├── src/
│   │   │   ├── services/        # Core static analysis & graph services
│   │   │   │   ├── codeParser.ts        # Tree-sitter AST syntax parser
│   │   │   │   ├── repositoryScanner.ts # File discovery & filter engine
│   │   │   │   ├── importResolver.ts    # Path & index import resolution
│   │   │   │   ├── repositoryAnalyzer.ts# Pipeline orchestrator
│   │   │   │   ├── dependencyGraph.ts   # Directed graph construction
│   │   │   │   ├── impactAnalyzer.ts    # Reverse BFS change-impact engine
│   │   │   │   └── workspaceResolver.ts # Multi-root directory discovery
│   │   │   ├── routes/          # Health, repositories, graph, search, analysis
│   │   │   ├── middleware/      # Request logging & error handling
│   │   │   ├── app.ts           # Express application setup
│   │   │   └── index.ts         # Bootstrap & graceful shutdown
│   │   └── tests/               # Unit and integration test suites
│   └── worker/                  # Background worker scaffold
├── packages/
│   └── shared-types/            # Shared TypeScript domain models & API contracts
├── database/
│   └── migrations/              # PostgreSQL + pgvector DDL migrations
│       └── 0001_initial_schema.sql
├── docker-compose.yml           # Local dev infrastructure (PostgreSQL + Redis)
├── package.json                 # Monorepo workspaces & root scripts
├── .env.example                 # Environment configuration template
└── README.md
```

---

## 4. Getting Started

### Prerequisites

- **Node.js** >= 20 (Node 22 LTS recommended)
- **npm** >= 10
- **Docker & Docker Compose** (for PostgreSQL + pgvector & Redis)

### Step 1: Clone and Configure Environment

```bash
git clone https://github.com/your-username/RepoGraph.git
cd RepoGraph

cp .env.example .env
```

### Step 2: Start Infrastructure Services

Start PostgreSQL (with `pgvector`) and Redis:

```bash
docker compose up -d
```

### Step 3: Install Dependencies

```bash
npm install
```

### Step 4: Run Development Servers

```bash
# Terminal 1: Start API Service (port 3000)
npm run dev:api

# Terminal 2: Start Web Application (port 5173)
npm run dev:web
```

Open your browser at **[http://localhost:5173](http://localhost:5173)**.

### Troubleshooting

- **`API request failed: 500` or stuck on `Scanning repository...` in local dev:** The API binds to `127.0.0.1` by default (`HOST=127.0.0.1`), so `http://[::1]:3000` is not listening. `apps/web/vite.config.ts` proxies `/api` to `http://127.0.0.1:3000` (rather than `http://localhost:3000`, which can resolve to `::1` first and return `ECONNREFUSED`). If you override `HOST` or `PORT`, ensure your proxy target matches.
- **Exposing the Vite dev server on your LAN (`DEV_HOST`):** `apps/web/vite.config.ts` defaults `server.host` to `127.0.0.1` (loopback only). To bind to all interfaces (or a specific IP), set `DEV_HOST=0.0.0.0` (e.g. `DEV_HOST=0.0.0.0 npm run dev:web`). Restart `dev:web` after changing `vite.config.ts` or `DEV_HOST`.
- **Stale workspace exports in Vite dev:** After changing workspace exports (e.g. in `packages/shared-types`), run `npm --workspace=web run dev -- --force` (`vite --force`) once if Vite's dependency cache is stale.

---

## 5. API Reference

All 20 routes are mounted under `/api`:

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Service health status, uptime, and serverless mode flag |
| `GET` | `/api/repositories` | List all discovered and registered repositories |
| `POST` | `/api/repositories` | Register a new repository snapshot |
| `POST` | `/api/repositories/scan` | Scan physical directory for supported source files |
| `POST` | `/api/repositories/analyze` | Parse AST & generate dependency graph |
| `POST` | `/api/repositories/clone-analyze` | Clone/fetch a public or authorized GitHub repository and analyze it |
| `POST` | `/api/repositories/impact` | Perform reverse dependency BFS change-impact analysis |
| `GET` | `/api/repositories/:id` | Get repository details and revision statistics |
| `POST` | `/api/repositories/:id/index` | Trigger synchronous repository indexing for a commit/branch |
| `GET` | `/api/repositories/:id/snapshots` | List stored analysis snapshots for a repository |
| `GET` | `/api/repositories/:id/snapshots/:scanId` | Retrieve a specific stored analysis snapshot |
| `GET` | `/api/repositories/:id/file` | Preview safe source code with line counts & containment checks |
| `GET` | `/api/repositories/:id/graph` | Retrieve bounded graph neighborhood for symbol/file |
| `GET` | `/api/repositories/:id/search` | Search symbols, identifiers, and source code on disk |
| `POST` | `/api/repositories/:id/ask` | Evidence-grounded Q&A with verified file/line citations |
| `POST` | `/api/repositories/:id/impact-analysis` | Submit Git diff or file path and retrieve downstream impact report |
| `POST` | `/api/repositories/:id/impact-reports` | Save a `ChangeImpactReport` snapshot for a repository |
| `GET` | `/api/repositories/:id/impact-reports` | List saved impact reports for a repository |
| `GET` | `/api/repositories/:id/diagnostics` | Return circular dependency cycles, orphan modules, and hub centrality metrics |
| `POST` | `/api/repositories/:id/context` | Return a token-budgeted, citation-grounded context pack for AI coding agents |

---

### Known Limitations

- **Go import resolution:**
  - Internal package imports emit file-level edges marked `likely` (`heuristic`), rather than `observed`.
  - Platform-suffixed files (such as `foo_linux.go` and `foo_windows.go`) all receive edges.
  - Only `//go:build ignore` and `// +build ignore` build tags are skipped; other OS/arch build constraints are not evaluated.
  - File-level edges are capped at `50` per import (in sorted path order; exceeding this records a notice in `analysis.limitations`).
- **Python relative imports:**
  - `from .pkg import sub` links to `pkg` (`pkg.py` or `pkg/__init__.py`) only, not `pkg/sub.py`.
  - A name that is both a module and a symbol resolves to the module (`observed`) rather than falling back to `__init__.py`.
- **TypeScript parser parity:**
  - Decorators placed on a separate line between `export` and `class` may produce different symbol start lines or attachment between Tree-sitter (local) and the TypeScript Compiler API fallback (Vercel).

---

## 6. Testing & Quality Verification

Run all 122 unit, integration, security, and parser tests across the monorepo:

```bash
# Run full test suite
npm test

# Run typechecks and production builds
npm run build

# Run linter
npm run lint

# Run empirical performance benchmark
npm run benchmark

# Run self-analysis edge accuracy check (vs. TypeScript compiler resolution)
npm run accuracy

# CLI usage (single-file backward-compatible or multi-file impact)
npm run -s repograph -- impact <file> [repoPath] --format markdown
npm run -s repograph -- impact <file1> <file2> --repo . --format sarif
```

---

### Operational Model (v0.1.0)
- **Default Execution Mode**: RepoGraph operates in high-performance **Direct-on-Disk & In-Memory Mode**. File scanning, Tree-sitter AST extraction, import resolution, and BFS change-impact traversals execute via fast native bindings in the Node API service without requiring an external database to run.
- **Reverse Proxy (`TRUST_PROXY`)**: Defaults to `false` locally and `1` on serverless platforms (e.g. Vercel). Set `TRUST_PROXY=1` in `.env` when deploying behind nginx, Caddy, or a cloud load balancer so rate-limiting uses `X-Forwarded-For` safely.
- **Host Binding (`HOST`)**: Defaults to `127.0.0.1` for local safety. Set `HOST=0.0.0.0` in Docker or VPS deployments so the API listens on the container/host network interface.
- **API & Web Authentication in Production**: `REPOGRAPH_API_KEY` is required when `NODE_ENV=production` (unless `ALLOW_UNAUTHENTICATED_API=true` is explicitly set for internal-only/demo deployments). The React web app (`apps/web`) never embeds `VITE_*` API secrets in the browser bundle; in production, deploy behind a same-origin reverse proxy (e.g., nginx or Vercel edge middleware) that injects `Authorization: Bearer $REPOGRAPH_API_KEY` server-side, or run with `ALLOW_UNAUTHENTICATED_API=true` on a private network.
- **Vercel Demo Environment Variables**:

| Variable | Recommended Value | Reason |
|---|---|---|
| `NODE_ENV` | `production` (auto-set by Vercel) | Enables production validation; Vercel sets this automatically on cloud deployments |
| `ALLOW_UNAUTHENTICATED_API` | `true` | Allows public demo UI without `REPOGRAPH_API_KEY` |
| `TRUST_PROXY` | `1` (auto-default on Vercel) | Uses `X-Forwarded-For` for per-client rate limiting |
| `GITHUB_TOKEN` | *(unset)* | Prevents private-repo token exposure in public demo |
| `ALLOW_SERVER_TOKEN_FOR_ALL` | `false` *(or unset)* | Local-only opt-in to use `GITHUB_TOKEN` without `REPOGRAPH_API_KEY`; ignored on Vercel/serverless |
| `MAX_FILE_COUNT` | `10000` default (`2000` AST cap auto-enforced on Vercel) | Caps tarball/scan files; serverless AST analysis is auto-capped at `2000` files |

#### Deploying to Vercel

- **Required environment variables:** Vercel sets `NODE_ENV=production` automatically for cloud deployments (manual setting is not required). Set either `REPOGRAPH_API_KEY` (recommended for private deployments) or `ALLOW_UNAUTHENTICATED_API=true` (for public demos). When using `ALLOW_UNAUTHENTICATED_API=true`, make sure it is set for the **Production** environment (and **Preview** if used), not only Preview. Without one of those, serverless startup fails with a `[Config Error]`.
- **Redeploy after env changes:** Any environment variable change in the Vercel Dashboard only takes effect after triggering a new deployment (**Deployments → Redeploy**).
- **Deployment Protection:** Enable Vercel Deployment Protection (Vercel Authentication / Password Protection) for private team or preview deployments.
- **Per-instance rate limits:** Without an external store (like Redis), Express rate limiters are tracked in memory per serverless function instance rather than globally across concurrent instances.
- **No `GITHUB_TOKEN`:** Leave `GITHUB_TOKEN` unset on public demos so unauthenticated visitors cannot clone private repositories.
- **Post-deploy checks:**
  1. `GET /api/health` returns HTTP `200` with `"serverless": true`.
  2. The web UI loads without `500` errors (and shows the expected demo/status state).
  3. Running an analysis completes and renders the dependency graph.
  4. Cloning and analyzing a small public GitHub repository (e.g. `https://github.com/expressjs/cors`) succeeds.
- **Enterprise Infrastructure (Blueprint)**: The included PostgreSQL 16 + `pgvector` migration (`0001_initial_schema.sql`) and Redis container services provide the persistence and queueing blueprint for multi-tenant repositories, persistent vector embeddings, and background worker offloading.

---

## 7. Development Roadmap & Implementation Status

- [x] **Monorepo Foundation:** Workspaces configuration (`apps/web`, `services/api`, `packages/shared-types`).
- [x] **Database Schema:** PostgreSQL + pgvector DDL migrations (`repositories`, `files`, `symbols`, `edges`, `code_chunks`, `analyses`).
- [x] **Docker Dev Environment:** Containerized PostgreSQL 16 (`pgvector`) & Redis 7.
- [x] **Shared Types Package:** Canonical TypeScript contracts for domain models & API responses.
- [x] **API Gateway:** Express 4.x REST endpoints with modular routes, request logging, and error handling.
- [x] **Tree-sitter Parser Integration:** AST extraction pipeline for TypeScript, JavaScript, and TSX.
- [x] **Dependency Graph Builder:** Resolution of relative, directory index, and explicit extension imports.
- [x] **Change-Impact Analysis Engine:** Breadth-first search reverse dependency traversal with distance and dependency chain tracking.
- [x] **RepoGraph: The Code Atlas UI:** Polished architectural workspace with warm ivory palette, Newsreader editorial typography, Cytoscape dependency atlas, collapsible file tree, inspector with real source code preview, and bottom analysis drawer.
- [x] **Evidence-Grounded Q&A:** Code-aware retrieval generating answers citing exact file lines and snippets.
- [ ] **Vector Embeddings Pipeline:** pgvector semantic code chunk indexing for natural-language intent search.
- [ ] **Git Diff Engine:** Pull request review bot integration for GitHub Actions.

---

## 8. License

Licensed under the [Apache 2.0 License](LICENSE).
