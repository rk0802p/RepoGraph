import React, { useEffect } from "react";
import { X, Sparkles, Layers, GitBranch, Zap, Keyboard } from "lucide-react";

interface AboutModalProps {
  onClose: () => void;
}

export const AboutModal: React.FC<AboutModalProps> = ({ onClose }) => {
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog about-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-header-text">
            <span className="section-eyebrow">SYSTEM ARCHITECTURE</span>
            <h2 className="modal-title font-sans">RepoGraph — Linear × Vercel × Raycast</h2>
          </div>
          <button type="button" className="modal-close-icon" onClick={onClose} title="Close (Esc)">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <p className="about-hero-text">
            A developer-first code intelligence workspace that combines <strong>Linear&apos;s design discipline</strong>, <strong>Vercel&apos;s technical minimalism</strong>, and <strong>Raycast&apos;s interaction design</strong> to let you understand your codebase visually.
          </p>

          <div className="about-pillars-grid">
            <div className="pillar-card">
              <div className="pillar-header">
                <Zap size={15} className="text-blue" />
                <span className="pillar-title">AST Tree-sitter Parser</span>
              </div>
              <p className="pillar-desc">
                Extracts functions, classes, interfaces, types, and variables directly from concrete syntax trees with exact byte and line spans.
              </p>
            </div>

            <div className="pillar-card">
              <div className="pillar-header">
                <Layers size={15} className="text-blue" />
                <span className="pillar-title">Monorepo Import Resolver</span>
              </div>
              <p className="pillar-desc">
                Discovers monorepo workspaces and maps cross-package aliases (e.g. <code>@repograph/*</code>) directly to source entry points.
              </p>
            </div>

            <div className="pillar-card">
              <div className="pillar-header">
                <GitBranch size={15} className="text-orange" />
                <span className="pillar-title">Reverse BFS Impact Traversal</span>
              </div>
              <p className="pillar-desc">
                Traces reverse dependency propagation chains with deterministic distance tiers (Direct vs. Transitive) when files change.
              </p>
            </div>

            <div className="pillar-card">
              <div className="pillar-header">
                <Sparkles size={15} className="text-blue" />
                <span className="pillar-title">Precision Light Design System</span>
              </div>
              <p className="pillar-desc">
                Cool neutral surfaces (<code>#F7F8FA</code>), crisp borders (<code>#E5E7EB</code>), electric blue accents (<code>#4563EB</code>), and Geist typography.
              </p>
            </div>
          </div>

          <div className="shortcuts-card">
            <div className="shortcuts-title-row">
              <Keyboard size={14} />
              <span className="shortcuts-heading">KEYBOARD SHORTCUTS</span>
            </div>
            <div className="shortcuts-table font-mono">
              <div className="shortcut-item">
                <div className="keys">
                  <kbd>⌘K</kbd> / <kbd>Ctrl+K</kbd>
                </div>
                <span className="label">Open Raycast Command Palette</span>
              </div>
              <div className="shortcut-item">
                <div className="keys">
                  <kbd>⌘P</kbd> / <kbd>Ctrl+P</kbd>
                </div>
                <span className="label">Quick File Switcher</span>
              </div>
              <div className="shortcut-item">
                <div className="keys">
                  <kbd>Alt+1</kbd>
                </div>
                <span className="label">Toggle Workspace Explorer</span>
              </div>
              <div className="shortcut-item">
                <div className="keys">
                  <kbd>Alt+2</kbd>
                </div>
                <span className="label">Toggle Details Inspector</span>
              </div>
              <div className="shortcut-item">
                <div className="keys">
                  <kbd>Esc</kbd>
                </div>
                <span className="label">Close modals / Clear selection</span>
              </div>
            </div>
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
