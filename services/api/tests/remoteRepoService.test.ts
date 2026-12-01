import { describe, it, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Server } from 'node:http';
import { createApp } from '../src/app.js';
import {
  clearCloneCache,
  cloneRemoteRepository,
  evictStaleClones,
  RemoteRepoError,
  validateGitHubRepoUrl,
} from '../src/services/remoteRepoService.js';
import { resolveRepository } from '../src/services/workspaceResolver.js';

describe('Remote GitHub Repository Security & Clone Service', () => {
  let server: Server;
  let baseUrl: string;

  before(async () => {
    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const address = server.address();
        if (address && typeof address === 'object') {
          baseUrl = `http://localhost:${address.port}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    await clearCloneCache();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  afterEach(async () => {
    await clearCloneCache();
  });

  it('accepts valid https://github.com/<owner>/<repo>(.git)? URLs', () => {
    const plain = validateGitHubRepoUrl('https://github.com/rk0802p/RepoGraph');
    assert.equal(plain.owner, 'rk0802p');
    assert.equal(plain.repo, 'RepoGraph');
    assert.equal(plain.canonicalUrl, 'https://github.com/rk0802p/RepoGraph');
    assert.equal(plain.sanitizedUrl, 'https://github.com/rk0802p/RepoGraph.git');
    assert.ok(plain.id.startsWith('repo-gh-'));

    const withGit = validateGitHubRepoUrl('https://github.com/vercel/next.js.git');
    assert.equal(withGit.owner, 'vercel');
    assert.equal(withGit.repo, 'next.js');
    assert.equal(withGit.canonicalUrl, 'https://github.com/vercel/next.js');
  });

  it('rejects disallowed protocols, localhost, private IPs, and command-injection payloads via HTTP 400/403', async () => {
    const maliciousUrls = [
      { url: 'file:///etc/passwd', expectedStatus: [400, 403] },
      { url: 'ssh://git@github.com/owner/repo.git', expectedStatus: [400, 403] },
      { url: 'git://github.com/owner/repo.git', expectedStatus: [400, 403] },
      { url: 'http://github.com/owner/repo', expectedStatus: [400, 403] },
      { url: 'https://localhost/owner/repo', expectedStatus: [400, 403] },
      { url: 'https://127.0.0.1/owner/repo', expectedStatus: [400, 403] },
      { url: 'https://10.0.0.1/owner/repo', expectedStatus: [400, 403] },
      { url: 'https://172.16.0.1/owner/repo', expectedStatus: [400, 403] },
      { url: 'https://192.168.1.1/owner/repo', expectedStatus: [400, 403] },
      { url: 'https://169.254.169.254/latest/meta-data', expectedStatus: [400, 403] },
      { url: 'https://[::1]/owner/repo', expectedStatus: [400, 403] },
      { url: 'https://github.com/owner/repo;rm -rf /', expectedStatus: [400] },
      { url: 'https://github.com/owner/repo$(whoami)', expectedStatus: [400] },
      { url: 'https://github.com/owner/`id`', expectedStatus: [400] },
      { url: 'https://github.com/owner/repo&&ls', expectedStatus: [400] },
      { url: 'https://github.com/owner/repo|cat', expectedStatus: [400] },
      { url: 'https://github.com/owner/repo?foo=bar', expectedStatus: [400] },
      { url: 'https://github.com/owner/repo#frag', expectedStatus: [400] },
      { url: 'https://user:token@github.com/owner/repo', expectedStatus: [400] },
      { url: 'https://github.com:8443/owner/repo', expectedStatus: [400] },
      { url: 'https://github.com/../repo', expectedStatus: [400] },
      { url: '', expectedStatus: [400] },
    ];

    for (const testCase of maliciousUrls) {
      const res = await fetch(`${baseUrl}/api/repositories/clone-analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: testCase.url }),
      });

      assert.ok(
        testCase.expectedStatus.includes(res.status),
        `Expected status ${testCase.expectedStatus.join('/')} for "${testCase.url}", got ${res.status}`
      );
      const body = await res.json();
      assert.ok(typeof body.error === 'string' && body.error.length > 0);
    }
  });

  it('clones with hardened git flags, enforces size/file limits (413), and supports all repo endpoints', async () => {
    let capturedFile = '';
    let capturedArgs: readonly string[] = [];
    let capturedEnv: NodeJS.ProcessEnv | undefined;
    let capturedTimeout = 0;

    const entry = await cloneRemoteRepository('https://github.com/example/sample-lib', {
      execFileFn: async (file, args, opts) => {
        capturedFile = file;
        capturedArgs = args;
        capturedEnv = opts.env;
        capturedTimeout = opts.timeout;

        const targetDir = args[args.length - 1];
        await mkdir(path.join(targetDir, 'src'), { recursive: true });
        await writeFile(
          path.join(targetDir, 'src', 'math.ts'),
          'export function add(a: number, b: number) { return a + b; }\n',
          'utf8'
        );
        await writeFile(
          path.join(targetDir, 'src', 'app.ts'),
          'import { add } from "./math";\nexport function run() { return add(1, 2); }\n',
          'utf8'
        );
        return { stdout: '', stderr: '' };
      },
    });

    assert.equal(capturedFile, 'git');
    assert.deepEqual(capturedArgs.slice(0, 8), [
      'clone',
      '--depth=1',
      '--single-branch',
      '--no-tags',
      '-c',
      'core.symlinks=false',
      '--filter=blob:limit=2m',
      '--',
    ]);
    assert.equal(capturedArgs[8], 'https://github.com/example/sample-lib.git');
    assert.equal(capturedEnv?.GIT_TERMINAL_PROMPT, '0');
    assert.equal(capturedTimeout, 60_000);
    assert.ok(existsSync(entry.targetDir));

    // Verify resolveRepository resolves the cloned repo ID
    const resolved = await resolveRepository(entry.id);
    assert.ok(!('error' in resolved), 'Expected cloned repository ID to resolve');

    // Verify GET /:id/file, GET /:id/graph, GET /:id/search, and POST /:id/impact-analysis
    const fileRes = await fetch(
      `${baseUrl}/api/repositories/${encodeURIComponent(entry.id)}/file?path=src/math.ts`
    );
    assert.equal(fileRes.status, 200);
    const fileBody = await fileRes.json();
    assert.ok(fileBody.content.includes('export function add'));

    const graphRes = await fetch(
      `${baseUrl}/api/repositories/${encodeURIComponent(entry.id)}/graph`
    );
    assert.equal(graphRes.status, 200);
    const graphBody = await graphRes.json();
    assert.ok(Array.isArray(graphBody.nodes) && graphBody.nodes.length >= 2);

    const searchRes = await fetch(
      `${baseUrl}/api/repositories/${encodeURIComponent(entry.id)}/search?q=add`
    );
    assert.equal(searchRes.status, 200);
    const searchBody = await searchRes.json();
    assert.ok(Array.isArray(searchBody.results) && searchBody.results.length >= 1);

    const impactRes = await fetch(
      `${baseUrl}/api/repositories/${encodeURIComponent(entry.id)}/impact-analysis`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file: 'src/math.ts' }),
      }
    );
    assert.equal(impactRes.status, 200);
    const impactBody = await impactRes.json();
    assert.ok(Array.isArray(impactBody.findings) && impactBody.findings.length >= 1);
  });

  it('rejects clones exceeding MAX_FILE_COUNT with 413 and deletes temp directory', async () => {
    let createdTargetDir = '';

    await assert.rejects(
      async () => {
        await cloneRemoteRepository('https://github.com/example/too-many-files', {
          maxFiles: 1,
          execFileFn: async (_file, args) => {
            createdTargetDir = args[args.length - 1];
            await mkdir(createdTargetDir, { recursive: true });
            await writeFile(path.join(createdTargetDir, 'a.ts'), 'export const a = 1;', 'utf8');
            await writeFile(path.join(createdTargetDir, 'b.ts'), 'export const b = 2;', 'utf8');
            return { stdout: '', stderr: '' };
          },
        });
      },
      (err: unknown) => {
        assert.ok(err instanceof RemoteRepoError);
        assert.equal(err.statusCode, 413);
        return true;
      }
    );

    assert.ok(createdTargetDir.length > 0);
    assert.equal(existsSync(createdTargetDir), false);
  });

  it('evicts stale clones when TTL expires', async () => {
    const entry = await cloneRemoteRepository('https://github.com/example/evict-me', {
      execFileFn: async (_file, args) => {
        const targetDir = args[args.length - 1];
        await mkdir(targetDir, { recursive: true });
        await writeFile(path.join(targetDir, 'index.ts'), 'export const x = 1;', 'utf8');
        return { stdout: '', stderr: '' };
      },
    });

    assert.ok(existsSync(entry.targetDir));
    // Force TTL eviction with ttlMs = -1
    await evictStaleClones(-1, 10);
    assert.equal(existsSync(entry.targetDir), false);
  });
});
