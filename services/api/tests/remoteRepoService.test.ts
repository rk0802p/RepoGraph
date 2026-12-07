import { describe, it, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createGzip } from 'node:zlib';
import { Server } from 'node:http';
import tar from 'tar-stream';
import { createApp } from '../src/app.js';
import {
  clearCloneCache,
  CLONE_CACHE_ROOT,
  CLONE_META_FILENAME,
  cloneRemoteRepository,
  evictStaleClones,
  getClonedRepositoryById,
  RemoteRepoError,
  validateGitHubRepoUrl,
} from '../src/services/remoteRepoService.js';
import { resolveRepository } from '../src/services/workspaceResolver.js';

interface MockTarEntry {
  name: string;
  content?: string;
  type?: 'file' | 'directory' | 'symlink' | 'link';
  linkname?: string;
}

function createTarGzResponse(entries: MockTarEntry[], status = 200): Response {
  const pack = tar.pack();
  for (const entry of entries) {
    if (entry.type === 'symlink' || entry.type === 'link') {
      pack.entry({
        name: entry.name,
        type: entry.type,
        linkname: entry.linkname ?? '/etc/passwd',
      });
    } else if (entry.type === 'directory') {
      pack.entry({ name: entry.name, type: 'directory' });
    } else {
      pack.entry({ name: entry.name, type: 'file' }, entry.content ?? '');
    }
  }
  pack.finalize();

  const gzipped = pack.pipe(createGzip());
  const webStream = Readable.toWeb(gzipped) as ReadableStream<Uint8Array>;
  return new Response(webStream, { status });
}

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

    const withTrailingSlash = validateGitHubRepoUrl('https://github.com/owner/repo/');
    assert.equal(withTrailingSlash.canonicalUrl, 'https://github.com/owner/repo');

    const withWww = validateGitHubRepoUrl('https://www.github.com/owner/repo');
    assert.equal(withWww.canonicalUrl, 'https://github.com/owner/repo');

    const withSpaces = validateGitHubRepoUrl('  https://github.com/owner/repo  ');
    assert.equal(withSpaces.canonicalUrl, 'https://github.com/owner/repo');

    const withPunct = validateGitHubRepoUrl('https://github.com/my.owner_1-a/my.repo_2-b');
    assert.equal(withPunct.owner, 'my.owner_1-a');
    assert.equal(withPunct.repo, 'my.repo_2-b');
    assert.equal(withPunct.canonicalUrl, 'https://github.com/my.owner_1-a/my.repo_2-b');
  });

  it('gives specific error messages and blocks look-alike hosts with 403', () => {
    const cases: Array<[string, RegExp, number]> = [
      ['https://github.com/owner', /profile URL/i, 400],
      ['https://github.com/owner/repo/tree/main', /branch or file link/i, 400],
      ['https://github.com/owner/repo/blob/main/README.md', /branch or file link/i, 400],
      ['https://github.com.evil.com/owner/repo', /Only github\.com repositories are allowed/i, 403],
      ['https://www.github.com.evil.com/owner/repo', /Only github\.com repositories are allowed/i, 403],
      ['https://api.github.com/owner/repo', /Only github\.com repositories are allowed/i, 403],
    ];
    for (const [url, pattern, status] of cases) {
      assert.throws(
        () => validateGitHubRepoUrl(url),
        (err: unknown) => {
          const e = err as { message: string; statusCode: number };
          return e.statusCode === status && pattern.test(e.message);
        }
      );
    }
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

  it('fetches GitHub tarball, strips root prefix, writes metadata, and supports all repo endpoints', async () => {
    let capturedUrl = '';
    let capturedAccept = '';

    const entry = await cloneRemoteRepository('https://github.com/example/sample-lib', {
      fetchFn: async (input, init) => {
        capturedUrl = typeof input === 'string' ? input : input.toString();
        const headers = new Headers(init?.headers);
        capturedAccept = headers.get('accept') ?? '';

        return createTarGzResponse([
          { name: 'example-sample-lib-abc1234/', type: 'directory' },
          {
            name: 'example-sample-lib-abc1234/src/math.ts',
            content: 'export function add(a: number, b: number) { return a + b; }\n',
          },
          {
            name: 'example-sample-lib-abc1234/src/app.ts',
            content: 'import { add } from "./math";\nexport function run() { return add(1, 2); }\n',
          },
        ]);
      },
    });

    assert.equal(capturedUrl, 'https://codeload.github.com/example/sample-lib/tar.gz/HEAD');
    assert.equal(capturedAccept, 'application/gzip, application/octet-stream');
    assert.ok(existsSync(entry.targetDir));
    assert.ok(existsSync(path.join(entry.targetDir, CLONE_META_FILENAME)));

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

  it('skips tarballs symlinks safely while still rejecting path traversal with 400', async () => {
    const validated = validateGitHubRepoUrl('https://github.com/example/unsafe-tar');
    const expectedDir = path.join(CLONE_CACHE_ROOT, validated.hash);

    const cloned = await cloneRemoteRepository('https://github.com/example/unsafe-tar', {
      fetchFn: async () =>
        createTarGzResponse([
          { name: 'example-unsafe-tar-111/good.ts', content: 'export const x = 1;' },
          { name: 'example-unsafe-tar-111/evil-link', type: 'symlink', linkname: '/etc/passwd' },
        ]),
    });
    assert.equal(cloned.fileCount, 1);
    assert.equal(cloned.skippedSymlinks, 1);
    assert.equal(existsSync(path.join(cloned.targetDir, 'evil-link')), false);
    assert.equal(existsSync(path.join(cloned.targetDir, 'good.ts')), true);
    await rm(expectedDir, { recursive: true, force: true });

    await assert.rejects(
      async () => {
        await cloneRemoteRepository('https://github.com/example/unsafe-tar', {
          fetchFn: async () =>
            createTarGzResponse([
              { name: 'example-unsafe-tar-111/../../escape.ts', content: 'bad' },
            ]),
        });
      },
      (err: unknown) => {
        assert.ok(err instanceof RemoteRepoError);
        assert.equal(err.statusCode, 400);
        return true;
      }
    );
    assert.equal(existsSync(expectedDir), false);
  });

  it('rejects archives exceeding MAX_FILE_COUNT with 413 during streaming and deletes temp directory', async () => {
    const validated = validateGitHubRepoUrl('https://github.com/example/too-many-files');
    const expectedDir = path.join(CLONE_CACHE_ROOT, validated.hash);

    await assert.rejects(
      async () => {
        await cloneRemoteRepository('https://github.com/example/too-many-files', {
          maxFiles: 1,
          fetchFn: async () =>
            createTarGzResponse([
              { name: 'example-too-many-files-111/a.ts', content: 'export const a = 1;' },
              { name: 'example-too-many-files-111/b.ts', content: 'export const b = 2;' },
            ]),
        });
      },
      (err: unknown) => {
        assert.ok(err instanceof RemoteRepoError);
        assert.equal(err.statusCode, 413);
        return true;
      }
    );

    assert.equal(existsSync(expectedDir), false);
  });

  it('rehydrates a cloned repository from .repograph-meta.json when in-memory cache is cold', async () => {
    const hash = crypto
      .createHash('sha256')
      .update('example/cold-rehydrate')
      .digest('hex')
      .slice(0, 16);
    const id = `repo-gh-${hash}`;
    const targetDir = path.join(CLONE_CACHE_ROOT, hash);

    await mkdir(targetDir, { recursive: true });
    await writeFile(
      path.join(targetDir, CLONE_META_FILENAME),
      JSON.stringify({
        id,
        hash,
        owner: 'example',
        repo: 'cold-rehydrate',
        repoName: 'example/cold-rehydrate',
        canonicalUrl: 'https://github.com/example/cold-rehydrate',
        sanitizedUrl: 'https://github.com/example/cold-rehydrate.git',
        targetDir,
        fileCount: 1,
        totalBytes: 20,
        createdAt: Date.now(),
        lastAccessedAt: Date.now(),
      }),
      'utf8'
    );

    try {
      const rehydrated = getClonedRepositoryById(id);
      assert.ok(rehydrated);
      assert.equal(rehydrated.id, id);
      assert.equal(rehydrated.repoName, 'example/cold-rehydrate');
    } finally {
      await rm(targetDir, { recursive: true, force: true });
    }
  });

  it('evicts stale clones when TTL expires', async () => {
    const entry = await cloneRemoteRepository('https://github.com/example/evict-me', {
      fetchFn: async () =>
        createTarGzResponse([
          { name: 'example-evict-me-111/index.ts', content: 'export const x = 1;' },
        ]),
    });

    assert.ok(existsSync(entry.targetDir));
    // Force TTL eviction with ttlMs = -1
    await evictStaleClones(-1, 10);
    assert.equal(existsSync(entry.targetDir), false);
  });

  it('uses codeload.github.com for unauthenticated clones and handles 404, 403, 429, and disallowed redirects', async () => {
    const requestedUrls: string[] = [];
    const entry = await cloneRemoteRepository('https://github.com/example/codeload-ok', {
      fetchFn: async (input) => {
        requestedUrls.push(String(input));
        return createTarGzResponse([
          { name: 'example-codeload-ok-111/src/index.ts', content: 'export const ok = true;' },
        ]);
      },
    });
    assert.equal(requestedUrls[0], 'https://codeload.github.com/example/codeload-ok/tar.gz/HEAD');
    assert.equal(entry.fileCount, 1);

    await assert.rejects(
      async () =>
        cloneRemoteRepository('https://github.com/example/missing-repo', {
          fetchFn: async () => new Response('Not Found', { status: 404 }),
        }),
      (err: unknown) => err instanceof RemoteRepoError && err.statusCode === 404
    );

    const resetEpoch = Math.floor(Date.now() / 1000) + 120;
    await assert.rejects(
      async () =>
        cloneRemoteRepository('https://github.com/example/rate-403', {
          fetchFn: async () =>
            new Response('Forbidden', {
              status: 403,
              headers: { 'x-ratelimit-reset': String(resetEpoch) },
            }),
        }),
      (err: unknown) =>
        err instanceof RemoteRepoError &&
        err.statusCode === 502 &&
        /Rate limit resets in ~\d+s\./.test(err.message)
    );

    await assert.rejects(
      async () =>
        cloneRemoteRepository('https://github.com/example/rate-429', {
          fetchFn: async () =>
            new Response('Too Many Requests', {
              status: 429,
              headers: { 'retry-after': '45' },
            }),
        }),
      (err: unknown) =>
        err instanceof RemoteRepoError &&
        err.statusCode === 429 &&
        /Retry after 45s\./.test(err.message)
    );

    await assert.rejects(
      async () =>
        cloneRemoteRepository('https://github.com/example/bad-redirect', {
          fetchFn: async () =>
            new Response(null, {
              status: 302,
              headers: { location: 'https://evil.example/archive.tar.gz' },
            }),
        }),
      (err: unknown) =>
        err instanceof RemoteRepoError &&
        err.statusCode === 403 &&
        /disallowed host "evil\.example"/i.test(err.message)
    );
  });

  it('uses api.github.com with token, strips Authorization on codeload redirect, supports relative Location, and blocks other hosts', async () => {
    const prevToken = process.env.GITHUB_TOKEN;
    process.env.GITHUB_TOKEN = 'ghp_test_secret_token';
    try {
      const seenRequests: Array<{ url: string; auth: string | null }> = [];
      const entry = await cloneRemoteRepository('https://github.com/example/auth-redirect', {
        allowPrivateToken: true,
        fetchFn: async (input, init) => {
          const url = String(input);
          const headers = new Headers(init?.headers);
          seenRequests.push({ url, auth: headers.get('authorization') });
          if (url === 'https://api.github.com/repos/example/auth-redirect/tarball') {
            return new Response(null, {
              status: 302,
              headers: { location: '/repos/example/auth-redirect/tarball/HEAD' },
            });
          }
          if (url === 'https://api.github.com/repos/example/auth-redirect/tarball/HEAD') {
            return new Response(null, {
              status: 302,
              headers: { location: 'https://codeload.github.com/example/auth-redirect/tar.gz/HEAD' },
            });
          }
          if (url === 'https://codeload.github.com/example/auth-redirect/tar.gz/HEAD') {
            return createTarGzResponse([
              { name: 'example-auth-redirect-111/src/index.ts', content: 'export const auth = true;' },
            ]);
          }
          throw new Error(`Unexpected URL: ${url}`);
        },
      });

      assert.equal(entry.fileCount, 1);
      assert.deepEqual(seenRequests, [
        {
          url: 'https://api.github.com/repos/example/auth-redirect/tarball',
          auth: 'Bearer ghp_test_secret_token',
        },
        {
          url: 'https://api.github.com/repos/example/auth-redirect/tarball/HEAD',
          auth: 'Bearer ghp_test_secret_token',
        },
        {
          url: 'https://codeload.github.com/example/auth-redirect/tar.gz/HEAD',
          auth: null,
        },
      ]);

      await assert.rejects(
        async () =>
          cloneRemoteRepository('https://github.com/example/auth-bad-host', {
            allowPrivateToken: true,
            fetchFn: async () =>
              new Response(null, {
                status: 302,
                headers: { location: 'https://attacker.example/tar.gz' },
              }),
          }),
        (err: unknown) =>
          err instanceof RemoteRepoError &&
          err.statusCode === 403 &&
          /disallowed host "attacker\.example"/i.test(err.message)
      );
    } finally {
      if (prevToken === undefined) {
        delete process.env.GITHUB_TOKEN;
      } else {
        process.env.GITHUB_TOKEN = prevToken;
      }
    }
  });
});
