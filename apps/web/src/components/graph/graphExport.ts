import type { Core } from "cytoscape";
import { GRAPH_PALETTES, type GraphTheme } from "./graphStyles";

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function truncateLabel(label: string, maxChars = 18): string {
  if (label.length <= maxChars) return label;
  return `${label.slice(0, maxChars - 1)}…`;
}

/**
 * Deterministically serializes live Cytoscape node positions, labels, and edge paths
 * into clean, theme-accurate vector <svg> markup without external plugins.
 */
export function exportGraphToSvg(cy: Core, theme: GraphTheme = "light"): string {
  const palette = GRAPH_PALETTES[theme];
  const bg = theme === "dark" ? "#10141D" : "#FAFBFC";

  const nodes = cy.nodes();
  const edges = cy.edges();

  if (nodes.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400" viewBox="0 0 800 400"><rect width="100%" height="100%" fill="${bg}"/></svg>`;
  }

  const padding = 48;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  nodes.forEach((node) => {
    const pos = node.position();
    const w = node.width();
    const h = node.height();
    minX = Math.min(minX, pos.x - w / 2);
    minY = Math.min(minY, pos.y - h / 2);
    maxX = Math.max(maxX, pos.x + w / 2);
    maxY = Math.max(maxY, pos.y + h / 2);
  });

  const vbX = Math.floor(minX - padding);
  const vbY = Math.floor(minY - padding);
  const vbW = Math.max(200, Math.ceil(maxX - minX + padding * 2));
  const vbH = Math.max(150, Math.ceil(maxY - minY + padding * 2));

  const edgeElements: string[] = [];
  edges.forEach((edge) => {
    const src = edge.source();
    const tgt = edge.target();
    if (!src.length || !tgt.length) return;

    const p1 = src.position();
    const p2 = tgt.position();

    let stroke = palette.edgeDefault;
    let strokeWidth = 1.5;
    let opacity = 0.85;
    let dashArray = "";
    let markerId = "arrow-default";

    if (edge.hasClass("dimmed")) {
      opacity = 0.15;
    } else if (edge.hasClass("impact-path")) {
      stroke = palette.edgeImpact;
      strokeWidth = 2.5;
      opacity = 1;
      markerId = "arrow-impact";
    } else if (edge.hasClass("edge-incoming")) {
      stroke = palette.edgeIncoming;
      strokeWidth = 2;
      opacity = 1;
      markerId = "arrow-incoming";
    } else if (
      edge.selected() ||
      edge.hasClass("edge-outgoing") ||
      edge.hasClass("edge-connected")
    ) {
      stroke = palette.edgeOutgoing;
      strokeWidth = 2;
      opacity = 1;
      markerId = "arrow-outgoing";
    } else if (edge.hasClass("edge-cross-pkg")) {
      stroke = palette.edgeCrossPkg;
      strokeWidth = 1.75;
      dashArray = ` stroke-dasharray="6 3"`;
      markerId = "arrow-outgoing";
    }

    // Offset endpoint slightly toward target border for cleaner arrow placement
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const dist = Math.hypot(dx, dy) || 1;
    const endOffset = Math.min(20, dist * 0.25);
    const x2 = p2.x - (dx / dist) * endOffset;
    const y2 = p2.y - (dy / dist) * endOffset;

    edgeElements.push(
      `  <line x1="${p1.x.toFixed(1)}" y1="${p1.y.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-opacity="${opacity}" stroke-linecap="round"${dashArray} marker-end="url(#${markerId})" />`
    );
  });

  const nodeElements: string[] = [];
  nodes.forEach((node) => {
    const pos = node.position();
    const w = node.width() || 130;
    const h = node.height() || 36;
    const x = pos.x - w / 2;
    const y = pos.y - h / 2;
    const label = truncateLabel(String(node.data("label") ?? node.id()));

    let fill = palette.nodeFill;
    let stroke = palette.nodeBorder;
    let textColor = palette.nodeText;
    let strokeWidth = 1;
    let opacity = 1;

    if (node.hasClass("impact-changed")) {
      fill = palette.impactChangedFill;
      stroke = palette.impactChangedBorder;
      textColor = palette.impactChangedBorder;
      strokeWidth = 2.5;
    } else if (node.hasClass("impact-direct")) {
      fill = palette.impactDirectFill;
      stroke = palette.impactDirectBorder;
      textColor = palette.impactDirectBorder;
      strokeWidth = 2;
    } else if (node.hasClass("impact-transitive")) {
      fill = palette.impactTransitiveFill;
      stroke = palette.impactTransitiveBorder;
      textColor = palette.impactTransitiveBorder;
      strokeWidth = 1.5;
    } else if (node.selected() || node.hasClass("selected")) {
      fill = palette.selectedFill;
      stroke = palette.selectedBorder;
      textColor = palette.selectedText;
      strokeWidth = 2.5;
    } else if (node.hasClass("neighbor-incoming")) {
      fill = palette.neighborInFill;
      stroke = palette.neighborInBorder;
      strokeWidth = 1.5;
    } else if (
      node.hasClass("neighbor-outgoing") ||
      node.hasClass("neighbor-connected") ||
      node.hasClass("mode-imports-hub")
    ) {
      fill = palette.neighborOutFill;
      stroke = palette.neighborOutBorder;
      strokeWidth = 1.5;
    } else if (node.hasClass("mode-symbols-dense")) {
      fill = palette.modeHighlightFill;
      stroke = palette.modeHighlightBorder;
      strokeWidth = 2;
    } else if (node.hasClass("dimmed")) {
      opacity = 0.2;
    }

    nodeElements.push(
      `  <g opacity="${opacity}">` +
        `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="7" ry="7" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" />` +
        `<text x="${pos.x.toFixed(1)}" y="${(pos.y + 4).toFixed(1)}" text-anchor="middle" font-family="Inter, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif" font-size="11" font-weight="500" fill="${textColor}">${escapeXml(label)}</text>` +
        `</g>`
    );
  });

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${vbW}" height="${vbH}" viewBox="${vbX} ${vbY} ${vbW} ${vbH}">`,
    `  <defs>`,
    `    <marker id="arrow-default" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="${palette.edgeDefault}" /></marker>`,
    `    <marker id="arrow-outgoing" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="${palette.edgeOutgoing}" /></marker>`,
    `    <marker id="arrow-incoming" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="${palette.edgeIncoming}" /></marker>`,
    `    <marker id="arrow-impact" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="${palette.edgeImpact}" /></marker>`,
    `  </defs>`,
    `  <rect x="${vbX}" y="${vbY}" width="${vbW}" height="${vbH}" fill="${bg}" />`,
    ...edgeElements,
    ...nodeElements,
    `</svg>`,
  ].join("\n");
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
