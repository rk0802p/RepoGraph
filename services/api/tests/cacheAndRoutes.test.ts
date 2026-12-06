import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { DependencyGraph, AnalyzedFile } from '@repograph/shared-types';
import { createApp } from '../src/app.js';
import { snapshotStore, type StoredScanRecord } from '../src/services/snapshotStore.js';
import { findMonorepoRoot } from '../src/config/index.js';

function makeDummyRecord(index: number): StoredScanRecord {
  const padded = String(index).padStart(2, '0');
  const emptyGraph: DependencyGraph = {
    nodes: [],
    edges: [],
    metrics: { totalNodes: 0, totalEdges: 0, crossPackageEdges: 0 },
  };
  const emptyFiles: AnalyzedFile[] = [];

  return {
    scanId: `scan-${padded}`,
    repositoryId: `repo-${padded}`,
    repositoryName: `repo-${padded}`,
    rootDirectory: `/virtual/repos/repo-${padded}`,
    workingTreeFingerprint: `sha-${padded}`,
    branch: 'main',
    createdAt: new Date(1700000000000 + index * 1000).toISOString(),
    summary: {
      totalFiles: 0,
      totalSymbols: 0,
      totalImports: 0,
      resolvedDependencies: 0,
      externalDependencies: 0,
      unresolvedImports: 0,
      parseErrors: 0,
    },
    graph: emptyGraph,
    files: emptyFiles,
  };
}

