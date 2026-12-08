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
import {
  applyIncrementalFolderChange,
  getLayoutConfig,
  runLayoutOffMainThread,
  runLayoutWithSafeFit,
} from '../src/components/graph/graphLayouts.js';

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

function makeGroupedFixture(folderCount = 4, perFolder = 10) {
  const nodes = [];
  const edges = [];
  const files: AnalyzedFile[] = [];
  for (let f = 0; f < folderCount; f++) {
    for (let i = 0; i < perFolder; i++) {
      const id = `n-${f}-${i}`;
      const filePath = `pkg_${f}/sub/mod_${i}.ts`;
      nodes.push({ id, path: filePath, language: 'TypeScript', extension: '.ts' });
      files.push({
        path: filePath,
        language: 'TypeScript',
        extension: '.ts',
        lines: 10,
        sizeBytes: 100,
        imports: [],
        symbols: [],
      });
      if (i > 0) {
        edges.push({
          id: `e-${f}-${i}`,
          source: id,
          target: `n-${f}-${i - 1}`,
          importSource: `./mod_${i - 1}`,
          startLine: 1,
          relationType: 'IMPORTS' as const,
          resolutionMethod: 'ast_relative' as const,
          confidence: 'observed' as const,
        });
      }
    }
  }
  return { graph: { nodes, edges }, files };
}

