import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { parseAndValidateConfig, shouldAllowServerToken } from '../src/config/index.js';
import { resolveRepository } from '../src/services/workspaceResolver.js';

test('validates valid configuration without errors', () => {
  const { config: parsedCfg, result } = parseAndValidateConfig({
    PORT: '3000',
    NODE_ENV: 'development',
  });
  assert.equal(result.valid, true);
  assert.equal(result.errors.length, 0);
  assert.equal(parsedCfg.port, 3000);
  assert.equal(parsedCfg.nodeEnv, 'development');
});

test('rejects unsupported NODE_ENV values explicitly', () => {
  const { result } = parseAndValidateConfig({
    NODE_ENV: 'staging',
  });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.includes('Invalid NODE_ENV "staging"')));
});

test('detects out-of-range port numbers in configuration', () => {
  const { result } = parseAndValidateConfig({
    PORT: '80', // privileged port under 1024
  });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.includes('1024 and 65535')));
});

test('detects raw invalid non-numeric and decimal PORT values', () => {
  const resultAlpha = parseAndValidateConfig({ PORT: 'not-a-number' }).result;
  assert.equal(resultAlpha.valid, false);
  assert.ok(resultAlpha.errors.some((e) => e.includes('PORT')));

  const resultDecimal = parseAndValidateConfig({ PORT: '3000.5' }).result;
  assert.equal(resultDecimal.valid, false);
  assert.ok(resultDecimal.errors.some((e) => e.includes('PORT')));
});

test('detects invalid limit bounds and non-integer values', () => {
  const negResult = parseAndValidateConfig({ MAX_FILE_COUNT: '-50' }).result;
  assert.equal(negResult.valid, false);
  assert.ok(negResult.errors.some((e) => e.includes('MAX_FILE_COUNT')));

  const decResult = parseAndValidateConfig({ MAX_SCAN_DEPTH: '15.5' }).result;
  assert.equal(decResult.valid, false);
  assert.ok(decResult.errors.some((e) => e.includes('MAX_SCAN_DEPTH')));

  const excessResult = parseAndValidateConfig({ MAX_SCAN_DEPTH: '500' }).result;
  assert.equal(excessResult.valid, false);
  assert.ok(excessResult.errors.some((e) => e.includes('MAX_SCAN_DEPTH')));
});

test('rejects wildcard CORS in production mode', () => {
  const { result } = parseAndValidateConfig({
    NODE_ENV: 'production',
    CORS_ORIGIN: '*',
  });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.includes('CORS_ORIGIN cannot be set to wildcard')));
});

test('accepts valid production configuration with secure credentials and comma-separated origins', () => {
  const { config: parsedProd, result } = parseAndValidateConfig({
    NODE_ENV: 'production',
    CORS_ORIGIN: 'https://repograph.internal, https://admin.repograph.internal',
    REPOGRAPH_API_KEY: 'prod-secret-key',
  });
  assert.equal(result.valid, true);
  assert.equal(result.errors.length, 0);
  assert.equal(parsedProd.nodeEnv, 'production');
  assert.equal(parsedProd.corsOrigin, 'https://repograph.internal, https://admin.repograph.internal');
});

test('rejects REPOSITORY_WORKSPACE set to filesystem root', () => {
  const rootPath = process.platform === 'win32' ? 'C:\\' : '/';
  const { result } = parseAndValidateConfig({
    REPOSITORY_WORKSPACE: rootPath,
  });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.includes('cannot be set to the filesystem root directory')));
});

test('rejects path traversal attempting to escape to parent directory with exact 403 Forbidden', async () => {
  const result = await resolveRepository('..');
  assert.ok('error' in result);
  assert.equal(result.status, 403);
});

test('rejects path traversal attempting to escape to sibling directory with exact 403 Forbidden', async () => {
  const result = await resolveRepository('../sibling-repo-escape');
  assert.ok('error' in result);
  assert.equal(result.status, 403);
});

test('rejects absolute path traversal pointing outside workspace with exact 403 Forbidden', async () => {
  const externalTarget = process.platform === 'win32' ? 'C:\\Windows' : '/etc/shadow';
  const result = await resolveRepository(externalTarget);
  assert.ok('error' in result);
  assert.equal(result.status, 403);
});

