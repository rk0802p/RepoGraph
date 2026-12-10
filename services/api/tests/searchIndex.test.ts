import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { searchIndex } from '../src/services/searchIndex.js';

describe('searchIndex (PERF-03)', () => {
  afterEach(() => {
    searchIndex.clear();
  });

  it('pins identical search and citation results without duplicate contentLower/lines storage', () => {
    const scanId = 'perf-03-pin';
    searchIndex.set(scanId, [
      {
        path: 'src/alpha/helper.ts',
        content: [
          'export function computeScore(x: number): number {',
          '  const bonus = 42;',
          '  return x + bonus;',
          '}',
          '// trailing note: uniqueMarkerToken',
        ].join('\n'),
        symbols: [
          {
            name: 'computeScore',
            kind: 'function',
            startLine: 1,
            endLine: 4,
          },
        ],
      },
      {
        path: 'src/beta/runner.ts',
        content: [
          'import { computeScore } from "../alpha/helper";',
          'export function runTask() {',
          '  return computeScore(10);',
          '}',
        ].join('\n'),
        symbols: [
          {
            name: 'runTask',
            kind: 'function',
            startLine: 2,
            endLine: 4,
          },
        ],
      },
    ]);

    const symRes = searchIndex.search(scanId, 'computeScore', 50);
    assert.equal(symRes.totalMatches, 3);
    assert.equal(symRes.results[0].symbolName, 'computeScore');
    assert.equal(symRes.results[0].score, 1.0);
    assert.deepEqual(symRes.results[0].lineSpan, { start: 1, end: 4 });
    assert.ok(symRes.results[0].snippet.includes('const bonus = 42;'));

    const textRes = searchIndex.search(scanId, 'uniqueMarkerToken', 50);
    assert.equal(textRes.totalMatches, 1);
    assert.equal(textRes.results[0].filePath, 'src/alpha/helper.ts');
    assert.deepEqual(textRes.results[0].lineSpan, { start: 5, end: 5 });
    assert.equal(textRes.results[0].score, 0.6);
    assert.equal(textRes.results[0].matchReason, 'Text occurrence at line 5');
    assert.ok(textRes.results[0].snippet.includes('// trailing note: uniqueMarkerToken'));

    const pathRes = searchIndex.search(scanId, 'runner.ts', 50);
    assert.equal(pathRes.totalMatches, 1);
    assert.equal(pathRes.results[0].filePath, 'src/beta/runner.ts');
    assert.equal(pathRes.results[0].score, 0.75);
    assert.deepEqual(pathRes.results[0].lineSpan, { start: 1, end: 1 });

    const citations = searchIndex.queryCitations(scanId, ['computescore', 'alpha']);
    assert.ok(citations.matchedSymbols.includes('computeScore'));
    assert.equal(citations.citations[0].filePath, 'src/alpha/helper.ts');
    assert.equal(citations.citations[0].symbolName, 'computeScore');
    assert.ok(citations.citations[0].snippet.includes('export function computeScore'));
  });
});