describe('Incremental folder expand/collapse', () => {
  it('replaces folder:<key> cluster node with folder-expanded parent on expand (ID collision case)', () => {
    const { graph, files } = makeGroupedFixture(3, 5);
    const collapsed = buildCytoscapeElements(graph, files, {
      groupingThreshold: 10,
      maxClusterSize: 6,
      expandedFolders: new Set(),
    });
    const cy = cytoscape({ headless: true, elements: collapsed.elements });
    try {
      const cluster = cy.getElementById('folder:pkg_0');
      assert.equal(cluster.hasClass('folder-cluster'), true);
      assert.equal(cluster.data('isFolderCluster'), true);

      const nextExpanded = new Set(['pkg_0']);
      const expanded = buildCytoscapeElements(graph, files, {
        groupingThreshold: 10,
        maxClusterSize: 6,
        expandedFolders: nextExpanded,
      });

      applyIncrementalFolderChange(cy, expanded.elements, new Set(), nextExpanded, 'dagre');

      const parentNode = cy.getElementById('folder:pkg_0');
      assert.equal(parentNode.length, 1);
      assert.equal(parentNode.hasClass('folder-expanded'), true);
      assert.equal(parentNode.hasClass('folder-cluster'), false);
      assert.equal(parentNode.data('isFolderExpanded'), true);
      assert.equal(parentNode.data('isFolderCluster'), undefined);
      assert.equal(cy.nodes('.folder-expanded').length, 1);
      assert.equal(parentNode.children().length, 5);
    } finally {
      cy.destroy();
    }
  });

  it('restores collapsed cluster node when collapsing after expand without destroying cy', () => {
    const { graph, files } = makeGroupedFixture(3, 5);
    const expandedSet = new Set(['pkg_0']);
    const collapsed = buildCytoscapeElements(graph, files, {
      groupingThreshold: 10,
      maxClusterSize: 6,
      expandedFolders: new Set(),
    });
    const expanded = buildCytoscapeElements(graph, files, {
      groupingThreshold: 10,
      maxClusterSize: 6,
      expandedFolders: expandedSet,
    });

    const cy = cytoscape({ headless: true, elements: collapsed.elements });
    try {
      applyIncrementalFolderChange(cy, expanded.elements, new Set(), expandedSet, 'dagre');
      assert.equal(cy.nodes('.folder-expanded').length, 1);
      assert.equal(cy.getElementById('n-0-0').length, 1);

      applyIncrementalFolderChange(cy, collapsed.elements, expandedSet, new Set(), 'dagre');
      assert.equal(cy.destroyed(), false);
      assert.equal(cy.nodes('.folder-expanded').length, 0);
      assert.equal(cy.nodes('.folder-cluster').length, 3);
      assert.equal(cy.getElementById('n-0-0').length, 0);
      const restored = cy.getElementById('folder:pkg_0');
      assert.equal(restored.hasClass('folder-cluster'), true);
      assert.equal(restored.data('isFolderCluster'), true);
    } finally {
      cy.destroy();
    }
  });

  it('supports expanding two folders sequentially while preserving unaffected clusters', () => {
    const { graph, files } = makeGroupedFixture(3, 4);
    const s0 = new Set<string>();
    const s1 = new Set(['pkg_0']);
    const s2 = new Set(['pkg_0', 'pkg_1']);

    const e0 = buildCytoscapeElements(graph, files, { groupingThreshold: 10, maxClusterSize: 5, expandedFolders: s0 });
    const e1 = buildCytoscapeElements(graph, files, { groupingThreshold: 10, maxClusterSize: 5, expandedFolders: s1 });
    const e2 = buildCytoscapeElements(graph, files, { groupingThreshold: 10, maxClusterSize: 5, expandedFolders: s2 });

    const cy = cytoscape({ headless: true, elements: e0.elements });
    try {
      cy.getElementById('folder:pkg_2').position({ x: 777, y: 888 });

      applyIncrementalFolderChange(cy, e1.elements, s0, s1, 'dagre');
      applyIncrementalFolderChange(cy, e2.elements, s1, s2, 'dagre');

      assert.equal(cy.nodes('.folder-expanded').length, 2);
      assert.equal(cy.nodes('.folder-cluster').length, 1);
      assert.equal(cy.getElementById('n-0-0').length, 1);
      assert.equal(cy.getElementById('n-1-0').length, 1);
      assert.deepEqual(cy.getElementById('folder:pkg_2').position(), { x: 777, y: 888 });
    } finally {
      cy.destroy();
    }
  });

  it('returns to exact initial cluster state after expanding and collapsing the same folder', () => {
    const { graph, files } = makeGroupedFixture(3, 5);
    const s0 = new Set<string>();
    const s1 = new Set(['pkg_1']);
    const e0 = buildCytoscapeElements(graph, files, { groupingThreshold: 10, maxClusterSize: 6, expandedFolders: s0 });
    const e1 = buildCytoscapeElements(graph, files, { groupingThreshold: 10, maxClusterSize: 6, expandedFolders: s1 });

    const cy = cytoscape({ headless: true, elements: e0.elements });
    try {
      cy.getElementById('folder:pkg_1').position({ x: 320, y: 240 });
      const initialCount = cy.elements().length;

      applyIncrementalFolderChange(cy, e1.elements, s0, s1, 'dagre');
      assert.ok(cy.elements().length > initialCount);

      applyIncrementalFolderChange(cy, e0.elements, s1, s0, 'dagre');
      assert.equal(cy.destroyed(), false);
      assert.equal(cy.elements().length, initialCount);
      assert.equal(cy.nodes('.folder-cluster').length, 3);
      assert.equal(cy.nodes('.folder-expanded').length, 0);
    } finally {
      cy.destroy();
    }
  });

  it('gives all nodes distinct positions after Expand all even if an earlier layout worker response arrives late', () => {
    const { graph, files } = makeGroupedFixture(3, 5);
    const s0 = new Set<string>();
    const sAll = new Set(['pkg_0', 'pkg_1', 'pkg_2']);
    const e0 = buildCytoscapeElements(graph, files, { groupingThreshold: 10, maxClusterSize: 6, expandedFolders: s0 });
    const eAll = buildCytoscapeElements(graph, files, { groupingThreshold: 10, maxClusterSize: 6, expandedFolders: sAll });

    const listeners = new Set<(ev: { data: unknown }) => void>();
    const posted: Array<{ requestId: number; elements: cytoscape.ElementDefinition[] }> = [];
    const origWorker = (globalThis as { Worker?: unknown }).Worker;
    class FakeWorker {
      addEventListener(type: string, fn: (ev: { data: unknown }) => void) {
        if (type === 'message') listeners.add(fn);
      }
      removeEventListener(type: string, fn: (ev: { data: unknown }) => void) {
        if (type === 'message') listeners.delete(fn);
      }
      postMessage(msg: { requestId: number; elements: cytoscape.ElementDefinition[] }) {
        posted.push(msg);
      }
    }
    (globalThis as { Worker?: unknown }).Worker = FakeWorker;

    const progressEvents: boolean[] = [];
    const cy = cytoscape({ headless: true, elements: e0.elements });
    try {
      // 1. Initial layout starts (request 1)
      runLayoutOffMainThread(cy, e0.elements, 'dagre', {
        onProgress: (r) => progressEvents.push(r),
      });
      // 2. Expand all starts before request 1 finishes (request 2)
      applyIncrementalFolderChange(cy, eAll.elements, s0, sAll, 'dagre', {
        onProgress: (r) => progressEvents.push(r),
      });
      assert.equal(posted.length, 2);

      const req1 = posted[0];
      const req2 = posted[1];

      // 3. Stale request 1 finishes late with only collapsed folder positions
      const stalePositions: Record<string, { x: number; y: number }> = {
        'folder:pkg_0': { x: 10, y: 10 },
        'folder:pkg_1': { x: 20, y: 20 },
        'folder:pkg_2': { x: 30, y: 30 },
      };
      for (const fn of [...listeners]) {
        fn({ data: { requestId: req1.requestId, positions: stalePositions } });
      }
      // Must NOT have cleared isLayoutRunning to false yet
      assert.equal(progressEvents[progressEvents.length - 1], true);

      // 4. Active request 2 finishes with distinct positions for all expanded nodes
      const activePositions: Record<string, { x: number; y: number }> = {};
      let idx = 0;
      for (const el of req2.elements) {
        if (el.data?.id && !('source' in el.data)) {
          idx++;
          activePositions[el.data.id] = { x: idx * 60, y: (idx % 4) * 50 };
        }
      }
      for (const fn of [...listeners]) {
        fn({ data: { requestId: req2.requestId, positions: activePositions } });
      }

      assert.equal(progressEvents[progressEvents.length - 1], false);
      const leafNodes = cy.nodes().filter((n) => !n.isParent());
      assert.equal(leafNodes.length, 15);
      const uniqueCoords = new Set(
        leafNodes.map((n) => `${Math.round(n.position().x)},${Math.round(n.position().y)}`)
      );
      assert.equal(uniqueCoords.size, 15);
    } finally {
      cy.destroy();
      if (origWorker === undefined) {
        delete (globalThis as { Worker?: unknown }).Worker;
      } else {
        (globalThis as { Worker?: unknown }).Worker = origWorker;
      }
    }
  });

  it('preserves unaffected cluster positions and collapsed cluster center across expand and collapse', () => {
    const { graph, files } = makeGroupedFixture(3, 4);
    const s0 = new Set<string>();
    const s1 = new Set(['pkg_0']);
    const e0 = buildCytoscapeElements(graph, files, { groupingThreshold: 10, maxClusterSize: 5, expandedFolders: s0 });
    const e1 = buildCytoscapeElements(graph, files, { groupingThreshold: 10, maxClusterSize: 5, expandedFolders: s1 });

    const cy = cytoscape({ headless: true, elements: e0.elements });
    try {
      cy.getElementById('folder:pkg_0').position({ x: 150, y: 200 });
      cy.getElementById('folder:pkg_1').position({ x: 550, y: 200 });
      cy.getElementById('folder:pkg_2').position({ x: 950, y: 200 });

      applyIncrementalFolderChange(cy, e1.elements, s0, s1, 'dagre');
      assert.deepEqual(cy.getElementById('folder:pkg_1').position(), { x: 550, y: 200 });
      assert.deepEqual(cy.getElementById('folder:pkg_2').position(), { x: 950, y: 200 });

      const parentCenter = { ...cy.getElementById('folder:pkg_0').position() };
      applyIncrementalFolderChange(cy, e0.elements, s1, s0, 'dagre');

      assert.deepEqual(cy.getElementById('folder:pkg_1').position(), { x: 550, y: 200 });
      assert.deepEqual(cy.getElementById('folder:pkg_2').position(), { x: 950, y: 200 });
      assert.deepEqual(cy.getElementById('folder:pkg_0').position(), parentCenter);
    } finally {
      cy.destroy();
    }
  });

  it('Rearrange and Expand all produce identical positions with no (0,0) nodes and < 5000 px spread', () => {
    const { graph, files } = makeGroupedFixture(40, 43); // 1,720 nodes (> 1500, triggers concentric fallback)
    const allFolders = new Set(Array.from({ length: 40 }, (_, i) => `pkg_${i}`));
    const expanded = buildCytoscapeElements(graph, files, {
      groupingThreshold: 500,
      maxClusterSize: 50,
      expandedFolders: allFolders,
    });

    const cy = cytoscape({ headless: true, elements: expanded.elements });
    try {
      // Simulate Expand all layout run
      runLayoutOffMainThread(cy, expanded.elements, 'dagre', {
        padding: 40,
        minReadableZoom: 0.75,
      });
      const afterExpand = new Map<string, { x: number; y: number }>();
      cy.nodes().forEach((n) => {
        if (!n.isParent()) {
          afterExpand.set(n.id(), { ...n.position() });
        }
      });

      // Simulate Rearrange layout run (same worker/layout path)
      runLayoutOffMainThread(cy, expanded.elements, 'dagre', {
        padding: 40,
        minReadableZoom: 0.75,
      });

      let zeroNodes = 0;
      cy.nodes().forEach((n) => {
        if (!n.isParent()) {
          const pos = n.position();
          if (pos.x === 0 && pos.y === 0) zeroNodes++;
          assert.deepEqual(pos, afterExpand.get(n.id()), `Position mismatch on ${n.id()}`);
        }
      });
      assert.equal(zeroNodes, 0, 'No leaf node should remain at (0,0)');

      const bb = cy.elements().boundingBox();
      assert.ok(bb.w < 5000 && bb.h < 5000, `Expected spread < 5000 px, got ${Math.round(bb.w)}x${Math.round(bb.h)}`);
    } finally {
      cy.destroy();
    }
  });

  it('scopes concentric minNodeSpacing and nodeDimensionsIncludeLabels by largeGraph', () => {
    const smallDefault = getLayoutConfig('concentric') as Record<string, unknown>;
    const smallExplicit = getLayoutConfig('concentric', { largeGraph: false }) as Record<string, unknown>;
    const large = getLayoutConfig('concentric', { largeGraph: true }) as Record<string, unknown>;

    assert.equal(smallDefault.nodeDimensionsIncludeLabels, true);
    assert.equal(smallExplicit.nodeDimensionsIncludeLabels, true);
    assert.equal(smallDefault.minNodeSpacing, undefined);
    assert.equal(smallExplicit.minNodeSpacing, undefined);
    assert.equal(large.nodeDimensionsIncludeLabels, false);
    assert.equal(large.minNodeSpacing, 15);
  });
});

