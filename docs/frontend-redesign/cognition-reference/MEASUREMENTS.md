# Cognition.com Reference Measurements

Captured from live `https://cognition.com/` and `https://cognition.com/blog` on 2026-12-03.
Source CSS bundles inspected: `/_next/static/immutable/chunks/1n85ztgw0iqwz.css` and `/_next/static/immutable/chunks/0uc-8vd5dvqd2.css`.

## Screenshots
- [home-1440-top.png](file:///c:/D_Folder/New%20folder%20(2)/RepoGraph/docs/frontend-redesign/cognition-reference/home-1440-top.png) — Homepage 1440×900 (hero + nav + section 01/02)
- [home-1440-mid.png](file:///c:/D_Folder/New%20folder%20(2)/RepoGraph/docs/frontend-redesign/cognition-reference/home-1440-mid.png) — Homepage 1440×900 (FrontierCode 2.0 leaderboard table)
- [home-1440-bottom.png](file:///c:/D_Folder/New%20folder%20(2)/RepoGraph/docs/frontend-redesign/cognition-reference/home-1440-bottom.png) — Homepage 1440×900 (Join the team, Articles, Footer)
- [home-1024.png](file:///c:/D_Folder/New%20folder%20(2)/RepoGraph/docs/frontend-redesign/cognition-reference/home-1024.png) — Homepage 1024×900
- [home-768.png](file:///c:/D_Folder/New%20folder%20(2)/RepoGraph/docs/frontend-redesign/cognition-reference/home-768.png) — Homepage 768×1024
- [home-390.png](file:///c:/D_Folder/New%20folder%20(2)/RepoGraph/docs/frontend-redesign/cognition-reference/home-390.png) — Homepage 390×844
- [blog-1440.png](file:///c:/D_Folder/New%20folder%20(2)/RepoGraph/docs/frontend-redesign/cognition-reference/blog-1440.png) — Inner `/blog` page 1440×900 (dated rows `YYYY.MM.DD` with hairlines)

## Exact Measured Values

### 1. Colors
| Token / Element | Value | Notes |
|---|---|---|
| `--color-background` (`body`) | `#f7f6f5` | Warm off-white / stone paper |
| `--color-surface` | `#ffffff` | Surface token |
| `--color-surface-alt` | `#f2f5fa` | Alternate surface token |
| Section 02 logo grid | `rgba(32, 32, 32, 0.02)` (`#20202005`) | Subtle tint block |
| `--color-text-primary` | `#000000` | Headings, nav, primary text |
| `--color-button` | `#191919` | Primary button fill |
| `--color-text-secondary` | `rgba(25, 25, 25, 0.56)` (`#1919198f`) | Secondary/muted text, indices, dates |
| `--color-accent` | `#2200ff` (`#20f`) | Active nav, links, hover states, `::selection` |
| `--color-border` | `rgba(0, 0, 0, 0.06)` (`#0000000f`) | 1px hairline dividers, table outer border |
| Table row divider | `rgba(0, 0, 0, 0.036)` (`border-border/60`) | `1px solid` between `<tr>` |
| Outline button border | `#000000` | `1px solid #000` |

### 2. Typography
Fonts loaded via `@font-face`:
- `--font-heading`: `nbInternational` (400, 500, 700)
- `--font-body`: `stkBureauSerif` (400, 600)
- `--font-geist-mono`: `GeistMono` (variable 100–900)

| Element | Font Family | Size | Weight | Line Height | Letter Spacing |
|---|---|---|---|---|---|
| Hero `h1` | `--font-heading` | `24px` (`<768`) / `36px` (`>=768`) | `400` | `1.2` / `1.1` | `-0.02em` |
| Section `h2` | `--font-heading` | `18px` / `20px` | `400` | `1.3` | `-0.01em` |
| Subheading `h4` | `--font-heading` | `15px` | `500` | — | `normal` |
| Body `<p>` | `--font-body` (serif) | `15px` | `400` | `1.5` | `0em` |
| Nav links | `--font-heading` | `15px` | `400` | `1.3` | `normal` |
| Section index (`01`–`04`) | `--font-body` | `10px` | `400` | `1.5` | `normal` |
| `/blog` date stamps (`2026.11.24`) | `--font-mono` (`GeistMono`) | `12px` | `400` | `1.3` | `-0.12px` |
| Table (`table` / `td`) | `--font-heading` | `13px` | `400` | `py-2` (`36px` row) | `normal` |
| Buttons | `--font-heading` | `15px` | `400` | `1.3` | `normal` |

### 3. Buttons
- **Primary (`Try Devin`):** `height: 32px`, `padding: 0 10px 1px`, `border-radius: 0px`, `border: 0`, `background: #191919`, `color: #f7f6f5`, hover `opacity: 0.8`.
- **Secondary outline (`Download apps`):** `height: 32px`, `padding: 0 10px 1px`, `border-radius: 0px`, `border: 1px solid #000`, `background: transparent`, `color: #000`, hover `background: #000; color: #f7f6f5`.
- **Nav action (`Devin`):** `height: 28px`, `padding: 0 8px 1px`, `border-radius: 0px`, `border: 1px solid #000`.

### 4. Layout, Shadows, Motion & Dark Mode
- **Container:** `max-width: 1440px`, side padding `20px` (`<768px`) / `64px` (`>=768px`).
- **Grid:** 15-column `.content-grid` (`>=768px`) with 1px hairline vertical gridlines and small corner tick marks.
- **Shadows / Blurs:** None on homepage nav or cards (`0` shadow/blur elements).
- **Transitions:** `0.25s cubic-bezier(0.4, 0, 0.2, 1)` default; `--ease-out-expo: cubic-bezier(0.19, 1, 0.22, 1)`.
- **Dark mode:** None on `cognition.com` (0 dark-mode rules).
