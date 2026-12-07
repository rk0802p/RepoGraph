import cytoscape from "cytoscape";
import dagre from "cytoscape-dagre";
import { getLayoutConfig, type ClusterLayoutName } from "./graphLayouts";

cytoscape.use(dagre);

export interface LayoutWorkerRequest {
  requestId: number;
  elements: cytoscape.ElementDefinition[];
  layoutName: ClusterLayoutName;
}

export interface LayoutWorkerResponse {
  requestId: number;
  positions: Record<string, { x: number; y: number }>;
  usedFallback: boolean;
  fallbackReason?: string;
}

self.onmessage = (event: MessageEvent<LayoutWorkerRequest>) => {
  const { requestId, elements, layoutName } = event.data;
  const cy = cytoscape({ headless: true, elements });
  const largeGraph = cy.nodes().length > 500;
  let usedFallback = false;
  let fallbackReason: string | undefined;

  try {
    const cfg = { ...getLayoutConfig(layoutName, { largeGraph }), animate: false };
    cy.layout(cfg).run();
  } catch (err) {
    usedFallback = true;
    fallbackReason = err instanceof Error ? err.message : String(err);
    cy.layout({ ...getLayoutConfig("concentric", { largeGraph }), animate: false } as unknown as cytoscape.LayoutOptions).run();
  }

  const positions: Record<string, { x: number; y: number }> = {};
  cy.nodes().forEach((node) => {
    const pos = node.position();
    positions[node.id()] = { x: pos.x, y: pos.y };
  });
  cy.destroy();

  const response: LayoutWorkerResponse = {
    requestId,
    positions,
    usedFallback,
    fallbackReason,
  };
  self.postMessage(response);
};
