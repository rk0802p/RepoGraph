import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { findMonorepoRoot } from '../src/config/index.js';
import { snapshotStore } from '../src/services/snapshotStore.js';

test('POST and GET /api/repositories/:id/impact-reports persist and retrieve saved reports', async () => {
  snapshotStore.clear();

  const server = http.createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const sampleReport = {
      changedFile: 'packages/shared-types/src/index.ts',
      totalImpactedFiles: 2,
      directDependents: 1,
      transitiveDependents: 1,
      impactedFiles: [
        {
          path: 'services/api/src/routes/analysis.ts',
          relationship: 'direct' as const,
          distance: 1,
          importLine: 1,
          dependencyChain: [
            'packages/shared-types/src/index.ts',
            'services/api/src/routes/analysis.ts',
          ],
        },
        {
          path: 'services/api/src/app.ts',
          relationship: 'transitive' as const,
          distance: 2,
          importLine: 1,
          dependencyChain: [
            'packages/shared-types/src/index.ts',
            'services/api/src/routes/analysis.ts',
            'services/api/src/app.ts',
          ],
        },
      ],
    };

    const invalidRes = await fetch(
      `${baseUrl}/api/repositories/RepoGraph/impact-reports`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }
    );
    assert.equal(invalidRes.status, 400);

    const postRes = await fetch(
      `${baseUrl}/api/repositories/RepoGraph/impact-reports`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ report: sampleReport }),
      }
    );
    assert.equal(postRes.status, 201);
    const postBody = (await postRes.json()) as {
      id: string;
      repositoryId: string;
      report: { changedFile: string; totalImpactedFiles: number };
    };
    const expectedRepoName = path.basename(findMonorepoRoot(process.cwd()));
    assert.ok(postBody.id.startsWith('impact-'));
    assert.equal(postBody.repositoryId, expectedRepoName);
    assert.equal(postBody.report.changedFile, sampleReport.changedFile);
    assert.equal(postBody.report.totalImpactedFiles, 2);

    const getRes = await fetch(
      `${baseUrl}/api/repositories/RepoGraph/impact-reports`
    );
    assert.equal(getRes.status, 200);
    const getBody = (await getRes.json()) as {
      repository: string;
      reports: Array<{ id: string }>;
    };
    assert.equal(getBody.repository, expectedRepoName);
    assert.equal(getBody.reports.length, 1);
    assert.equal(getBody.reports[0].id, postBody.id);
  } finally {
    snapshotStore.clear();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
