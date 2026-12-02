import React, { useEffect, useState, useRef } from "react";
import { Copy, Check, X } from "lucide-react";
import { fetchFileContent, type FileContentResponse } from "../../api";

interface SourcePreviewModalProps {
  repositoryName: string;
  filePath: string;
  highlightLine?: number | null;
  onClose: () => void;
}

export const SourcePreviewModal: React.FC<SourcePreviewModalProps> = ({
  repositoryName,
  filePath,
  highlightLine = null,
  onClose,
}) => {
  const [data, setData] = useState<FileContentResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const highlightRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    fetchFileContent(repositoryName, filePath)
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load file content.");
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [repositoryName, filePath]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (data && !loading && highlightLine && highlightRef.current) {
      highlightRef.current.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [data, loading, highlightLine]);

  function handleCopy() {
    if (data?.content) {
      navigator.clipboard.writeText(data.content).catch(() => {});
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }

  const lines = data?.content.split(/\r?\n/) ?? [];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog source-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-header-text">
            <span className="section-eyebrow">SOURCE VIEWER</span>
            <h3 className="modal-file-title font-mono">{filePath}</h3>
            {data && (
              <span className="modal-meta-strip font-mono">
                {data.lines} lines · {(data.sizeBytes / 1024).toFixed(1)} KB · {data.extension}
              </span>
            )}
          </div>
          <div className="modal-actions-row">
            <button
              type="button"
              className="action-btn-secondary font-mono"
              onClick={handleCopy}
              disabled={!data}
            >
              {copied ? <Check size={13} className="text-green" /> : <Copy size={13} />}
              <span>{copied ? "Copied" : "Copy Code"}</span>
            </button>
            <button
              type="button"
              className="modal-close-icon"
              onClick={onClose}
              title="Close (Esc)"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="modal-code-body">
          {loading && (
            <div className="modal-loading-pane">
              <span className="loading-pulse-spinner" />
              <p className="font-mono">Loading file contents…</p>
            </div>
          )}

          {error && (
            <div className="modal-error-pane font-mono">
              <p>{error}</p>
            </div>
          )}

          {data && !loading && (
            <pre className="code-viewer-pre font-mono">
              <code>
                {lines.map((line, idx) => {
                  const lineNumber = idx + 1;
                  const isHighlighted = highlightLine === lineNumber;
                  return (
                    <div
                      key={idx}
                      ref={isHighlighted ? highlightRef : undefined}
                      className={`code-line${isHighlighted ? " highlighted" : ""}`}
                    >
                      <span className="line-number" aria-hidden="true">
                        {lineNumber}
                      </span>
                      <span className="line-text">{line || " "}</span>
                    </div>
                  );
                })}
              </code>
            </pre>
          )}
        </div>
      </div>
    </div>
  );
};
