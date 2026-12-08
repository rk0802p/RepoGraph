import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { mapCodeSymbolKind, type IndexedSymbol } from '@repograph/shared-types';
import { getOrAnalyzeRepository } from '../src/services/repositoryAnalyzer.js';
import { snapshotStore } from '../src/services/snapshotStore.js';
import { resolveSymbolEdgesForGraph } from '../src/routes/graph.js';
import { buildDependencyGraph } from '../src/services/dependencyGraph.js';
import { analyzeChangeImpact } from '../src/services/impactAnalyzer.js';
import type { AnalyzedFile } from '../src/services/repositoryAnalyzer.js';

function buildSymbolLookup(
  files: AnalyzedFile[]
): Map<string, Map<string, IndexedSymbol>> {
  const symbolsByFileAndName = new Map<string, Map<string, IndexedSymbol>>();
  for (const file of files) {
    const symMap = new Map<string, IndexedSymbol>();
    for (const sym of file.symbols) {
      symMap.set(sym.name, {
        id: `sym:${file.path}:${sym.name}:${sym.kind}:${sym.startLine}`,
        fileId: file.path,
        revisionId: 'HEAD',
        name: sym.name,
        qualifiedName: `${file.path}#${sym.name}`,
        kind: mapCodeSymbolKind(sym.kind),
        span: {
          startLine: sym.startLine,
          startColumn: 0,
          endLine: sym.endLine,
          endColumn: 0,
        },
        isExported: Boolean(sym.isExported),
      });
    }
    symbolsByFileAndName.set(file.path, symMap);
  }
  return symbolsByFileAndName;
}

