import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import cytoscape from 'cytoscape';
import dagre from 'cytoscape-dagre';
import type { AnalyzedFile, DependencyGraph } from '@repograph/shared-types';
import {
  areBuiltElementsEqual,
  buildCytoscapeElements,
  FOLDER_GROUPING_THRESHOLD,
} from '../src/utils/graphElements.js';
import { runLayoutWithSafeFit } from '../src/components/graph/graphLayouts.js';

cytoscape.use(dagre);

function makeGraph(nodeCount: number): { graph: DependencyGraph; files: AnalyzedFile[] } {
  const nodes = Array.from({ length: nodeCount }, (_, i) => ({
    id: `node-${i}`,
    path: `src/mod_${i}.ts`,
    language: 'TypeScript',
    extension: '.ts',
  }));
  const edges = Array.from({ length: Math.max(0, nodeCount - 1) }, (_, i) => ({
    id: `edge-${i}`,
    source: `node-${i + 1}`,
    target: `node-${i}`,
    importSource: `./mod_${i}`,
    startLine: 1,
    relationType: 'IMPORTS' as const,
    resolutionMethod: 'ast_relative' as const,
    confidence: 'observed' as const,
  }));
  const files: AnalyzedFile[] = nodes.map((n, i) => ({
    path: n.path,
    language: 'TypeScript',
    extension: '.ts',
    lines: 10,
    sizeBytes: 200,
    imports: [],
    symbols: [
      {
        id: `sym:${n.path}:fn_${i}:1`,
        name: `fn_${i}`,
        kind: 'function',
        filePath: n.path,
        startLine: 1,
        endLine: 3,
      },
    ],
  }));
  return { graph: { nodes, edges }, files };
}

describe('PERF-04: buildCytoscapeElements', () => {
  it('produces identical structural signature for cloned objects with unchanged elements', () => {
    const first = makeGraph(25);
    const cloned = makeGraph(25);

    const a = buildCytoscapeElements(first.graph, first.files);
    const b = buildCytoscapeElements(cloned.graph, cloned.files);

    assert.equal(a.signature, b.signature);
    assert.equal(a.elements.length, 25 + 24);
    assert.equal(a.fileByPath.get('src/mod_10.ts')?.symbols[0]?.name, 'fn_10');
  });

  it('changes structural signature when a node symbol count or edge changes', () => {
    const first = makeGraph(10);
    const modified = makeGraph(10);
    modified.files[3].symbols.push({
      id: 'sym:extra',
      name: 'extraFn',
      kind: 'function',
      filePath: 'src/mod_3.ts',
      startLine: 5,
      endLine: 8,
    });

    const a = buildCytoscapeElements(first.graph, first.files);
    const b = buildCytoscapeElements(modified.graph, modified.files);

    assert.notEqual(a.signature, b.signature);
    assert.equal(areBuiltElementsEqual(a.elements, b.elements), false);
    assert.equal(areBuiltElementsEqual(a.elements, buildCytoscapeElements(first.graph, first.files).elements), true);
  });

  it('collapses folders by default when nodes exceed 500 and expands clicked folders', () => {
    const count = FOLDER_GROUPING_THRESHOLD + 50;
    const nodes = Array.from({ length: count }, (_, i) => ({
      id: `node-${i}`,
      path: `pkg_${i % 5}/sub/mod_${i}.ts`,
      language: 'TypeScript',
      extension: '.ts',
    }));
    const edges = Array.from({ length: count - 1 }, (_, i) => ({
      id: `edge-${i}`,
      source: `node-${i + 1}`,
      target: `node-${i}`,
      importSource: `./mod_${i}`,
      startLine: 1,
      relationType: 'IMPORTS' as const,
      resolutionMethod: 'ast_relative' as const,
      confidence: 'observed' as const,
    }));
    const files: AnalyzedFile[] = nodes.map((n) => ({
      path: n.path,
      language: 'TypeScript',
      extension: '.ts',
      lines: 10,
      sizeBytes: 100,
      imports: [],
      symbols: [],
    }));

    const collapsed = buildCytoscapeElements({ nodes, edges }, files);
    assert.equal(collapsed.isGrouped, true);
    assert.equal(collapsed.folderCount, 5);
    assert.equal(collapsed.visibleNodeCount, 5);
    assert.ok(collapsed.elements.some((el) => el.classes === 'folder-cluster'));

    const expanded = buildCytoscapeElements(
      { nodes, edges },
      files,
      { expandedFolders: new Set(['pkg_0']) }
    );
    assert.equal(expanded.isGrouped, true);
    // 4 collapsed folders + 110 expanded files in pkg_0/sub
    assert.equal(expanded.visibleNodeCount, 4 + count / 5);
    assert.ok(expanded.elements.some((el) => el.classes === 'folder-expanded'));
  });

  it('adaptively splits clusters exceeding maxClusterSize by deeper directory segments', () => {
    const nodes = [
      // 200 files under big/a and big/b -> should split big into big/a (100) and big/b (100)
      ...Array.from({ length: 100 }, (_, i) => ({
        id: `a-${i}`,
        path: `big/a/f_${i}.ts`,
        language: 'TypeScript',
        extension: '.ts',
      })),
      ...Array.from({ length: 100 }, (_, i) => ({
        id: `b-${i}`,
        path: `big/b/f_${i}.ts`,
        language: 'TypeScript',
        extension: '.ts',
      })),
      // 350 files under small -> stays a single cluster 'small' if threshold > 500, or splits if deeper
      ...Array.from({ length: 350 }, (_, i) => ({
        id: `s-${i}`,
        path: `small/sub_${i % 4}/f_${i}.ts`,
        language: 'TypeScript',
        extension: '.ts',
      })),
    ];
    const files: AnalyzedFile[] = nodes.map((n) => ({
      path: n.path,
      language: 'TypeScript',
      extension: '.ts',
      lines: 5,
      sizeBytes: 50,
      imports: [],
      symbols: [],
    }));

    const built = buildCytoscapeElements({ nodes, edges: [] }, files, { maxClusterSize: 150 });
    assert.equal(built.isGrouped, true);
    const clusterSizes = built.elements
      .filter((e) => e.classes === 'folder-cluster')
      .map((e) => Number((e.data as Record<string, unknown>).fileCount));
    assert.ok(clusterSizes.every((sz) => sz <= 150), `Expected all clusters <= 150, got ${clusterSizes}`);
    assert.equal(built.folderCount, 6);
  });

  it('falls back to concentric layout when dagre overflows recursion on a 2k-node chain', () => {
    const chain = makeGraph(2000);
    const { elements } = buildCytoscapeElements(chain.graph, chain.files, {
      groupingThreshold: 10_000,
    });
    const cy = cytoscape({ headless: true, elements });
    try {
      const result = runLayoutWithSafeFit(cy, 'dagre', 40, 0.75);
      assert.equal(result.usedFallback, true);
      assert.equal(cy.nodes().length, 2000);
    } finally {
      cy.destroy();
    }
  });
});
