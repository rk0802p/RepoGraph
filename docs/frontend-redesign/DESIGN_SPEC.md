# RepoGraph — Authoritative Frontend Design & Engineering Specification

**Document:** `docs/frontend-redesign/DESIGN_SPEC.md`  
**Theme:** Editorial Precision (inspired by `https://cognition.com/`)  
**Date:** December 2026  
**Status:** Authoritative Specification — Supersedes Soft Precision (Linear × Vercel × Raycast)

---

## 1. Design Direction & Supersedence Statement

> [!IMPORTANT]
> **Design Supersedence**: The **Editorial Precision** design system (modeled on the measured visual language of `https://cognition.com/`) **strictly supersedes** the earlier **Soft Precision (Linear × Vercel × Raycast)** direction (`#F6F7F9`, `#526BE8`, rounded cards).
> - **Light Mode Canvas:** Warm stone `#F7F6F5` with pure white `#FFFFFF` panels and hairline dividers (`rgba(0, 0, 0, 0.08)`).
> - **Dark Mode Canvas:** Warm obsidian `#111110` with `#161615` panels and `rgba(255, 255, 255, 0.09)` hairlines.
> - **Primary Interactive Accent:** Electric cobalt `#2200FF` (light) / `#6E7BFF` (dark, WCAG AA accessible).
> - **Primary Action Buttons:** Solid ink `#191919` with `#F7F6F5` text (`#F7F6F5` / `#111110` in dark mode), sharp `0px` corners.
> - **Semantic Impact Color:** Editorial vermilion `#D9531E` (light) / `#F0784A` (dark), strictly reserved for change-impact root nodes and propagation paths.

---

## 2. Typography & Font Substitutions

| Role | Font Family | Google Fonts / Source | Usage |
| :--- | :--- | :--- | :--- |
| **UI & Headings** (`--font-ui`) | `Geist`, `Inter` | Google Fonts (substitutes proprietary `nbInternational`) | Navigation, buttons, headings (`-0.02em` tracking), tables, file tree |
| **Monospace** (`--font-mono`) | `Geist Mono` | Google Fonts (matches Cognition's `GeistMono`) | File paths, AST symbols, section indices (`01`, `02`), `YYYY.MM.DD` dates, metrics |
| **Editorial Serif** (`--font-serif`) | `Newsreader` | Google Fonts (substitutes proprietary `stkBureauSerif`) | Empty-state lead copy and editorial descriptions in modals |

---

## 3. Geometry, Borders, Shadows & Motion

- **Border Radius:** Sharp `0px` (`--radius-xs` through `--radius-xl: 0px`) across buttons, inputs, tables, graph nodes, cards, badges, and modals. Only tiny status dots use `50%`.
- **Dividers:** `1px solid var(--color-border)` hairlines replace elevated card boxes.
- **Shadows:** Flat by default (`--shadow-xs: none`, `--shadow-sm: none`); floating overlays (Command Palette, repo dropdown, loading card) pair a `1px solid var(--color-border-strong)` border with subtle elevation.
- **Motion:** `150ms` fast / `250ms` standard (`cubic-bezier(0.4, 0, 0.2, 1)`), `--ease-out-expo: cubic-bezier(0.19, 1, 0.22, 1)`. Global `@media (prefers-reduced-motion: reduce)` disables animations/transitions.

---

## 4. Cognition Motifs Applied to RepoGraph

| Cognition Motif | RepoGraph Implementation |
| :--- | :--- |
| **Numbered Sections (`01`, `02`...)** | Mono index numerals on Explorer Insights (`01`–`03`), Inspector sections (`01`, `02`), and mobile menu groups |
| **FrontierCode Leaderboard Table** | `AnalysisDrawer` Central Hubs table with `01`..`10` rank column, file name, path, degree metrics, and hairline row dividers |
| **Dated Rows (`YYYY.MM.DD`)** | Saved impact reports in `InspectorPanel` format timestamps as `YYYY.MM.DD` |
| **Sharp `0px` Ink & Outline Buttons** | `.btn-primary` (`#191919` / `#F7F6F5`), `.btn-secondary` (`1px solid` outline inverting on hover) |
| **Minimal Text Nav & Mobile Menu/Close** | `TopBar` sits on `#F7F6F5` with hairline bottom border; `<=768px` collapses overflow actions into a full-screen `Menu` / `Close` overlay |
| **Graph Nodes & Export** | Cytoscape nodes use `shape: "rectangle"` (`0px` corners), `GRAPH_PALETTES` shares `canvasBg` (`#F7F6F5` / `#111110`) with `graphExport.ts` and `DependencyAtlas.tsx` |

---

## 5. Reference Artifacts

- [MEASUREMENTS.md](file:///c:/D_Folder/New%20folder%20(2)/RepoGraph/docs/frontend-redesign/cognition-reference/MEASUREMENTS.md) — Exact CSS measurements from `https://cognition.com/`
- [COGNITION_DESIGN_BRIEF.md](file:///c:/D_Folder/New%20folder%20(2)/RepoGraph/docs/frontend-redesign/COGNITION_DESIGN_BRIEF.md) — Design brief and token mapping
- `docs/frontend-redesign/before/` — Pre-redesign baseline screenshots
- `docs/frontend-redesign/after/` — Post-redesign verification screenshots (light, dark, tablet, mobile)
