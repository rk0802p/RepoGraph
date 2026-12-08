import React, { useState, useEffect, useRef } from "react";
import {
  Search,
  GitBranch,
  SlidersHorizontal,
  FolderTree,
  HelpCircle,
  ExternalLink,
  ChevronDown,
  Check,
  RefreshCw,
  Sun,
  Moon,
  Menu,
  X,
  Link2,
} from "lucide-react";
import {
  validateGitHubUrlClient,
  type ApiHealth,
  type RepositoryItem,
} from "../../api";

interface TopBarProps {
  currentRepo: string;
  branchName?: string;
  onSelectRepo: (repo: string) => void;
  availableRepos: RepositoryItem[];
  health: ApiHealth | null;
  apiError: string | null;
  stats?: {
    files: number;
    edges: number;
    symbols: number;
  } | null;
  onOpenAbout: () => void;
  onOpenPalette: (mode?: "all" | "files") => void;
  isSidebarOpen?: boolean;
  onToggleSidebar?: () => void;
  isInspectorOpen?: boolean;
  onToggleInspector?: () => void;
  onRescan?: () => void;
  onCloneGitHubRepo?: (url: string) => Promise<void> | void;
  theme?: "light" | "dark";
  onToggleTheme?: () => void;
  loading?: boolean;
  shareUrl?: string | null;
}