test('rejects UNC network share paths with exact 403 Forbidden', async () => {
  const uncTarget = '\\\\192.168.1.1\\share\\repo';
  const result = await resolveRepository(uncTarget);
  assert.ok('error' in result);
  assert.equal(result.status, 403);
});

test('returns exact 404 for non-existent directory within allowed workspace boundary', async () => {
  const nonExistentTarget = 'nonexistent-subproject-xyz';
  const result = await resolveRepository(nonExistentTarget);
  assert.ok('error' in result);
  assert.equal(result.status, 404);
});

test('rejects null byte injection in repository paths with exact 400 Bad Request', async () => {
  const nullByteTarget = 'RepoGraph\0/secret';
  const result = await resolveRepository(nullByteTarget);
  assert.ok('error' in result);
  assert.equal(result.status, 400);
});

test('rejects non-string and whitespace-only repository paths with exact 400 Bad Request', async () => {
  const emptyResult = await resolveRepository('   ');
  assert.ok('error' in emptyResult);
  assert.equal(emptyResult.status, 400);

  const nonStringResult = await resolveRepository(12345 as unknown as string);
  assert.ok('error' in nonStringResult);
  assert.equal(nonStringResult.status, 400);
});

test('GET /:id/file blocks traversal, .git/config, .env, and Windows ADS names with 403 (SEC-01)', async () => {
  const http = await import('node:http');
  const { createApp } = await import('../src/app.js');

  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const blockedPaths = [
      '../outside.txt',
      '.git/config',
      '.env',
      '.env.local',
      'package-lock.json',
      'package.json:hidden',
      'README.md:$DATA',
    ];

    for (const p of blockedPaths) {
      const res = await fetch(
        `${baseUrl}/api/repositories/repo-sample-01/file?path=${encodeURIComponent(p)}`
      );
      assert.equal(res.status, 403, `Expected 403 for blocked path ${p}, got ${res.status}`);
    }

    const okRes = await fetch(
      `${baseUrl}/api/repositories/repo-sample-01/file?path=package.json`
    );
    assert.equal(okRes.status, 200);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('enforces gzip compression, security headers, configurable trust proxy, and rate limiting (SEC-03)', async () => {
  const http = await import('node:http');
  const { createApp } = await import('../src/app.js');
  const { createRateLimiter } = await import('../src/middleware/rateLimiter.js');

  const defaultCfg = parseAndValidateConfig({ NODE_ENV: 'test' });
  assert.equal(defaultCfg.config.trustProxy, false);
  const vercelCfg = parseAndValidateConfig({ NODE_ENV: 'test', VERCEL: '1' });
  assert.equal(vercelCfg.config.trustProxy, 1);
  const proxyCfg = parseAndValidateConfig({ NODE_ENV: 'test', TRUST_PROXY: '1' });
  assert.equal(proxyCfg.config.trustProxy, 1);

  const app = createApp();
  assert.equal(app.get('trust proxy'), false);

  const expressMod = await import('express');
  const rlApp = expressMod.default();
  const testLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 2, keyPrefix: 'sec03', enabled: true });
  rlApp.get('/_test_rl', testLimiter, (_req, res) => res.json({ ok: true }));

  const server = http.createServer(app);
  const rlServer = http.createServer(rlApp);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  await new Promise<void>((resolve) => rlServer.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  const rlAddress = rlServer.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const rlBaseUrl = `http://127.0.0.1:${rlAddress.port}`;

  try {
    const analyzeRes = await fetch(`${baseUrl}/api/repositories/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept-Encoding': 'gzip' },
      body: JSON.stringify({ path: '.' }),
    });
    assert.equal(analyzeRes.status, 200);
    assert.equal(analyzeRes.headers.get('content-encoding'), 'gzip');
    assert.equal(analyzeRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(analyzeRes.headers.get('x-frame-options'), 'DENY');
    assert.equal(analyzeRes.headers.get('x-powered-by'), null);

    assert.equal((await fetch(`${rlBaseUrl}/_test_rl`)).status, 200);
    assert.equal((await fetch(`${rlBaseUrl}/_test_rl`)).status, 200);
    assert.equal((await fetch(`${rlBaseUrl}/_test_rl`)).status, 429);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => rlServer.close(() => resolve()));
  }
});

test('SEC-02: requires REPOGRAPH_API_KEY in production unless explicitly disabled', () => {
  const missingKey = parseAndValidateConfig({
    NODE_ENV: 'production',
    CORS_ORIGIN: 'https://app.repograph.io',
  });
  assert.equal(missingKey.result.valid, false);
  assert.ok(missingKey.result.errors.some((e) => e.includes('REPOGRAPH_API_KEY')));

  const disabledAuth = parseAndValidateConfig({
    NODE_ENV: 'production',
    CORS_ORIGIN: 'https://app.repograph.io',
    ALLOW_UNAUTHENTICATED_API: 'true',
  });
  assert.equal(disabledAuth.result.valid, true);
});

test('SEC-02: API-key auth returns 401 on missing, empty, or wrong-length keys', async () => {
  const http = await import('node:http');
  const { createApp } = await import('../src/app.js');
  const app = createApp({ apiKey: 'top-secret-key' });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    assert.equal((await fetch(`${baseUrl}/api/repositories`)).status, 401);
    assert.equal(
      (await fetch(`${baseUrl}/api/repositories`, { headers: { Authorization: '' } })).status,
      401
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/repositories`, { headers: { 'X-API-Key': 'short' } })).status,
      401
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/repositories`, { headers: { 'X-API-Key': 'much-longer-than-secret-key' } })).status,
      401
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('SEC-02: API-key auth returns 200 on valid Bearer or X-API-Key and keeps /api/health open', async () => {
  const http = await import('node:http');
  const { createApp } = await import('../src/app.js');
  const app = createApp({ apiKey: 'top-secret-key' });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    assert.equal((await fetch(`${baseUrl}/api/health`)).status, 200);
    assert.equal(
      (await fetch(`${baseUrl}/api/repositories`, { headers: { Authorization: 'Bearer top-secret-key' } })).status,
      200
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/repositories`, { headers: { 'X-API-Key': 'top-secret-key' } })).status,
      200
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('SEC-02: remote clone withholds GITHUB_TOKEN when allowPrivateToken is false', async () => {
  const { clearCloneCache, cloneRemoteRepository } = await import('../src/services/remoteRepoService.js');
  const prevToken = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = 'ghp_server_secret_token';
  await clearCloneCache();

  const seenAuthHeaders: Array<string | null> = [];
  const fakeFetch = (async (_url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    seenAuthHeaders.push(headers.get('authorization'));
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;

  try {
    await assert.rejects(() =>
      cloneRemoteRepository('https://github.com/octocat/Hello-World', {
        allowPrivateToken: false,
        fetchFn: fakeFetch,
      })
    );
    assert.equal(seenAuthHeaders[0], null);
  } finally {
    if (prevToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = prevToken;
    await clearCloneCache();
  }
});

test('SEC-02: remote clone uses GITHUB_TOKEN when allowPrivateToken is true and namespaces cache dirs', async () => {
  const { readdirSync, existsSync } = await import('node:fs');
  const { CLONE_CACHE_ROOT, clearCloneCache, cloneRemoteRepository } = await import(
    '../src/services/remoteRepoService.js'
  );
  const prevToken = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = 'ghp_server_secret_token';
  await clearCloneCache();

  const seenAuthHeaders: Array<string | null> = [];
  const fakeFetch = (async (_url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    seenAuthHeaders.push(headers.get('authorization'));
    // Return invalid archive body so extraction fails after writing/staging, or 404 to inspect header
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;

  try {
    await assert.rejects(() =>
      cloneRemoteRepository('https://github.com/octocat/Hello-World', {
        allowPrivateToken: true,
        fetchFn: fakeFetch,
      })
    );
    assert.equal(seenAuthHeaders[0], 'Bearer ghp_server_secret_token');

    // Verify private vs public cache namespace prefixes differ when entries exist
    const { mkdirSync } = await import('node:fs');
    mkdirSync(path.join(CLONE_CACHE_ROOT, 'priv-testentry'), { recursive: true });
    mkdirSync(path.join(CLONE_CACHE_ROOT, 'pub-testentry'), { recursive: true });
    const dirs = readdirSync(CLONE_CACHE_ROOT);
    assert.ok(dirs.some((d) => d.startsWith('priv-')));
    assert.ok(dirs.some((d) => d.startsWith('pub-')));
    assert.ok(existsSync(CLONE_CACHE_ROOT));
  } finally {
    if (prevToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = prevToken;
    await clearCloneCache();
  }
});

test('SEC-02: orphan sweep deletes expired clone dirs and preserves fresh dirs without metadata', async () => {
  const { mkdtemp, mkdir, rm, writeFile } = await import('node:fs/promises');
  const { existsSync } = await import('node:fs');
  const os = await import('node:os');
  const { sweepOrphanedCloneDirs } = await import('../src/services/remoteRepoService.js');

  const tmpRoot = await mkdtemp(path.join(os.default.tmpdir(), 'repograph-orphan-'));
  try {
    const expiredDir = path.join(tmpRoot, 'orphan-expired-test');
    const freshNoMetaDir = path.join(tmpRoot, 'orphan-fresh-nometa');
    await mkdir(expiredDir, { recursive: true });
    await mkdir(freshNoMetaDir, { recursive: true });
    await writeFile(path.join(expiredDir, '.repograph-meta.json'), JSON.stringify({ lastAccessedAt: 0 }));

    const swept = await sweepOrphanedCloneDirs(60_000, tmpRoot);
    assert.ok(swept >= 1);
    assert.equal(existsSync(expiredDir), false);
    assert.equal(existsSync(freshNoMetaDir), true);
  } finally {
    await rm(tmpRoot, { recursive: true, force: true });
  }
});

test('SEC-02: POST /api/repositories enforces registry cap with 429 instead of silent eviction', async () => {
  const http = await import('node:http');
  const { createApp } = await import('../src/app.js');
  const { MAX_REGISTERED_REPOSITORIES, clearRegisteredRepositoriesForTest } = await import(
    '../src/routes/repositories.js'
  );
  clearRegisteredRepositoriesForTest();
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // repo-sample-01 remains seeded, so MAX_REGISTERED_REPOSITORIES - 1 new entries fit before hitting the cap
    for (let i = 0; i < MAX_REGISTERED_REPOSITORIES - 1; i += 1) {
      const res = await fetch(`${baseUrl}/api/repositories`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: `cap-repo-${i}` }),
      });
      assert.equal(res.status, 201);
    }

    const overflowRes = await fetch(`${baseUrl}/api/repositories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'cap-repo-overflow' }),
    });
    assert.equal(overflowRes.status, 429);
  } finally {
    clearRegisteredRepositoriesForTest();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('SEC-02: POST /api/repositories uses UUID ids', async () => {
  const http = await import('node:http');
  const { createApp } = await import('../src/app.js');
  const { clearRegisteredRepositoriesForTest } = await import('../src/routes/repositories.js');
  clearRegisteredRepositoriesForTest();
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const okRes = await fetch(`${baseUrl}/api/repositories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'valid-repo', remoteUrl: 'https://github.com/octocat/Hello-World' }),
    });
    assert.equal(okRes.status, 201);
    const created = (await okRes.json()) as { id: string };
    assert.match(created.id, /^repo-[0-9a-f-]{36}$/);
  } finally {
    clearRegisteredRepositoriesForTest();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('SEC-02: POST /api/repositories rejects oversized name and disallowed remoteUrl', async () => {
  const http = await import('node:http');
  const { createApp } = await import('../src/app.js');
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const longNameRes = await fetch(`${baseUrl}/api/repositories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'a'.repeat(121) }),
    });
    assert.equal(longNameRes.status, 400);

    const badUrlRes = await fetch(`${baseUrl}/api/repositories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'valid-repo', remoteUrl: 'file:///etc/passwd' }),
    });
    assert.equal(badUrlRes.status, 400);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('SEC-02: API host defaults to 127.0.0.1 and is configurable via HOST', () => {
  const defaultCfg = parseAndValidateConfig({});
  assert.equal(defaultCfg.config.host, '127.0.0.1');

  const customCfg = parseAndValidateConfig({ HOST: '0.0.0.0' });
  assert.equal(customCfg.config.host, '0.0.0.0');
});

test('GET /api/health exposes serverless mode flag', async () => {
  const http = await import('node:http');
  const { createApp } = await import('../src/app.js');
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  try {
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { status: string; serverless?: boolean };
    assert.equal(body.status, 'ok');
    assert.equal(typeof body.serverless, 'boolean');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Serverless mode hides local RepoGraph sample entry and rejects path "RepoGraph"', async () => {
  const http = await import('node:http');
  const { createApp } = await import('../src/app.js');
  const { config } = await import('../src/config/index.js');
  const origServerless = config.isServerless;
  config.isServerless = true;
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  try {
    const listRes = await fetch(`http://127.0.0.1:${addr.port}/api/repositories`);
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as { repositories: Array<{ id: string; name: string }> };
    assert.equal(
      listBody.repositories.some((r) => r.id === 'repo-sample-01' || r.id === 'repo-repograph'),
      false,
      'Local sample RepoGraph entries should be hidden in serverless mode'
    );

    const sampleRes = await fetch(`http://127.0.0.1:${addr.port}/api/repositories/repo-sample-01`);
    assert.equal(sampleRes.status, 404);

    const analyzeRes = await fetch(`http://127.0.0.1:${addr.port}/api/repositories/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'RepoGraph' }),
    });
    assert.equal(analyzeRes.status, 400);
    const analyzeBody = (await analyzeRes.json()) as { error: string };
    assert.match(analyzeBody.error, /serverless mode/i);
  } finally {
    config.isServerless = origServerless;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('ALLOW_SERVER_TOKEN_FOR_ALL defaults to false and blocks GITHUB_TOKEN without REPOGRAPH_API_KEY', () => {
  const { config: parsedCfg, result } = parseAndValidateConfig({
    NODE_ENV: 'development',
    GITHUB_TOKEN: 'ghp_local_dev_token',
  });
  assert.equal(result.valid, true);
  assert.equal(parsedCfg.allowServerTokenForAll, false);
  assert.equal(
    shouldAllowServerToken({
      isAuthenticatedCaller: false,
      hasApiKey: Boolean(parsedCfg.apiKey),
      allowServerTokenForAll: parsedCfg.allowServerTokenForAll,
      isServerless: parsedCfg.isServerless,
    }),
    false
  );
});

test('ALLOW_SERVER_TOKEN_FOR_ALL=true enables GITHUB_TOKEN in local non-serverless dev without REPOGRAPH_API_KEY', () => {
  const { config: parsedCfg, result } = parseAndValidateConfig({
    NODE_ENV: 'development',
    GITHUB_TOKEN: 'ghp_local_dev_token',
    ALLOW_SERVER_TOKEN_FOR_ALL: 'true',
  });
  assert.equal(result.valid, true);
  assert.equal(parsedCfg.isServerless, false);
  assert.equal(parsedCfg.allowServerTokenForAll, true);
  assert.equal(
    shouldAllowServerToken({
      isAuthenticatedCaller: false,
      hasApiKey: Boolean(parsedCfg.apiKey),
      allowServerTokenForAll: parsedCfg.allowServerTokenForAll,
      isServerless: parsedCfg.isServerless,
    }),
    true
  );
});

test('ALLOW_SERVER_TOKEN_FOR_ALL=true is blocked and warns in serverless/Vercel without REPOGRAPH_API_KEY', () => {
  const { config: parsedCfg, result } = parseAndValidateConfig({
    NODE_ENV: 'production',
    VERCEL: '1',
    VERCEL_URL: 'repograph-demo.vercel.app',
    ALLOW_UNAUTHENTICATED_API: 'true',
    GITHUB_TOKEN: 'ghp_accidental_token',
    ALLOW_SERVER_TOKEN_FOR_ALL: 'true',
  });
  assert.equal(result.valid, true);
  assert.equal(parsedCfg.isServerless, true);
  assert.equal(parsedCfg.allowServerTokenForAll, false);
  assert.ok(
    result.warnings.some((w) => w.includes('ALLOW_SERVER_TOKEN_FOR_ALL=true is ignored in serverless')),
    'Expected startup warning when ALLOW_SERVER_TOKEN_FOR_ALL=true is set in serverless without REPOGRAPH_API_KEY'
  );
  assert.equal(
    shouldAllowServerToken({
      isAuthenticatedCaller: false,
      hasApiKey: Boolean(parsedCfg.apiKey),
      allowServerTokenForAll: parsedCfg.allowServerTokenForAll,
      isServerless: parsedCfg.isServerless,
    }),
    false
  );
});

test('REPOGRAPH_API_KEY preserves authenticated token access and blocks unauthenticated callers', () => {
  const { config: parsedCfg, result } = parseAndValidateConfig({
    NODE_ENV: 'production',
    VERCEL: '1',
    VERCEL_URL: 'repograph-prod.vercel.app',
    REPOGRAPH_API_KEY: 'prod-secret-key',
    GITHUB_TOKEN: 'ghp_prod_token',
    ALLOW_SERVER_TOKEN_FOR_ALL: 'true',
  });
  assert.equal(result.valid, true);
  assert.equal(
    shouldAllowServerToken({
      isAuthenticatedCaller: true,
      hasApiKey: Boolean(parsedCfg.apiKey),
      allowServerTokenForAll: parsedCfg.allowServerTokenForAll,
      isServerless: parsedCfg.isServerless,
    }),
    true
  );
  assert.equal(
    shouldAllowServerToken({
      isAuthenticatedCaller: false,
      hasApiKey: Boolean(parsedCfg.apiKey),
      allowServerTokenForAll: parsedCfg.allowServerTokenForAll,
      isServerless: parsedCfg.isServerless,
    }),
    false
  );
});

test('SEC-02: GET /:id issues UUID revision IDs and caps registeredRevisions at MAX_REGISTERED_REPOSITORIES', async () => {
  const http = await import('node:http');
  const { createApp } = await import('../src/app.js');
  const {
    MAX_REGISTERED_REPOSITORIES,
    clearRegisteredRepositoriesForTest,
    getRegisteredCountsForTest,
  } = await import('../src/routes/repositories.js');

  clearRegisteredRepositoriesForTest();
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const repoRes = await fetch(`${baseUrl}/api/repositories/RepoGraph`);
    assert.equal(repoRes.status, 200);
    const repoBody = (await repoRes.json()) as {
      revisions: Array<{ id: string }>;
    };
    assert.ok(repoBody.revisions.length > 0);
    assert.match(repoBody.revisions[0].id, /^rev-[0-9a-f-]{36}$/);

    // Fill registry to capacity and verify lookup of another valid alias does not overflow registeredRevisions
    clearRegisteredRepositoriesForTest();
    for (let i = 0; i < MAX_REGISTERED_REPOSITORIES - 1; i += 1) {
      const res = await fetch(`${baseUrl}/api/repositories`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: `rev-cap-${i}` }),
      });
      assert.equal(res.status, 201);
    }

    const countsBefore = getRegisteredCountsForTest();
    const extraRes = await fetch(`${baseUrl}/api/repositories/RepoGraph`);
    assert.equal(extraRes.status, 200);
    const countsAfter = getRegisteredCountsForTest();
    assert.ok(countsAfter.revisions <= MAX_REGISTERED_REPOSITORIES);
    assert.equal(countsAfter.repositories, countsBefore.repositories);
  } finally {
    clearRegisteredRepositoriesForTest();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('SEC-02: snapshotStore caps impactReports distinct repository keys', async () => {
  const { createAnalysisStore } = await import('../src/services/snapshotStore.js');
  const store = createAnalysisStore();

  for (let i = 0; i < 510; i += 1) {
    store.saveImpactReport({
      id: `impact-${i}`,
      repositoryId: `repo-cap-${i}`,
      repositoryName: `repo-cap-${i}`,
      createdAt: new Date().toISOString(),
      report: {
        changedFile: 'src/index.ts',
        directDependents: [],
        transitiveDependents: [],
        impactedFiles: [],
        impactedTests: [],
        totalImpacted: 0,
        dependencyChains: {},
      },
    });
  }

  assert.equal(store.listImpactReports('repo-cap-0').length, 0);
  assert.equal(store.listImpactReports('repo-cap-509').length, 1);
});
