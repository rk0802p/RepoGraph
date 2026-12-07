import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import cytoscape from "cytoscape";
import dagre from "cytoscape-dagre";
import type { DependencyGraph, AnalyzedFile } from "@repograph/shared-types";
import { DependencyAtlas } from "../src/components/graph/DependencyAtlas";
import { runLayoutOffMainThread } from "../src/components/graph/graphLayouts";

cytoscape.use(dagre);

const sampleGraph: DependencyGraph = {
  nodes: [
    { id: "src/a.ts", path: "src/a.ts", language: "TypeScript", extension: ".ts" },
    { id: "src/b.ts", path: "src/b.ts", language: "TypeScript", extension: ".ts" },
  ],
  edges: [
    {
      id: "e1",
      source: "src/a.ts",
      target: "src/b.ts",
      importSource: "./b",
      startLine: 1,
      relationType: "IMPORTS",
      resolutionMethod: "ast_relative",
      confidence: "observed",
    },
  ],
};

const sampleFiles: AnalyzedFile[] = [
  { path: "src/a.ts", language: "TypeScript", extension: ".ts", lines: 10, sizeBytes: 200, imports: [], symbols: [] },
  { path: "src/b.ts", language: "TypeScript", extension: ".ts", lines: 10, sizeBytes: 200, imports: [], symbols: [] },
];

describe("Dagre fallback UI and callback", () => {
  it("shows fallback notice, footer label, and dropdown label when usedFallback is true", () => {
    const html = renderToStaticMarkup(
      React.createElement(DependencyAtlas, {
        graphData: sampleGraph,
        files: sampleFiles,
        repositoryName: "sample-repo",
        selectedFile: null,
        onSelectFile: () => undefined,
        impactReport: null,
        onClearImpact: () => undefined,
        loading: false,
        activeLayout: "dagre",
        initialDagreFallback: true,
      })
    );

    assert.match(html, /role="status"[^>]*>concentric \(dagre fallback\)<\/span>/);
    assert.match(html, /<option value="dagre"[^>]*>concentric \(dagre fallback\)<\/option>/);
    assert.match(html, /<footer[\s\S]*concentric \(dagre fallback\)/);
  });

  it("shows no fallback notice and keeps Hierarchical (Dagre) / dagre labels when dagre succeeds", () => {
    const html = renderToStaticMarkup(
      React.createElement(DependencyAtlas, {
        graphData: sampleGraph,
        files: sampleFiles,
        repositoryName: "sample-repo",
        selectedFile: null,
        onSelectFile: () => undefined,
        impactReport: null,
        onClearImpact: () => undefined,
        loading: false,
        activeLayout: "dagre",
        initialDagreFallback: false,
      })
    );

    assert.doesNotMatch(html, /concentric \(dagre fallback\)/);
    assert.doesNotMatch(html, /layout-fallback-notice/);
    assert.match(html, /<option value="dagre"[^>]*>Hierarchical \(Dagre\)<\/option>/);
    assert.match(html, /<footer[\s\S]*>dagre<\/span>/);
  });

  it("reports usedFallback=true when worker falls back and usedFallback=false when dagre succeeds", () => {
    const flatElements: cytoscape.ElementDefinition[] = [
      { data: { id: "src/a.ts", label: "a.ts" } },
      { data: { id: "src/b.ts", label: "b.ts" } },
      { data: { id: "e1", source: "src/a.ts", target: "src/b.ts" } },
    ];
    const OriginalWorker = globalThis.Worker;
    let nextWorkerResponse = {
      positions: { "src/a.ts": { x: 10, y: 20 }, "src/b.ts": { x: 30, y: 40 } },
      usedFallback: true,
      fallbackReason: "Not possible to find intersection inside of the rectangle",
    };

    class MockWorker {
      private listeners = new Map<string, Set<(event: MessageEvent) => void>>();
      addEventListener(type: string, cb: (event: MessageEvent) => void) {
        let set = this.listeners.get(type);
        if (!set) {
          set = new Set();
          this.listeners.set(type, set);
        }
        set.add(cb);
      }
      removeEventListener(type: string, cb: (event: MessageEvent) => void) {
        this.listeners.get(type)?.delete(cb);
      }
      postMessage(msg: { requestId: number }) {
        const event = {
          data: {
            requestId: msg.requestId,
            ...nextWorkerResponse,
          },
        } as MessageEvent;
        for (const cb of this.listeners.get("message") ?? []) {
          cb(event);
        }
      }
    }

    globalThis.Worker = MockWorker as unknown as typeof Worker;
    const cy = cytoscape({ headless: true, elements: flatElements });
    try {
      let fallbackResult: boolean | undefined;
      runLayoutOffMainThread(cy, flatElements, "dagre", {
        onFallback: ({ usedFallback }) => {
          fallbackResult = usedFallback;
        },
      });
      assert.equal(fallbackResult, true);

      nextWorkerResponse = {
        positions: { "src/a.ts": { x: 50, y: 60 }, "src/b.ts": { x: 70, y: 80 } },
        usedFallback: false,
        fallbackReason: "",
      };
      runLayoutOffMainThread(cy, flatElements, "dagre", {
        onFallback: ({ usedFallback }) => {
          fallbackResult = usedFallback;
        },
      });
      assert.equal(fallbackResult, false);
    } finally {
      cy.destroy();
      globalThis.Worker = OriginalWorker;
    }
  });
});