describe('COR-02 edge confidence hardening & negative parser cases', () => {
  it('marks untyped obj.method() calls as likely/heuristic while keeping typed calls observed', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'repograph-cor02-inferred-'));
    try {
      await writeFile(
        path.join(tmpDir, 'worker.ts'),
        [
          'export class Worker {',
          '  work() { return 42; }',
          '}',
        ].join('\n')
      );
      await writeFile(
        path.join(tmpDir, 'untypedCaller.ts'),
        [
          "import { Worker } from './worker';",
          'export function getUntyped(): unknown { return new Worker(); }',
          'export function callUntyped(obj: any) {',
          '  return obj.work();',
          '}',
        ].join('\n')
      );
      await writeFile(
        path.join(tmpDir, 'typedCaller.ts'),
        [
          "import { Worker } from './worker';",
          'export function callTyped() {',
          '  const w = new Worker();',
          '  return w.work();',
          '}',
        ].join('\n')
      );

      snapshotStore.clear();
      const analysis = await getOrAnalyzeRepository(tmpDir, 'cor02-inferred');
      const syms = buildSymbolLookup(analysis.files);
      const edges = resolveSymbolEdgesForGraph(analysis.files, syms).filter(
        (e) => e.relationType === 'CALLS'
      );

      const untypedEdge = edges.find(
        (e) =>
          e.sourceId.includes('untypedCaller.ts:callUntyped') &&
          e.targetId.includes('worker.ts:Worker.work')
      );
      assert.ok(untypedEdge, 'Expected heuristic edge for untyped obj.work()');
      assert.equal(untypedEdge.confidence, 'likely');
      assert.equal(untypedEdge.resolutionMethod, 'heuristic');

      const typedEdge = edges.find(
        (e) =>
          e.sourceId.includes('typedCaller.ts:callTyped') &&
          e.targetId.includes('worker.ts:Worker.work')
      );
      assert.ok(typedEdge, 'Expected observed edge for typed w.work()');
      assert.equal(typedEdge.confidence, 'observed');
      assert.equal(typedEdge.resolutionMethod, 'ast_syntax');
    } finally {
      snapshotStore.clear();
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('handles aliased imports cleanly and downgrades multi-export wildcard collisions to likely', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'repograph-cor02-collision-'));
    try {
      await writeFile(
        path.join(tmpDir, 'modA.ts'),
        'export function collide() { return "A"; }\nexport function uniqueA() { return 1; }\n'
      );
      await writeFile(
        path.join(tmpDir, 'modB.ts'),
        'export function collide() { return "B"; }\n'
      );
      await writeFile(
        path.join(tmpDir, 'aliasedCaller.ts'),
        [
          "import { collide as fromA } from './modA';",
          "import { collide } from './modB';",
          'export function runAliased() {',
          '  return collide() + fromA();',
          '}',
        ].join('\n')
      );
      await writeFile(
        path.join(tmpDir, 'ambiguousCaller.ts'),
        [
          "import './modA';",
          "import './modB';",
          'export function runAmbiguous() {',
          '  return collide();',
          '}',
        ].join('\n')
      );

      snapshotStore.clear();
      const analysis = await getOrAnalyzeRepository(tmpDir, 'cor02-collision');
      const syms = buildSymbolLookup(analysis.files);
      const edges = resolveSymbolEdgesForGraph(analysis.files, syms).filter(
        (e) => e.relationType === 'CALLS'
      );

      const aliasedEdges = edges.filter((e) =>
        e.sourceId.includes('aliasedCaller.ts:runAliased')
      );
      const edgeToB = aliasedEdges.find((e) => e.targetId.includes('modB.ts:collide'));
      const edgeToA = aliasedEdges.find((e) => e.targetId.includes('modA.ts:collide'));
      assert.ok(edgeToB, 'Explicitly bound collide() should resolve to modB');
      assert.equal(edgeToB.confidence, 'observed');
      assert.ok(edgeToA, 'Aliased fromA() should resolve to modA');
      assert.equal(edgeToA.confidence, 'observed');

      const ambiguousEdges = edges.filter((e) =>
        e.sourceId.includes('ambiguousCaller.ts:runAmbiguous')
      );
      for (const edge of ambiguousEdges) {
        assert.notEqual(
          edge.confidence,
          'observed',
          'Ambiguous side-effect/wildcard collision must never be marked observed'
        );
        assert.equal(edge.confidence, 'likely');
      }
    } finally {
      snapshotStore.clear();
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('does not create false observed dependencies for shadowed local object literals or local classes', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'repograph-cor02-shadow-'));
    try {
      await writeFile(
        path.join(tmpDir, 'unrelated.ts'),
        [
          'export function run() { return "external"; }',
          'export class ExternalParser {',
          '  parse() { return "external-parse"; }',
          '}',
        ].join('\n')
      );
      await writeFile(
        path.join(tmpDir, 'localShadow.ts'),
        [
          "import { run, ExternalParser } from './unrelated';",
          'class LocalParser {',
          '  parse() { return "local-parse"; }',
          '}',
          'const localObj = {',
          '  run() { return "local-run"; },',
          '};',
          'export function executeLocal() {',
          '  const p = new LocalParser();',
          '  return p.parse() + localObj.run();',
          '}',
          'export function keepImportUsed() {',
          '  return ExternalParser;',
          '}',
        ].join('\n')
      );

      snapshotStore.clear();
      const analysis = await getOrAnalyzeRepository(tmpDir, 'cor02-shadow');
      const syms = buildSymbolLookup(analysis.files);
      const edges = resolveSymbolEdgesForGraph(analysis.files, syms).filter(
        (e) =>
          e.relationType === 'CALLS' &&
          e.sourceId.includes('localShadow.ts:executeLocal')
      );

      const falseExternalRun = edges.find((e) => e.targetId.includes('unrelated.ts:run'));
      const falseExternalParse = edges.find((e) =>
        e.targetId.includes('unrelated.ts:ExternalParser.parse')
      );
      assert.equal(falseExternalRun, undefined, 'localObj.run() must not link to unrelated.ts:run');
      assert.equal(
        falseExternalParse,
        undefined,
        'LocalParser.parse() must not link to ExternalParser.parse'
      );

      const localParseEdge = edges.find((e) =>
        e.targetId.includes('localShadow.ts:LocalParser.parse')
      );
      assert.ok(localParseEdge, 'LocalParser.parse() should resolve locally');
      assert.equal(localParseEdge.confidence, 'observed');
    } finally {
      snapshotStore.clear();
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('keeps direct named re-exports observed and degrades ambiguous wildcard barrel collisions to likely', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'repograph-cor02-barrel-'));
    try {
      await writeFile(
        path.join(tmpDir, 'sourceA.ts'),
        'export function directFn() { return 1; }\nexport function starCollide() { return "A"; }\n'
      );
      await writeFile(
        path.join(tmpDir, 'sourceB.ts'),
        'export function starCollide() { return "B"; }\n'
      );
      await writeFile(
        path.join(tmpDir, 'barrel.ts'),
        [
          "export { directFn } from './sourceA';",
          "export * from './sourceA';",
          "export * from './sourceB';",
        ].join('\n')
      );
      await writeFile(
        path.join(tmpDir, 'consumer.ts'),
        [
          "import { directFn, starCollide } from './barrel';",
          'export function useBarrel() {',
          '  return directFn() + String(starCollide());',
          '}',
        ].join('\n')
      );

      snapshotStore.clear();
      const analysis = await getOrAnalyzeRepository(tmpDir, 'cor02-barrel');
      const syms = buildSymbolLookup(analysis.files);
      const edges = resolveSymbolEdgesForGraph(analysis.files, syms).filter(
        (e) =>
          e.relationType === 'CALLS' &&
          e.sourceId.includes('consumer.ts:useBarrel')
      );

      const directEdge = edges.find((e) => e.targetId.includes('sourceA.ts:directFn'));
      assert.ok(directEdge, 'Direct named re-export should resolve');
      assert.equal(directEdge.confidence, 'observed');
      assert.equal(directEdge.resolutionMethod, 'ast_syntax');

      const wildcardEdge = edges.find((e) => e.targetId.includes('starCollide'));
      assert.ok(wildcardEdge, 'Wildcard re-export should resolve a candidate');
      assert.equal(wildcardEdge.confidence, 'likely');
      assert.equal(wildcardEdge.resolutionMethod, 'heuristic');
    } finally {
      snapshotStore.clear();
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('preserves observed vs likely confidence across dependencyGraph and reverse-BFS impact paths', () => {
    const mockFiles: AnalyzedFile[] = [
      {
        path: 'src/core.ts',
        language: 'TypeScript',
        extension: '.ts',
        symbols: [],
        imports: [],
        resolvedImports: [],
        dependencies: [],
      },
      {
        path: 'src/staticConsumer.ts',
        language: 'TypeScript',
        extension: '.ts',
        symbols: [],
        imports: [{ source: './core', startLine: 1 }],
        resolvedImports: [
          {
            source: './core',
            startLine: 1,
            resolvedPath: 'src/core.ts',
            resolutionMethod: 'ast_relative',
          },
        ],
        dependencies: ['src/core.ts'],
      },
      {
        path: 'src/dynamicConsumer.ts',
        language: 'TypeScript',
        extension: '.ts',
        symbols: [],
        imports: [{ source: './core', startLine: 2, isDynamic: true }],
        resolvedImports: [
          {
            source: './core',
            startLine: 2,
            resolvedPath: 'src/core.ts',
            resolutionMethod: 'ast_relative',
            isDynamic: true,
          },
        ],
        dependencies: ['src/core.ts'],
      },
      {
        path: 'src/topFromDynamic.ts',
        language: 'TypeScript',
        extension: '.ts',
        symbols: [],
        imports: [{ source: './dynamicConsumer', startLine: 1 }],
        resolvedImports: [
          {
            source: './dynamicConsumer',
            startLine: 1,
            resolvedPath: 'src/dynamicConsumer.ts',
            resolutionMethod: 'ast_relative',
          },
        ],
        dependencies: ['src/dynamicConsumer.ts'],
      },
    ];

    const graph = buildDependencyGraph(mockFiles);
    const staticEdge = graph.edges.find((e) => e.source === 'src/staticConsumer.ts');
    const dynamicEdge = graph.edges.find((e) => e.source === 'src/dynamicConsumer.ts');
    assert.equal(staticEdge?.confidence, 'observed');
    assert.equal(dynamicEdge?.confidence, 'likely');

    const impact = analyzeChangeImpact(graph, 'src/core.ts');
    assert.equal(impact.success, true);
    if (!impact.success) return;

    const byPath = new Map(impact.report.impactedFiles.map((f) => [f.path, f]));
    assert.equal(byPath.get('src/staticConsumer.ts')?.confidence, 'observed');
    assert.equal(byPath.get('src/dynamicConsumer.ts')?.confidence, 'likely');
    assert.equal(
      byPath.get('src/topFromDynamic.ts')?.confidence,
      'likely',
      'Transitive path through a likely edge must not overstate certainty as observed'
    );
  });
});