describe('Edge confidence propagation in graphElements', () => {
  it('propagates confidence on ungrouped edges and expanded grouped edges', () => {
    const nodes = [
      { id: 'pkgA/a.ts', path: 'pkgA/a.ts', language: 'TypeScript', extension: '.ts' },
      { id: 'pkgB/b.ts', path: 'pkgB/b.ts', language: 'TypeScript', extension: '.ts' },
      { id: 'pkgB/c.ts', path: 'pkgB/c.ts', language: 'TypeScript', extension: '.ts' },
    ];
    const edges = [
      {
        id: 'e-likely',
        source: 'pkgA/a.ts',
        target: 'pkgB/b.ts',
        importSource: '../pkgB/b',
        startLine: 1,
        relationType: 'DYNAMIC_IMPORT' as const,
        resolutionMethod: 'heuristic' as const,
        confidence: 'likely' as const,
      },
      {
        id: 'e-uncertain',
        source: 'pkgA/a.ts',
        target: 'pkgB/c.ts',
        importSource: '../pkgB/c',
        startLine: 2,
        relationType: 'IMPORTS' as const,
        resolutionMethod: 'heuristic' as const,
        confidence: 'uncertain' as const,
      },
    ];
    const files: AnalyzedFile[] = nodes.map((n) => ({
      path: n.path,
      language: 'TypeScript',
      extension: '.ts',
      lines: 10,
      sizeBytes: 100,
      imports: [],
      symbols: [],
    }));

    // Flat (ungrouped)
    const flat = buildCytoscapeElements({ nodes, edges }, files, { groupingThreshold: 100 });
    const flatEdges = flat.elements.filter((el) => 'source' in (el.data as Record<string, unknown>));
    assert.equal((flatEdges[0].data as Record<string, unknown>).confidence, 'likely');
    assert.equal((flatEdges[1].data as Record<string, unknown>).confidence, 'uncertain');

    // Grouped with both folders expanded
    const expanded = buildCytoscapeElements({ nodes, edges }, files, {
      groupingThreshold: 1,
      maxClusterSize: 1,
      expandedFolders: new Set(['pkgA', 'pkgB']),
    });
    const expEdges = expanded.elements.filter((el) => 'source' in (el.data as Record<string, unknown>));
    assert.equal((expEdges[0].data as Record<string, unknown>).confidence, 'likely');
    assert.equal((expEdges[1].data as Record<string, unknown>).confidence, 'uncertain');
  });

  it('aggregates .folder-edge confidence as observed if any edge is observed, likely if mixed likely/uncertain, or uncertain if all uncertain', () => {
    const nodes = [
      { id: 'pkgA/a1.ts', path: 'pkgA/a1.ts', language: 'TypeScript', extension: '.ts' },
      { id: 'pkgA/a2.ts', path: 'pkgA/a2.ts', language: 'TypeScript', extension: '.ts' },
      { id: 'pkgB/b1.ts', path: 'pkgB/b1.ts', language: 'TypeScript', extension: '.ts' },
      { id: 'pkgC/c1.ts', path: 'pkgC/c1.ts', language: 'TypeScript', extension: '.ts' },
      { id: 'pkgD/d1.ts', path: 'pkgD/d1.ts', language: 'TypeScript', extension: '.ts' },
    ];
    const edges = [
      // pkgA -> pkgB: likely + observed => observed
      {
        id: 'e1',
        source: 'pkgA/a1.ts',
        target: 'pkgB/b1.ts',
        importSource: '../pkgB/b1',
        startLine: 1,
        relationType: 'DYNAMIC_IMPORT' as const,
        resolutionMethod: 'heuristic' as const,
        confidence: 'likely' as const,
      },
      {
        id: 'e2',
        source: 'pkgA/a2.ts',
        target: 'pkgB/b1.ts',
        importSource: '../pkgB/b1',
        startLine: 1,
        relationType: 'IMPORTS' as const,
        resolutionMethod: 'ast_relative' as const,
        confidence: 'observed' as const,
      },
      // pkgA -> pkgC: uncertain + likely => likely
      {
        id: 'e3',
        source: 'pkgA/a1.ts',
        target: 'pkgC/c1.ts',
        importSource: '../pkgC/c1',
        startLine: 2,
        relationType: 'IMPORTS' as const,
        resolutionMethod: 'heuristic' as const,
        confidence: 'uncertain' as const,
      },
      {
        id: 'e4',
        source: 'pkgA/a2.ts',
        target: 'pkgC/c1.ts',
        importSource: '../pkgC/c1',
        startLine: 2,
        relationType: 'DYNAMIC_IMPORT' as const,
        resolutionMethod: 'heuristic' as const,
        confidence: 'likely' as const,
      },
      // pkgA -> pkgD: all uncertain => uncertain
      {
        id: 'e5',
        source: 'pkgA/a1.ts',
        target: 'pkgD/d1.ts',
        importSource: '../pkgD/d1',
        startLine: 3,
        relationType: 'IMPORTS' as const,
        resolutionMethod: 'heuristic' as const,
        confidence: 'uncertain' as const,
      },
    ];
    const files: AnalyzedFile[] = nodes.map((n) => ({
      path: n.path,
      language: 'TypeScript',
      extension: '.ts',
      lines: 10,
      sizeBytes: 100,
      imports: [],
      symbols: [],
    }));

    const grouped = buildCytoscapeElements({ nodes, edges }, files, {
      groupingThreshold: 1,
      maxClusterSize: 1,
      expandedFolders: new Set(),
    });
    const folderEdges = grouped.elements.filter((el) => el.classes === 'folder-edge');
    const byTarget = new Map(
      folderEdges.map((el) => [String((el.data as Record<string, unknown>).target), el.data as Record<string, unknown>])
    );

    assert.equal(byTarget.get('folder:pkgB')?.confidence, 'observed');
    assert.equal(byTarget.get('folder:pkgB')?.edgeCount, 2);
    assert.equal(byTarget.get('folder:pkgC')?.confidence, 'likely');
    assert.equal(byTarget.get('folder:pkgC')?.edgeCount, 2);
    assert.equal(byTarget.get('folder:pkgD')?.confidence, 'uncertain');
    assert.equal(byTarget.get('folder:pkgD')?.edgeCount, 1);
  });
});
