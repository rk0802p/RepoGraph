# RepoGraph × Cognition Design Brief

This brief translates the measured visual language of `https://cognition.com/` (`MEASUREMENTS.md`) into RepoGraph's dense three-panel developer workbench, superseding the previous "Soft Precision (Linear × Vercel × Raycast)" direction.

## 1. Typography & Font Substitutions

`cognition.com` pairs `nbInternational` (proprietary neo-grotesque), `stkBureauSerif` (proprietary editorial serif), and `GeistMono`. Since `nbInternational` and `stkBureauSerif` are proprietary, we substitute freely licensed Google Fonts:

- **`--font-ui` (UI, headings, nav, tables, buttons):** `"Geist", "Inter", -apple-system, BlinkMacSystemFont, sans-serif` — clean neo-grotesque with tight `-0.02em` / `-0.01em` heading tracking.
- **`--font-mono` (paths, symbols, section indices, dates, metrics):** `"Geist Mono", ui-monospace, SFMono-Regular, Menlo, monospace` — matches Cognition's `GeistMono`.
- **`--font-serif` (editorial prose in About modal & empty-state lead copy):** `"Newsreader", Georgia, serif` — editorial serif counterpart to `stkBureauSerif`. Dense interactive UI (tree rows, inspector lists, tables, controls) stays in `--font-ui` and `--font-mono` for crisp legibility.

### Type Scale
- **Display / Modal Hero (`h1`):** `24px–28px`, weight `400`, line-height `1.15`, tracking `-0.02em`
- **Section Heading (`h2`):** `16px–18px`, weight `400`–`500`, line-height `1.3`, tracking `-0.01em`
- **Panel / Card Title (`h3`/`h4`):** `13px–14px`, weight `500`, tracking `-0.01em`
- **Body / UI Default:** `13px`, weight `400`, line-height `1.45`
- **Compact / Table / Tree Row:** `12px–13px`, weight `400`, line-height `1.35`
- **Mono Index / Date / Micro Label:** `10px–11px`, `--font-mono`, `rgba(25, 25, 25, 0.56)` (light) / `rgba(247, 246, 245, 0.62)` (dark)

## 2. Color Palette (Light & Dark)

| Role | Light Mode | Dark Mode (Faithful Counterpart) |
|---|---|---|
| App Canvas (`--color-app`) | `#F7F6F5` (Cognition warm stone) | `#111110` (warm obsidian) |
| Panel Surface (`--color-panel`) | `#FFFFFF` | `#161615` |
| Secondary Surface (`--color-panel-secondary`) | `#F2F1EF` | `#1B1B1A` |
| Hover Surface (`--color-surface-hover`) | `#ECEBE9` | `#222220` |
| Active Surface (`--color-surface-active`) | `#E5E3E0` | `#2A2A27` |
| Sunken Surface (`--color-surface-sunken`) | `#EFEFED` | `#0C0C0B` |
| Text Primary (`--color-text-primary`) | `#000000` / `#191919` | `#F7F6F5` |
| Text Secondary (`--color-text-secondary`) | `rgba(25, 25, 25, 0.56)` | `rgba(247, 246, 245, 0.62)` |
| Text Muted (`--color-text-muted`) | `rgba(25, 25, 25, 0.44)` | `rgba(247, 246, 245, 0.44)` |
| Border Hairline (`--color-border`) | `rgba(0, 0, 0, 0.08)` | `rgba(255, 255, 255, 0.09)` |
| Border Strong (`--color-border-strong`) | `rgba(0, 0, 0, 0.18)` | `rgba(255, 255, 255, 0.20)` |
| Accent (`--color-accent`) | `#2200FF` (Cognition cobalt) | `#6E7BFF` (AA-accessible cobalt on `#111110`) |
| Impact / Changed Root (`--color-impact`) | `#D9531E` (editorial vermilion) | `#F0784A` |
| Success / Dependent (`--color-success`) | `#1A7F5A` | `#34B891` |
| Warning (`--color-warning`) | `#B4690E` | `#E8A64E` |
| Danger (`--color-danger`) | `#C93B3B` | `#EB7279` |

*Dark mode rationale:* `cognition.com` has no dark mode. We invert `#F7F6F5` warm stone into `#111110` warm obsidian with `#F7F6F5` ink, and shift `#2200FF` to `#6E7BFF` so links, focus rings, and active indicators exceed WCAG AA 4.5:1 contrast on dark surfaces.

## 3. Shape, Borders, Shadows & Motion

- **Radii:** Sharp `0px` (`--radius-xs` through `--radius-xl: 0px`). Only status dots/indicators use `9999px`.
- **Borders:** `1px solid var(--color-border)` hairline dividers replace rounded card boxes.
- **Shadows:** Flat by default (`--shadow-xs` / `--shadow-sm: none`). Floating overlays (Command Palette, dropdowns, modals) use a crisp `1px solid var(--color-border-strong)` border with minimal elevation (`0 8px 24px rgba(0, 0, 0, 0.08)`).
- **Motion:** `--duration-fast: 150ms`, `--duration-normal: 250ms`, `--ease-standard: cubic-bezier(0.4, 0, 0.2, 1)`, `--ease-out-expo: cubic-bezier(0.19, 1, 0.22, 1)`. All transitions respect `prefers-reduced-motion: reduce`.

## 4. Button & Table Specs

- **Primary Button:** `background: #191919`, `color: #F7F6F5` (dark: `#F7F6F5` / `#111110`), `border-radius: 0px`, `height: 30px–32px`, `padding: 0 12px`, hover `opacity: 0.85`.
- **Secondary Outline Button:** `background: transparent`, `border: 1px solid var(--color-text-primary)`, `color: var(--color-text-primary)`, `border-radius: 0px`, hover inverts to solid ink fill with `#F7F6F5` text.
- **Ghost / Toolbar Button:** `border-radius: 0px`, `1px solid transparent`, hover `background: var(--color-surface-hover)` or `color: var(--color-accent)`.
- **Leaderboard / Ranked Table:** `border: 1px solid var(--color-border)`, `border-collapse: collapse`, `13px` `--font-ui`, row dividers `1px solid var(--color-border-subtle)`, rank numeral muted in `--font-mono`, secondary label muted, right-aligned percentage/metric.

## 5. Cognition Motif Mapping for RepoGraph

| Cognition Motif | RepoGraph Application |
|---|---|
| Numbered sections (`01`, `02`...) | Small `--font-mono` `10px–11px` index numerals (`01`, `02`, `03`...) on Explorer Insights, Inspector sections, Drawer views, and About modal with hairline dividers |
| FrontierCode ranked table | Central Hubs table in `AnalysisDrawer` & `InspectorPanel`: mono rank, module name, secondary tag/package, right-aligned degree/score + subtle bar |
| Dated `/blog` rows (`2026.11.24`) | Saved impact reports & scan history: `YYYY.MM.DD` mono date, title, hairline between rows |
| Sharp `0px` ink & outline buttons | Primary CTAs (`Trace Change Impact`, `Analyze`) use `#191919` solid ink; secondary actions (`Export`, `Download`, `Devin`-style nav CTA) use `1px solid` outline that inverts on hover |
| Minimal text nav + mobile Menu/Close | `TopBar` becomes flat `#F7F6F5` / `#FFFFFF` with hairline bottom border, text-forward controls, quiet wordmark; narrow screens collapse overflow into a Menu/Close overlay |
| Hairline structural grid | Three-panel workspace separated by `1px solid var(--color-border)` hairlines instead of floating rounded cards |
