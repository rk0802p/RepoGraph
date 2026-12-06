import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AnalyzedFile } from '../src/api.js';
import {
  collectDefaultCollapsedFolders,
  expandAncestorsForFile,
  expandAncestorsForSearch,
  FILE_TREE_COLLAPSE_THRESHOLD,
} from '../src/components/explorer/fileTreeState.js';

function makeFiles(count: number): AnalyzedFile[] {
  return Array.from({ length: count }, (_, i) => ({
    path: `packages/pkg_${i % 5}/src/mod_${i}.ts`,
    language: 'TypeScript',
    extension: '.ts',
    lines: 10,
    sizeBytes: 100,
    imports: [],
    symbols: [],
  }));
}

describe('FileTree default-collapse and auto-expand state', () => {
  it('leaves folders expanded by default when file count <= 200 and collapses all ancestors above 200', () => {
    const small = collectDefaultCollapsedFolders(makeFiles(FILE_TREE_COLLAPSE_THRESHOLD));
    assert.equal(small.size, 0);

    const large = collectDefaultCollapsedFolders(makeFiles(FILE_TREE_COLLAPSE_THRESHOLD + 1));
    assert.equal(large.has('packages'), true);
    assert.equal(large.has('packages/pkg_0'), true);
    assert.equal(large.has('packages/pkg_0/src'), true);
  });

  it('auto-expands all ancestor folders when a file is selected', () => {
    const collapsed = collectDefaultCollapsedFolders(makeFiles(250));
    const next = expandAncestorsForFile(collapsed, 'packages/pkg_2/src/mod_7.ts');

    assert.equal(next.has('packages'), false);
    assert.equal(next.has('packages/pkg_2'), false);
    assert.equal(next.has('packages/pkg_2/src'), false);
    // Unrelated folders remain collapsed
    assert.equal(next.has('packages/pkg_0'), true);
    assert.equal(next.has('packages/pkg_0/src'), true);
  });

  it('auto-expands matching ancestor folders during search while keeping unrelated folders collapsed', () => {
    const collapsed = collectDefaultCollapsedFolders(makeFiles(250));
    const autoExpanded = new Set(['packages', 'packages/pkg_4', 'packages/pkg_4/src']);
    const duringSearch = expandAncestorsForSearch(collapsed, autoExpanded);

    assert.equal(duringSearch.has('packages'), false);
    assert.equal(duringSearch.has('packages/pkg_4'), false);
    assert.equal(duringSearch.has('packages/pkg_4/src'), false);
    assert.equal(duringSearch.has('packages/pkg_1'), true);
  });
});