export const TopBar: React.FC<TopBarProps> = ({
  currentRepo,
  branchName,
  onSelectRepo,
  availableRepos,
  health,
  apiError,
  stats,
  onOpenAbout,
  onOpenPalette,
  isSidebarOpen = true,
  onToggleSidebar,
  isInspectorOpen = true,
  onToggleInspector,
  onRescan,
  onCloneGitHubRepo,
  theme = "light",
  onToggleTheme,
  loading = false,
  shareUrl = null,
}) => {
  const [isRepoDropdownOpen, setIsRepoDropdownOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [customRepoInput, setCustomRepoInput] = useState("");
  const [githubUrlInput, setGithubUrlInput] = useState("");
  const [githubUrlError, setGithubUrlError] = useState<string | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const mobileMenuBtnRef = useRef<HTMLButtonElement>(null);
  const mobileOverlayRef = useRef<HTMLDivElement>(null);
  const wasMobileMenuOpen = useRef(false);

  // Return focus to Menu button on close and trap Tab / Escape while mobile overlay is open
  useEffect(() => {
    if (isMobileMenuOpen) {
      wasMobileMenuOpen.current = true;
      const overlay = mobileOverlayRef.current;
      const firstFocusable = overlay?.querySelector<HTMLElement>("button, a");
      firstFocusable?.focus();

      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          setIsMobileMenuOpen(false);
          return;
        }
        if (e.key === "Tab" && overlay) {
          const overlayFocusables = Array.from(
            overlay.querySelectorAll<HTMLElement>("button:not(:disabled), a[href]")
          );
          const focusables = mobileMenuBtnRef.current
            ? [mobileMenuBtnRef.current, ...overlayFocusables]
            : overlayFocusables;
          if (focusables.length === 0) return;
          const currentIdx = focusables.indexOf(document.activeElement as HTMLElement);
          if (e.shiftKey) {
            if (currentIdx <= 0) {
              e.preventDefault();
              focusables[focusables.length - 1].focus();
            }
          } else {
            if (currentIdx === -1 || currentIdx >= focusables.length - 1) {
              e.preventDefault();
              focusables[0].focus();
            }
          }
        }
      };

      document.addEventListener("keydown", handleKeyDown);
      return () => document.removeEventListener("keydown", handleKeyDown);
    } else if (wasMobileMenuOpen.current) {
      wasMobileMenuOpen.current = false;
      mobileMenuBtnRef.current?.focus();
    }
  }, [isMobileMenuOpen]);

  // Close dropdown on click outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsRepoDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  function handleCustomRepoSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (customRepoInput.trim()) {
      onSelectRepo(customRepoInput.trim());
      setIsRepoDropdownOpen(false);
      setCustomRepoInput("");
    }
  }

  async function handleCopyShareLink() {
    if (!shareUrl) return;
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied && typeof document !== "undefined") {
      try {
        const textarea = document.createElement("textarea");
        textarea.value = shareUrl;
        textarea.setAttribute("readonly", "");
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.select();
        copied = document.execCommand("copy");
        document.body.removeChild(textarea);
      } catch {
        copied = false;
      }
    }
    if (copied) {
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    }
  }

  async function handleGithubCloneSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!onCloneGitHubRepo) return;
    const validationError = validateGitHubUrlClient(githubUrlInput);
    if (validationError) {
      setGithubUrlError(validationError);
      return;
    }
    setGithubUrlError(null);
    try {
      await onCloneGitHubRepo(githubUrlInput.trim());
      setGithubUrlInput("");
      setIsRepoDropdownOpen(false);
    } catch (err: unknown) {
      setGithubUrlError(
        err instanceof Error ? err.message : "Failed to clone GitHub repository."
      );
    }
  }

  const isConnected = health && !apiError;

  return (
    <header className="topbar-root">
      {/* LEFT: Brand + Breadcrumb + Repo Switcher */}
      <div className="topbar-left">
        <a href="/" className="brand-link" title="RepoGraph: Precision Code Intelligence">
          <div className="brand-mark">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="6" cy="6" r="3" />
              <circle cx="18" cy="18" r="3" />
              <line x1="8.5" y1="8.5" x2="15.5" y2="15.5" />
              <circle cx="18" cy="6" r="3" />
              <line x1="18" y1="9" x2="18" y2="15" />
            </svg>
          </div>
          <span className="brand-name">RepoGraph</span>
        </a>

        <span className="breadcrumb-divider">/</span>

        {/* Repository selector dropdown */}
        <div className="repo-dropdown-wrapper" ref={dropdownRef}>
          <button
            type="button"
            className="repo-picker-btn"
            onClick={() => setIsRepoDropdownOpen((v) => !v)}
            aria-expanded={isRepoDropdownOpen}
            title="Switch repository or analyze directory"
          >
            <span className="repo-current-name font-mono">{currentRepo}</span>
            <div className="repo-branch-pill font-mono">
              <GitBranch size={11} className="branch-icon" />
              <span>{branchName || "main"}</span>
            </div>
            <div className={`status-indicator ${isConnected ? "online" : "offline"}`} title={isConnected ? "API connected" : apiError || "Connecting..."} />
            <ChevronDown size={12} className={`chevron-icon ${isRepoDropdownOpen ? "open" : ""}`} />
          </button>

          {isRepoDropdownOpen && (
            <div className="repo-dropdown-panel" role="menu">
              <div className="dropdown-section-header">WORKSPACE REPOSITORIES</div>
              <ul className="dropdown-repo-list">
                {availableRepos.map((r) => {
                  const isCurrent = r.name === currentRepo || (currentRepo === "RepoGraph" && r.name === "RepoGraph");
                  return (
                    <li key={r.id}>
                      <button
                        type="button"
                        className={`dropdown-repo-item ${isCurrent ? "active" : ""}`}
                        onClick={() => {
                          onSelectRepo(r.name);
                          setIsRepoDropdownOpen(false);
                        }}
                      >
                        <div className="repo-item-content">
                          <span className="repo-item-title font-mono">{r.name}</span>
                          <span className="repo-item-provider font-mono">
                            {r.provider || "local"} · {r.defaultBranch || "main"}
                          </span>
                        </div>
                        {isCurrent && <Check size={14} className="active-check-icon" />}
                      </button>
                    </li>
                  );
                })}
              </ul>

              <div className="dropdown-divider" />

              <form onSubmit={handleCustomRepoSubmit} className="dropdown-form">
                <label htmlFor="topbar-custom-repo-input" className="dropdown-input-label">
                  ANALYZE WORKSPACE DIRECTORY
                </label>
                <div className="dropdown-input-row">
                  <input
                    id="topbar-custom-repo-input"
                    type="text"
                    value={customRepoInput}
                    onChange={(e) => setCustomRepoInput(e.target.value)}
                    placeholder="e.g. . or packages/shared-types"
                    className="dropdown-input font-mono"
                  />
                  <button type="submit" className="dropdown-submit-btn" disabled={!customRepoInput.trim()}>
                    Open
                  </button>
                </div>
              </form>

              {onCloneGitHubRepo && (
                <>
                  <div className="dropdown-divider" />
                  <form onSubmit={handleGithubCloneSubmit} className="dropdown-form">
                    <label htmlFor="topbar-github-url-input" className="dropdown-input-label">
                      CLONE GITHUB URL
                    </label>
                    <div className="dropdown-input-row">
                      <input
                        id="topbar-github-url-input"
                        type="url"
                        value={githubUrlInput}
                        onChange={(e) => {
                          setGithubUrlInput(e.target.value);
                          if (githubUrlError) setGithubUrlError(null);
                        }}
                        placeholder="https://github.com/owner/repo"
                        className="dropdown-input font-mono"
                        disabled={loading}
                      />
                      <button
                        type="submit"
                        className="dropdown-submit-btn"
                        disabled={loading || !githubUrlInput.trim()}
                      >
                        {loading ? <span className="mini-spinner" /> : "Clone"}
                      </button>
                    </div>
                    {githubUrlError && (
                      <div className="target-error-banner font-mono">{githubUrlError}</div>
                    )}
                  </form>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* CENTER: Command Trigger Bar */}
      <div className="topbar-center">
        <button
          type="button"
          className="search-trigger-bar"
          onClick={() => onOpenPalette("all")}
          title="Open Command Palette (⌘K or Ctrl+K)"
        >
          <Search size={14} className="search-trigger-icon" />
          <span className="search-trigger-placeholder">Search files, symbols, commands...</span>
          <div className="search-trigger-kbd font-mono">
            <span className="kbd-symbol">⌘</span>
            <span>K</span>
          </div>
        </button>
      </div>

      {/* RIGHT: Stats Pill + Controls + Panels */}
      <div className="topbar-right">
        {stats && (
          <div className="stats-pill font-mono" title={`${stats.files} source files, ${stats.edges} dependency relationships, ${stats.symbols} AST symbols`}>
            <span className="stat-value">{stats.files}</span>
            <span className="stat-unit">files</span>
            <span className="stat-sep">·</span>
            <span className="stat-value">{stats.edges}</span>
            <span className="stat-unit">edges</span>
            <span className="stat-sep">·</span>
            <span className="stat-value">{stats.symbols}</span>
            <span className="stat-unit">symbols</span>
          </div>
        )}

        {onRescan && (
          <button
            type="button"
            className="icon-action-btn"
            onClick={onRescan}
            disabled={loading}
            title="Re-scan and re-index repository"
          >
            <RefreshCw size={14} className={loading ? "spin" : ""} />
          </button>
        )}

        <div className="topbar-vertical-divider" />

        {/* Panel Toggles */}
        {onToggleSidebar && (
          <button
            type="button"
            className={`panel-toggle-btn ${isSidebarOpen ? "active" : ""}`}
            onClick={onToggleSidebar}
            title="Toggle File Explorer (Alt+1)"
          >
            <FolderTree size={14} />
          </button>
        )}

        {onToggleInspector && (
          <button
            type="button"
            className={`panel-toggle-btn ${isInspectorOpen ? "active" : ""}`}
            onClick={onToggleInspector}
            title="Toggle Details Inspector (Alt+2)"
          >
            <SlidersHorizontal size={14} />
          </button>
        )}

        <div className="topbar-vertical-divider" />

        {/* Theme Toggle */}
        {onToggleTheme && (
          <button
            type="button"
            className="icon-action-btn"
            onClick={onToggleTheme}
            title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
            aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
          >
            {theme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
          </button>
        )}

        {/* Copy Shareable Link */}
        <button
          type="button"
          className={`icon-action-btn ${copiedLink ? "copied" : ""}`}
          onClick={() => void handleCopyShareLink()}
          disabled={!shareUrl}
          title={
            shareUrl
              ? copiedLink
                ? "Copied!"
                : "Copy shareable link"
              : "Shareable links are available for remote GitHub repositories"
          }
          aria-label={copiedLink ? "Copied shareable link" : "Copy shareable link"}
        >
          {copiedLink ? <Check size={14} /> : <Link2 size={14} />}
        </button>

        {/* Architecture & About Modal */}
        <button
          type="button"
          className="icon-action-btn"
          onClick={onOpenAbout}
          title="RepoGraph documentation & architecture"
        >
          <HelpCircle size={14} />
        </button>

        {/* GitHub link */}
        <a
          href="https://github.com/rk0802p/RepoGraph"
          target="_blank"
          rel="noopener noreferrer"
          className="icon-action-btn"
          title="View GitHub repository"
        >
          <ExternalLink size={14} />
        </a>

        {/* Mobile Menu / Close Toggle (<=768px) */}
        <button
          ref={mobileMenuBtnRef}
          type="button"
          className="topbar-mobile-menu-btn"
          onClick={() => setIsMobileMenuOpen((v) => !v)}
          aria-expanded={isMobileMenuOpen}
          aria-label={isMobileMenuOpen ? "Close menu" : "Open menu"}
        >
          {isMobileMenuOpen ? (
            <>
              <span>Close</span>
              <X size={13} />
            </>
          ) : (
            <>
              <span>Menu</span>
              <Menu size={13} />
            </>
          )}
        </button>
      </div>

      {isMobileMenuOpen && (
        <div
          ref={mobileOverlayRef}
          className="topbar-mobile-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div className="topbar-mobile-overlay-inner">
            <div className="topbar-mobile-section">
              <span className="topbar-mobile-index font-mono">01</span>
              <div className="topbar-mobile-group">
                <button
                  type="button"
                  className="topbar-mobile-item"
                  disabled={!shareUrl}
                  onClick={() => {
                    void handleCopyShareLink();
                  }}
                >
                  <span>{copiedLink ? "Copied link" : "Copy share link"}</span>
                  <Link2 size={13} />
                </button>
                <button
                  type="button"
                  className="topbar-mobile-item"
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    onOpenPalette("all");
                  }}
                >
                  <span>Command Palette</span>
                  <span className="font-mono topbar-mobile-meta">⌘K</span>
                </button>
                {onRescan && (
                  <button
                    type="button"
                    className="topbar-mobile-item"
                    disabled={loading}
                    onClick={() => {
                      setIsMobileMenuOpen(false);
                      onRescan();
                    }}
                  >
                    <span>Re-scan Repository</span>
                    <RefreshCw size={14} className={loading ? "spin" : ""} />
                  </button>
                )}
              </div>
            </div>

            <div className="topbar-mobile-section">
              <span className="topbar-mobile-index font-mono">02</span>
              <div className="topbar-mobile-group">
                {onToggleSidebar && (
                  <button
                    type="button"
                    className={`topbar-mobile-item ${isSidebarOpen ? "active" : ""}`}
                    onClick={() => {
                      setIsMobileMenuOpen(false);
                      onToggleSidebar();
                    }}
                  >
                    <span>File Explorer</span>
                    <span className="font-mono topbar-mobile-meta">{isSidebarOpen ? "Open" : "Closed"}</span>
                  </button>
                )}
                {onToggleInspector && (
                  <button
                    type="button"
                    className={`topbar-mobile-item ${isInspectorOpen ? "active" : ""}`}
                    onClick={() => {
                      setIsMobileMenuOpen(false);
                      onToggleInspector();
                    }}
                  >
                    <span>Details Inspector</span>
                    <span className="font-mono topbar-mobile-meta">{isInspectorOpen ? "Open" : "Closed"}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="topbar-mobile-section">
              <span className="topbar-mobile-index font-mono">03</span>
              <div className="topbar-mobile-group">
                {onToggleTheme && (
                  <button
                    type="button"
                    className="topbar-mobile-item"
                    onClick={() => {
                      onToggleTheme();
                    }}
                  >
                    <span>Theme</span>
                    <span className="font-mono topbar-mobile-meta">{theme === "dark" ? "Dark" : "Light"}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="topbar-mobile-item"
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    onOpenAbout();
                  }}
                >
                  <span>Documentation &amp; Architecture</span>
                  <HelpCircle size={14} />
                </button>
                <a
                  href="https://github.com/rk0802p/RepoGraph"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="topbar-mobile-item"
                  onClick={() => setIsMobileMenuOpen(false)}
                >
                  <span>GitHub Repository</span>
                  <ExternalLink size={14} />
                </a>
              </div>
            </div>
          </div>
        </div>
      )}
    </header>
  );
};
