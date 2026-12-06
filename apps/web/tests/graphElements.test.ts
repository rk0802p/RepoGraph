import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AnalyzedFile, DependencyGraph } from '@repograph/shared-types';
import { areBuiltElementsEqual, buildCytoscapeElements } from '../src/utils/graphElements.js';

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
});