describe('AnalysisStore LRU Eviction & Route Cache Behavior', () => {
  it('evicts the least-recently-used snapshot when capacity (20) is exceeded and cleans up indexes', () => {
    snapshotStore.clear();

    try {
      for (let i = 1; i <= 20; i++) {
        snapshotStore.save(makeDummyRecord(i));
      }
      assert.equal(snapshotStore.list().length, 20);

      // Refresh scan-01 via getByFingerprint so scan-02 becomes the LRU entry
      const refreshed = snapshotStore.getByFingerprint('/virtual/repos/repo-01', 'sha-01');
      assert.ok(refreshed, 'Expected scan-01 to be present before eviction');

      // Saving a 21st snapshot should evict scan-02, not scan-01
      snapshotStore.save(makeDummyRecord(21));

      assert.equal(snapshotStore.list().length, 20);
      assert.ok(snapshotStore.getById('scan-01'), 'Refreshed scan-01 should remain cached');
      assert.equal(snapshotStore.getById('scan-02'), undefined, 'LRU scan-02 should be evicted');
      assert.equal(
        snapshotStore.getByFingerprint('/virtual/repos/repo-02', 'sha-02'),
        undefined,
        'Evicted snapshot fingerprint index should be removed'
      );
      assert.equal(
        snapshotStore.getLatest('repo-02'),
        undefined,
        'Evicted snapshot latestByRepo index should be removed'
      );
      assert.ok(snapshotStore.getById('scan-21'), 'Newly saved scan-21 should be present');
    } finally {
      snapshotStore.clear();
    }
  });

  it('reuses cached snapshots across graph, search, ask, and impact-analysis and invalidates on fingerprint change', async () => {
    snapshotStore.clear();
    const monorepoRoot = findMonorepoRoot(process.cwd());
    const tempRepoDir = await mkdtemp(path.join(monorepoRoot, '.tmp-phase5-cache-'));
    const repoRelPath = path.basename(tempRepoDir);

    const server = http.createServer(createApp());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const baseUrl = `http://127.0.0.1:${address.port}`;

    try {
      await mkdir(path.join(tempRepoDir, '.git', 'refs', 'heads'), { recursive: true });
      await mkdir(path.join(tempRepoDir, 'src'), { recursive: true });
      await writeFile(path.join(tempRepoDir, '.git', 'HEAD'), 'ref: refs/heads/main\n', 'utf8');
      await writeFile(path.join(tempRepoDir, '.git', 'refs', 'heads', 'main'), '1111111abcdef\n', 'utf8');

      await writeFile(
        path.join(tempRepoDir, 'src', 'a.ts'),
        'export function alphaHelper(): string {\n  return "alpha";\n}\n',
        'utf8'
      );
      await writeFile(
        path.join(tempRepoDir, 'src', 'b.ts'),
        'import { alphaHelper } from "./a";\nexport function runB(): string {\n  return alphaHelper();\n}\n',
        'utf8'
      );

      // 1. Initial GET /:id/graph populates snapshotStore
      const graphRes1 = await fetch(`${baseUrl}/api/repositories/${encodeURIComponent(repoRelPath)}/graph`);
      assert.equal(graphRes1.status, 200);
      const graphBody1 = (await graphRes1.json()) as { nodes: unknown[]; edges: unknown[] };
      // 2 files + 2 exported functions = 4 graph nodes; 2 DEFINES + 1 IMPORTS + 1 CALLS = 4 edges
      assert.equal(graphBody1.nodes.length, 4);
      assert.equal(graphBody1.edges.length, 4);
      assert.equal(snapshotStore.list(repoRelPath).length, 1);

      // 2. Subsequent GET /:id/search reuses cached snapshot (still 1 snapshot)
      const searchRes1 = await fetch(
        `${baseUrl}/api/repositories/${encodeURIComponent(repoRelPath)}/search?q=alphaHelper`
      );
      assert.equal(searchRes1.status, 200);
      const searchBody1 = (await searchRes1.json()) as { results: Array<{ symbolName: string }> };
      assert.ok(searchBody1.results.some((r) => r.symbolName === 'alphaHelper'));
      assert.equal(snapshotStore.list(repoRelPath).length, 1);

      // 3. Subsequent POST /:id/ask reuses cached snapshot
      const askRes1 = await fetch(`${baseUrl}/api/repositories/${encodeURIComponent(repoRelPath)}/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: 'Where is alphaHelper defined?' }),
      });
      assert.equal(askRes1.status, 200);
      const askBody1 = (await askRes1.json()) as { confidence: string; citations: Array<{ filePath: string }> };
      assert.equal(askBody1.confidence, 'observed');
      assert.ok(askBody1.citations.some((c) => c.filePath === 'src/a.ts'));
      assert.equal(snapshotStore.list(repoRelPath).length, 1);

      // 4. Subsequent POST /:id/impact-analysis reuses cached snapshot
      const impactRes1 = await fetch(
        `${baseUrl}/api/repositories/${encodeURIComponent(repoRelPath)}/impact-analysis`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ file: 'src/a.ts' }),
        }
      );
      assert.equal(impactRes1.status, 200);
      const impactBody1 = (await impactRes1.json()) as { findings: Array<{ targetFilePath: string }> };
      assert.equal(impactBody1.findings.length, 1);
      assert.equal(impactBody1.findings[0].targetFilePath, 'src/b.ts');
      assert.equal(snapshotStore.list(repoRelPath).length, 1);

      // 5. Mutate source and git commit SHA fingerprint -> cache miss & re-analysis
      await writeFile(
        path.join(tempRepoDir, 'src', 'a.ts'),
        'export function betaHelper(): string {\n  return "beta";\n}\n',
        'utf8'
      );
      await writeFile(path.join(tempRepoDir, '.git', 'refs', 'heads', 'main'), '2222222fedcba\n', 'utf8');

      const searchRes2 = await fetch(
        `${baseUrl}/api/repositories/${encodeURIComponent(repoRelPath)}/search?q=betaHelper`
      );
      assert.equal(searchRes2.status, 200);
      const searchBody2 = (await searchRes2.json()) as { results: Array<{ symbolName: string }> };
      assert.ok(searchBody2.results.some((r) => r.symbolName === 'betaHelper'));
      assert.equal(snapshotStore.list(repoRelPath).length, 2);

      // 6. Subsequent graph, ask, and impact-analysis reuse the new 2222222 snapshot
      const graphRes2 = await fetch(`${baseUrl}/api/repositories/${encodeURIComponent(repoRelPath)}/graph`);
      assert.equal(graphRes2.status, 200);
      const askRes2 = await fetch(`${baseUrl}/api/repositories/${encodeURIComponent(repoRelPath)}/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: 'Where is betaHelper defined?' }),
      });
      assert.equal(askRes2.status, 200);
      const impactRes2 = await fetch(
        `${baseUrl}/api/repositories/${encodeURIComponent(repoRelPath)}/impact-analysis`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ file: 'src/a.ts' }),
        }
      );
      assert.equal(impactRes2.status, 200);
      assert.equal(snapshotStore.list(repoRelPath).length, 2);
    } finally {
      snapshotStore.clear();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(tempRepoDir, { recursive: true, force: true });
    }
  });

  it('returns 404 from POST /:id/impact-analysis when a nonexistent file is specified', async () => {
    snapshotStore.clear();
    const server = http.createServer(createApp());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const baseUrl = `http://127.0.0.1:${address.port}`;

    try {
      const res = await fetch(`${baseUrl}/api/repositories/RepoGraph/impact-analysis`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file: 'src/definitely-nonexistent-file-12345.ts' }),
      });
      assert.equal(res.status, 404);
      const body = (await res.json()) as { error: string };
      assert.ok(typeof body.error === 'string' && body.error.length > 0);
    } finally {
      snapshotStore.clear();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('handles 404 unknown repository and newest-first ordering on impact-reports CRUD routes', async () => {
    snapshotStore.clear();
    const server = http.createServer(createApp());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const baseUrl = `http://127.0.0.1:${address.port}`;

    try {
      const unknownGet = await fetch(`${baseUrl}/api/repositories/nonexistent-repo-xyz/impact-reports`);
      assert.equal(unknownGet.status, 404);

      const unknownPost = await fetch(`${baseUrl}/api/repositories/nonexistent-repo-xyz/impact-reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          report: {
            changedFile: 'src/a.ts',
            totalImpactedFiles: 0,
            directDependents: 0,
            transitiveDependents: 0,
            impactedFiles: [],
          },
        }),
      });
      assert.equal(unknownPost.status, 404);

      const firstRes = await fetch(`${baseUrl}/api/repositories/RepoGraph/impact-reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          report: {
            changedFile: 'src/first.ts',
            totalImpactedFiles: 1,
            directDependents: 1,
            transitiveDependents: 0,
            impactedFiles: [],
          },
        }),
      });
      assert.equal(firstRes.status, 201);
      const firstBody = (await firstRes.json()) as { id: string };

      const secondRes = await fetch(`${baseUrl}/api/repositories/RepoGraph/impact-reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          report: {
            changedFile: 'src/second.ts',
            totalImpactedFiles: 2,
            directDependents: 1,
            transitiveDependents: 1,
            impactedFiles: [],
          },
        }),
      });
      assert.equal(secondRes.status, 201);
      const secondBody = (await secondRes.json()) as { id: string };

      const listRes = await fetch(`${baseUrl}/api/repositories/RepoGraph/impact-reports`);
      assert.equal(listRes.status, 200);
      const listBody = (await listRes.json()) as {
        reports: Array<{ id: string; report: { changedFile: string } }>;
      };
      assert.equal(listBody.reports.length, 2);
      assert.equal(listBody.reports[0].id, secondBody.id);
      assert.equal(listBody.reports[0].report.changedFile, 'src/second.ts');
      assert.equal(listBody.reports[1].id, firstBody.id);
      assert.equal(listBody.reports[1].report.changedFile, 'src/first.ts');
    } finally {
      snapshotStore.clear();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('invalidates cache when editing dirty files beyond 200 entries and falls back deterministically on git status failure (COR-01)', async () => {
    const { execFileSync } = await import('node:child_process');
    const os = await import('node:os');
    const { getOrAnalyzeRepository } = await import('../src/services/repositoryAnalyzer.js');
    const { getRepositoryFingerprint } = await import('../src/services/workspaceResolver.js');

    const tmpDir = await mkdtemp(path.join(os.default.tmpdir(), 'repograph-cor01-'));
    try {
      execFileSync('git', ['init'], { cwd: tmpDir, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpDir, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: tmpDir, stdio: 'ignore' });
      await writeFile(path.join(tmpDir, 'base.ts'), 'export const base = 1;\n');
      execFileSync('git', ['add', 'base.ts'], { cwd: tmpDir, stdio: 'ignore' });
      execFileSync('git', ['commit', '-m', 'init'], { cwd: tmpDir, stdio: 'ignore' });

      for (let i = 0; i < 205; i += 1) {
        await writeFile(
          path.join(tmpDir, `f_${String(i).padStart(3, '0')}.ts`),
          `export function fn_${i}() { return ${i}; }\n`
        );
      }

      snapshotStore.clear();
      const first = await getOrAnalyzeRepository(tmpDir, 'cor01-repo');
      const target = 'f_202.ts';
      assert.deepEqual(
        first.files.find((f) => f.path === target)?.symbols.map((s) => s.name),
        ['fn_202']
      );

      await writeFile(path.join(tmpDir, target), 'export function fn_202_updated() { return 999; }\n');
      const second = await getOrAnalyzeRepository(tmpDir, 'cor01-repo');
      assert.notEqual(second.scanId, first.scanId);
      assert.deepEqual(
        second.files.find((f) => f.path === target)?.symbols.map((s) => s.name),
        ['fn_202_updated']
      );

      // Simulated git status failure/timeout/maxBuffer overflow must fall back deterministically to 'HEAD'
      const fp1 = await getRepositoryFingerprint(tmpDir, {
        execGitStatus: async () => {
          throw new Error('stdout maxBuffer length exceeded');
        },
      });
      const fp2 = await getRepositoryFingerprint(tmpDir, {
        execGitStatus: async () => {
          throw new Error('ETIMEDOUT');
        },
      });
      assert.equal(fp1.commitSha, 'HEAD');
      assert.equal(fp2.commitSha, 'HEAD');
    } finally {
      snapshotStore.clear();
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('deduplicates concurrent analyzeRepository and getOrAnalyzeRepository calls (PERF-01)', async () => {
    const os = await import('node:os');
    const { analyzeRepository, getOrAnalyzeRepository } = await import('../src/services/repositoryAnalyzer.js');

    const tmpDir = await mkdtemp(path.join(os.default.tmpdir(), 'repograph-perf01-'));
    try {
      for (let i = 0; i < 8; i += 1) {
        await writeFile(path.join(tmpDir, `m${i}.ts`), `export const x${i} = ${i};\n`);
      }

      snapshotStore.clear();
      const [directResults, cachedResults] = await Promise.all([
        Promise.all(Array.from({ length: 4 }, () => analyzeRepository(tmpDir, 'perf01-repo', { commitSha: 'sha-1' }))),
        Promise.all(Array.from({ length: 4 }, () => getOrAnalyzeRepository(tmpDir, 'perf01-repo', { commitSha: 'sha-1' }))),
      ]);

      const allIds = new Set([...directResults, ...cachedResults].map((r) => r.scanId));
      assert.equal(allIds.size, 1);
    } finally {
      snapshotStore.clear();
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('GET /:id/graph returns 404 when requested symbolId does not exist (COR-03)', async () => {
    const app = createApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${address.port}`;

    try {
      const res = await fetch(
        `${baseUrl}/api/repositories/repo-sample-01/graph?symbolId=sym:does:not:exist:1&depth=1`
      );
      assert.equal(res.status, 404);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('resolves stat-based fingerprint for a subfolder of a git repo without escaping to parent git repo (COR-01)', async () => {
    const { getRepositoryFingerprint } = await import('../src/services/workspaceResolver.js');
    const { getOrAnalyzeRepository } = await import('../src/services/repositoryAnalyzer.js');
    const subfolder = path.resolve(process.cwd(), '..', '..', 'packages', 'shared-types');
    const fp = await getRepositoryFingerprint(subfolder);
    assert.equal(fp.commitSha, 'HEAD');
    snapshotStore.clear();
    const analysis = await getOrAnalyzeRepository(subfolder, 'shared-types');
    const stored = snapshotStore.getById(analysis.scanId);
    assert.ok(stored);
    assert.match(stored.workingTreeFingerprint ?? '', /^stat-/);
    snapshotStore.clear();
  });

  it('caches immutable clone fingerprint from .repograph-meta.json without scanning (PERF-05)', async () => {
    const os = await import('node:os');
    const { getRepositoryFingerprint } = await import('../src/services/workspaceResolver.js');
    const tmpDir = await mkdtemp(path.join(os.default.tmpdir(), 'repograph-perf05-clone-'));
    try {
      await writeFile(
        path.join(tmpDir, '.repograph-meta.json'),
        JSON.stringify({ id: 'clone-123', createdAt: 1700000000000 })
      );
      const fp = await getRepositoryFingerprint(tmpDir);
      assert.equal(fp.commitSha, 'clone-clone-123-1700000000000');
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('invalidates warm local directory cache on file edit and new file addition (PERF-05)', async () => {
    const os = await import('node:os');
    const { getOrAnalyzeRepository, clearWarmDirCacheForTest } = await import(
      '../src/services/repositoryAnalyzer.js'
    );
    const tmpDir = await mkdtemp(path.join(os.default.tmpdir(), 'repograph-perf05-local-'));
    try {
      await writeFile(path.join(tmpDir, 'a.ts'), 'export const a = 1;\n');
      snapshotStore.clear();
      clearWarmDirCacheForTest();

      const first = await getOrAnalyzeRepository(tmpDir, 'perf05-local');
      const warm = await getOrAnalyzeRepository(tmpDir, 'perf05-local');
      assert.equal(warm.scanId, first.scanId);

      // Edit existing file (changes size/mtimeMs) -> must invalidate
      await writeFile(path.join(tmpDir, 'a.ts'), 'export const aUpdated = 12345;\n');
      const afterEdit = await getOrAnalyzeRepository(tmpDir, 'perf05-local');
      assert.notEqual(afterEdit.scanId, first.scanId);

      // Add new file (changes dir mtimeMs) -> must invalidate
      await writeFile(path.join(tmpDir, 'b.ts'), 'export const b = 2;\n');
      const afterAdd = await getOrAnalyzeRepository(tmpDir, 'perf05-local');
      assert.notEqual(afterAdd.scanId, afterEdit.scanId);
      assert.equal(afterAdd.totalFiles, 2);
    } finally {
      snapshotStore.clear();
      clearWarmDirCacheForTest();
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('invalidates warm local directory cache on root and nested .gitignore edits (PERF-05)', async () => {
    const os = await import('node:os');
    const { getOrAnalyzeRepository, clearWarmDirCacheForTest } = await import(
      '../src/services/repositoryAnalyzer.js'
    );
    const tmpDir = await mkdtemp(path.join(os.default.tmpdir(), 'repograph-perf05-gitignore-'));
    try {
      await mkdir(path.join(tmpDir, 'nested'), { recursive: true });
      await writeFile(path.join(tmpDir, '.gitignore'), '');
      await writeFile(path.join(tmpDir, 'nested', '.gitignore'), '');
      await writeFile(path.join(tmpDir, 'keep.ts'), 'export const keep = 1;\n');
      await writeFile(path.join(tmpDir, 'ignoredByRoot.ts'), 'export const r = 2;\n');
      await writeFile(path.join(tmpDir, 'nested', 'ignoredByNested.ts'), 'export const n = 3;\n');

      snapshotStore.clear();
      clearWarmDirCacheForTest();
      const first = await getOrAnalyzeRepository(tmpDir, 'perf05-gitignore');
      assert.equal(first.totalFiles, 3);

      // Edit root .gitignore to ignore ignoredByRoot.ts
      await writeFile(path.join(tmpDir, '.gitignore'), 'ignoredByRoot.ts\n');
      const afterRootEdit = await getOrAnalyzeRepository(tmpDir, 'perf05-gitignore');
      assert.notEqual(afterRootEdit.scanId, first.scanId);
      assert.equal(afterRootEdit.totalFiles, 2);

      // Edit nested .gitignore to ignore ignoredByNested.ts
      await writeFile(path.join(tmpDir, 'nested', '.gitignore'), 'ignoredByNested.ts\n');
      const afterNestedEdit = await getOrAnalyzeRepository(tmpDir, 'perf05-gitignore');
      assert.notEqual(afterNestedEdit.scanId, afterRootEdit.scanId);
      assert.equal(afterNestedEdit.totalFiles, 1);
    } finally {
      snapshotStore.clear();
      clearWarmDirCacheForTest();
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('invalidates warm local directory cache on same-size-same-mtime edits via ctimeMs (PERF-05)', async () => {
    const os = await import('node:os');
    const { statSync, utimesSync } = await import('node:fs');
    const { getOrAnalyzeRepository, clearWarmDirCacheForTest } = await import(
      '../src/services/repositoryAnalyzer.js'
    );
    const tmpDir = await mkdtemp(path.join(os.default.tmpdir(), 'repograph-perf05-mtime-'));
    try {
      const target = path.join(tmpDir, 'same.ts');
      await writeFile(target, 'export const valA = 1;\n');
      const origStat = statSync(target);

      snapshotStore.clear();
      clearWarmDirCacheForTest();
      const first = await getOrAnalyzeRepository(tmpDir, 'perf05-mtime');
      assert.deepEqual(
        first.files[0]?.symbols.map((s) => s.name),
        ['valA']
      );

      // Overwrite with exact same byte length and restore original atime/mtime
      await writeFile(target, 'export const valB = 2;\n');
      utimesSync(target, origStat.atime, origStat.mtime);

      const afterEdit = await getOrAnalyzeRepository(tmpDir, 'perf05-mtime');
      assert.notEqual(afterEdit.scanId, first.scanId);
      assert.deepEqual(
        afterEdit.files[0]?.symbols.map((s) => s.name),
        ['valB']
      );
    } finally {
      snapshotStore.clear();
      clearWarmDirCacheForTest();
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('invalidates warm local directory cache when adding or deleting files in nested dirs (PERF-05)', async () => {
    const os = await import('node:os');
    const { getOrAnalyzeRepository, clearWarmDirCacheForTest } = await import(
      '../src/services/repositoryAnalyzer.js'
    );
    const tmpDir = await mkdtemp(path.join(os.default.tmpdir(), 'repograph-perf05-nested-'));
    try {
      await mkdir(path.join(tmpDir, 'deep', 'sub'), { recursive: true });
      await writeFile(path.join(tmpDir, 'deep', 'sub', 'one.ts'), 'export const one = 1;\n');

      snapshotStore.clear();
      clearWarmDirCacheForTest();
      const first = await getOrAnalyzeRepository(tmpDir, 'perf05-nested');
      assert.equal(first.totalFiles, 1);

      // Add file in nested dir
      await writeFile(path.join(tmpDir, 'deep', 'sub', 'two.ts'), 'export const two = 2;\n');
      const afterAdd = await getOrAnalyzeRepository(tmpDir, 'perf05-nested');
      assert.notEqual(afterAdd.scanId, first.scanId);
      assert.equal(afterAdd.totalFiles, 2);

      // Delete file in nested dir
      await rm(path.join(tmpDir, 'deep', 'sub', 'one.ts'));
      const afterDelete = await getOrAnalyzeRepository(tmpDir, 'perf05-nested');
      assert.notEqual(afterDelete.scanId, afterAdd.scanId);
      assert.equal(afterDelete.totalFiles, 1);
    } finally {
      snapshotStore.clear();
      clearWarmDirCacheForTest();
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('resolves aliased imports, barrel re-exports, wildcard re-exports, and obj.method() in CALLS edges (COR-02)', async () => {
    const os = await import('node:os');
    const { getOrAnalyzeRepository } = await import('../src/services/repositoryAnalyzer.js');
    const { resolveSymbolEdgesForGraph } = await import('../src/routes/graph.js');
    const tmpDir = await mkdtemp(path.join(os.default.tmpdir(), 'repograph-cor02-'));

    try {
      await writeFile(
        path.join(tmpDir, 'target.ts'),
        [
          'export function realFn() { return 1; }',
          'export function starFn() { return 2; }',
          'export class Worker {',
          '  work() { return 3; }',
          '}',
        ].join('\n')
      );
      await writeFile(
        path.join(tmpDir, 'barrel.ts'),
        [
          "export { realFn, realFn as renamedBarrelFn } from './target';",
          "export * from './target';",
        ].join('\n')
      );
      await writeFile(
        path.join(tmpDir, 'callerDirect.ts'),
        [
          "import { realFn, starFn, Worker } from './target';",
          'export function runDirect() {',
          '  const w = new Worker();',
          '  return realFn() + starFn() + w.work();',
          '}',
        ].join('\n')
      );
      await writeFile(
        path.join(tmpDir, 'callerAliasedAndBarreled.ts'),
        [
          "import { realFn as aliasedFn } from './target';",
          "import { renamedBarrelFn, starFn as barreledStar } from './barrel';",
          "import { Worker as AliasedWorker } from './target';",
          'export function runAliased() {',
          '  const w = new AliasedWorker();',
          '  return aliasedFn() + renamedBarrelFn() + barreledStar() + w.work();',
          '}',
        ].join('\n')
      );

      snapshotStore.clear();
      const analysis = await getOrAnalyzeRepository(tmpDir, 'cor02-repo');
      const symbolsByFileAndName = new Map<
        string,
        Map<string, { id: string; filePath: string; name: string; kind: 'function' | 'class' | 'interface' | 'type' | 'variable'; isExported: boolean }>
      >();
      for (const file of analysis.files) {
        const symMap = new Map();
        for (const sym of file.symbols) {
          symMap.set(sym.name, {
            id: `sym:${file.path}:${sym.name}:${sym.kind}:${sym.startLine}`,
            filePath: file.path,
            name: sym.name,
            kind: sym.kind,
            isExported: Boolean(sym.isExported),
          });
        }
        symbolsByFileAndName.set(file.path, symMap);
      }

      const callEdges = resolveSymbolEdgesForGraph(analysis.files, symbolsByFileAndName).filter(
        (e) => e.relationType === 'CALLS'
      );
      const directTargets = new Set(
        callEdges
          .filter((e) => e.sourceId.includes('callerDirect.ts:runDirect'))
          .map((e) => e.targetId.split(':').slice(1, 3).join(':'))
      );
      const aliasedTargets = new Set(
        callEdges
          .filter((e) => e.sourceId.includes('callerAliasedAndBarreled.ts:runAliased'))
          .map((e) => e.targetId.split(':').slice(1, 3).join(':'))
      );

      assert.deepEqual(directTargets, new Set(['target.ts:realFn', 'target.ts:starFn', 'target.ts:Worker.work']));
      assert.deepEqual(aliasedTargets, directTargets);
    } finally {
      snapshotStore.clear();
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
